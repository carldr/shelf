import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { ShelfLibraryState } from "./app_state/shelf_app_state_protocol";
import { ShelfWindowAppState } from "./app_state/shelf_window_app_state";
import {
  create_shelf_window_app_state_request_client,
  create_shelf_window_now_playing_follow_controller,
  create_shelf_window_shelf_view_options,
  open_current_album_in_following_shelf_view,
  send_shelf_app_state_request_without_reply,
} from "./app_state/shelf_window_app_state_connection";
import { ShelfWindowVisibilityReporter } from "./app_state/shelf_window_visibility_reporter";
import { ShelfEdgeTouchGestureFrameTimingRecorder } from "./shelf/shelf_edge_touch_gesture_frame_timing_recorder";
import {
  ShelfEdgeTouchGestureRecogniser,
  type ShelfEdgeTouchGestureAction,
  type ShelfEdgeTouchPhase,
} from "./shelf/shelf_edge_touch_gesture_recogniser";
import {
  SHELF_EDGE_SETTINGS_PANEL_SWIPE_TO_CLOSE_DISTANCE_PX,
  type ShelfEdgeHorizontalDragTarget,
} from "./views/shelf_edge_settings_panel";
import { create_shelf_view, type ShelfView } from "./views/shelf_view";

/** The reply of `get_xeneon_edge_display_state_command`. */
interface XeneonEdgeDisplayState {
  xeneon_edge_display_attached: boolean;
  xeneon_edge_display_asleep: boolean;
}

/** The payload of the `xeneon_edge_touch` event. Coordinates are CSS pixels of this page. */
interface XeneonEdgeTouchPayload {
  touch_phase: ShelfEdgeTouchPhase;
  touch_x: number;
  touch_y: number;
}

/** The reply of `get_xeneon_edge_touchscreen_status` and the payload of the `xeneon_edge_touchscreen_status` event. */
type XeneonEdgeTouchscreenStatus = "active" | "needs_input_monitoring" | "controller_missing";

/** System Settings › Privacy & Security › Input Monitoring. */
const INPUT_MONITORING_SYSTEM_SETTINGS_URL = "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent";

const shelf_view_root = document.getElementById("shelf_view_root")!;
const shelf_edge_connect_spotify_message = document.getElementById("shelf_edge_connect_spotify_message")!;
const shelf_edge_input_monitoring_notice = document.getElementById("shelf_edge_input_monitoring_notice")!;

const shelf_app_state_request_client = create_shelf_window_app_state_request_client("shelf_edge");

/** The Edge shelf counts as visible while the Edge is attached, the displays are awake, and the shelf view shows. */
const shelf_edge_visibility_reporter = new ShelfWindowVisibilityReporter((shelf_window_visible) =>
  send_shelf_app_state_request_without_reply(shelf_app_state_request_client, {
    request_kind: "shelf_window_visibility_changed",
    shelf_window_visible,
  }),
);

let xeneon_edge_display_state: XeneonEdgeDisplayState = {
  xeneon_edge_display_attached: false,
  xeneon_edge_display_asleep: false,
};

/** A display event that arrives before the reply of `get_xeneon_edge_display_state_command` is newer than that reply. */
let xeneon_edge_display_event_received = false;

let shelf_view: ShelfView | null = null;
let shelf_view_creation: Promise<ShelfView> | null = null;
let shown_shelf_edge_view: "shelf_view" | "connect_spotify_message" | null = null;

/** Moves the Edge shelf to the album Spotify plays, and back to it after the user stops browsing. */
const shelf_edge_now_playing_follow_controller = create_shelf_window_now_playing_follow_controller(
  () => shelf_view,
  (following) => shelf_window_app_state.show_now_playing_strip_in_shelf_view(following),
);

function is_shelf_edge_visible(): boolean {
  return xeneon_edge_display_state.xeneon_edge_display_attached && !xeneon_edge_display_state.xeneon_edge_display_asleep;
}

const shelf_edge_touch_gesture_recogniser = new ShelfEdgeTouchGestureRecogniser();

/**
 * Dev builds only: `VITE_SHELF_EDGE_TOUCH_FRAME_TIMING=1 pnpm tauri dev` writes one line of frame times
 * to the dev terminal for each touch gesture on the Edge, from the finger going down until the shelf is still.
 */
const shelf_edge_touch_gesture_frame_timing_recorder =
  import.meta.env.DEV && import.meta.env.VITE_SHELF_EDGE_TOUCH_FRAME_TIMING === "1"
    ? new ShelfEdgeTouchGestureFrameTimingRecorder()
    : null;
/** Checks for the end of the current gesture's frames, from the finger lifting until the report is written. */
let shelf_edge_touch_frame_timing_report_timer: ReturnType<typeof setTimeout> | undefined;

function log_shelf_edge_touch_frame_timing_report(touch_frame_timing_report: string | null): void {
  if (touch_frame_timing_report !== null) {
    console.info(`[shelf_edge_touch_frame_timing] ${touch_frame_timing_report}`);
  }
}

function log_shelf_edge_touch_frame_timing_report_when_finished(): void {
  const touch_frame_timing_report = shelf_edge_touch_gesture_frame_timing_recorder?.take_finished_gesture_report(
    performance.now(),
  );
  if (touch_frame_timing_report === null) {
    shelf_edge_touch_frame_timing_report_timer = setTimeout(log_shelf_edge_touch_frame_timing_report_when_finished, 100);
  } else if (touch_frame_timing_report !== undefined) {
    log_shelf_edge_touch_frame_timing_report(touch_frame_timing_report);
  }
}

function record_shelf_edge_touch_frame_timing(touch_phase: ShelfEdgeTouchPhase): void {
  if (!shelf_edge_touch_gesture_frame_timing_recorder) {
    return;
  }
  if (touch_phase === "down") {
    clearTimeout(shelf_edge_touch_frame_timing_report_timer);
    log_shelf_edge_touch_frame_timing_report(shelf_edge_touch_gesture_frame_timing_recorder.start_gesture());
  } else if (touch_phase === "up") {
    shelf_edge_touch_gesture_frame_timing_recorder.end_touch(performance.now());
    clearTimeout(shelf_edge_touch_frame_timing_report_timer);
    log_shelf_edge_touch_frame_timing_report_when_finished();
  }
}
/** The frame that calls `advance_momentum` next, while the shelf moves on after a flick. */
let shelf_edge_touch_momentum_frame_id: number | null = null;
/**
 * The scrolling track list where the current touch started, or null for none. Undefined until the touch's
 * first vertical action. It is found once per touch, so a swipe that turns the album does not then scroll its list.
 */
let touch_scrolling_track_list: HTMLElement | null | undefined;
/** What the horizontal drag of the current touch moves, found at its Down. The momentum after the touch keeps it. */
let touch_horizontal_drag_target: ShelfEdgeHorizontalDragTarget = "shelf";
/**
 * How far the current touch dragged the open settings panel to the right.
 * Past `SHELF_EDGE_SETTINGS_PANEL_SWIPE_TO_CLOSE_DISTANCE_PX`, the panel closes.
 */
let touch_rightward_drag_distance_on_settings_panel = 0;

/**
 * Turns a touch on the Edge into shelf actions. The Edge's touches move no pointer and make no DOM events,
 * so this calls each action itself.
 */
function handle_xeneon_edge_touch({ touch_phase, touch_x, touch_y }: XeneonEdgeTouchPayload): void {
  record_shelf_edge_touch_frame_timing(touch_phase);
  if (touch_phase === "down") {
    touch_scrolling_track_list = undefined;
    touch_horizontal_drag_target =
      shown_shelf_edge_view === "shelf_view" && shelf_view
        ? shelf_view.find_horizontal_drag_target_at(touch_x, touch_y)
        : "nothing";
    touch_rightward_drag_distance_on_settings_panel = 0;
  }
  apply_touch_gesture_actions(
    shelf_edge_touch_gesture_recogniser.handle_touch(touch_phase, touch_x, touch_y, performance.now()),
  );
}

/**
 * Moves the shelf on after a flick, once per display frame. requestAnimationFrame drives it, not the renderer's
 * ticker: the ticker stops when the shelf is still, and each `drag_shelf_by` starts it again to draw the move.
 */
function advance_touch_momentum_frame(): void {
  shelf_edge_touch_momentum_frame_id = requestAnimationFrame(advance_touch_momentum_frame);
  apply_touch_gesture_actions(shelf_edge_touch_gesture_recogniser.advance_momentum(performance.now()));
}

function apply_touch_gesture_actions(touch_gesture_actions: ShelfEdgeTouchGestureAction[]): void {
  for (const touch_gesture_action of touch_gesture_actions) {
    apply_touch_gesture_action(touch_gesture_action);
  }
}

function apply_touch_gesture_action(touch_gesture_action: ShelfEdgeTouchGestureAction): void {
  if (touch_gesture_action.action_kind === "start_momentum") {
    if (shelf_edge_touch_momentum_frame_id === null) {
      shelf_edge_touch_momentum_frame_id = requestAnimationFrame(advance_touch_momentum_frame);
    }
    return;
  }
  if (touch_gesture_action.action_kind === "stop_momentum") {
    if (shelf_edge_touch_momentum_frame_id !== null) {
      cancelAnimationFrame(shelf_edge_touch_momentum_frame_id);
      shelf_edge_touch_momentum_frame_id = null;
    }
    return;
  }
  // The connect message has nothing to touch.
  const shown_shelf_view = shown_shelf_edge_view === "shelf_view" ? shelf_view : null;
  if (!shown_shelf_view) {
    return;
  }
  switch (touch_gesture_action.action_kind) {
    case "tap":
      shown_shelf_view.tap_at(touch_gesture_action.touch_x, touch_gesture_action.touch_y);
      break;
    case "drag_shelf_by":
      apply_touch_drag(shown_shelf_view, touch_gesture_action.delta_x);
      break;
    case "settle_shelf":
      shown_shelf_view.settle_shelf();
      break;
    case "scroll_track_list_by": {
      const scrolling_track_list = find_touch_scrolling_track_list(shown_shelf_view, touch_gesture_action);
      if (scrolling_track_list) {
        shelf_edge_now_playing_follow_controller.note_browse_interaction();
        scrolling_track_list.scrollTop += touch_gesture_action.delta_y;
      }
      break;
    }
    case "swipe_vertical":
      // A vertical touch that starts in a scrolling track list scrolls the list. It is no swipe.
      if (!find_touch_scrolling_track_list(shown_shelf_view, touch_gesture_action)) {
        shown_shelf_view.swipe_vertically_at(
          touch_gesture_action.direction,
          touch_gesture_action.touch_x,
          touch_gesture_action.touch_y,
        );
      }
      break;
  }
}

/**
 * Moves the shelf with a drag that started on the shelf. A drag that started on the open settings panel
 * closes the panel when it moves far enough to the right. A drag that started elsewhere does nothing.
 */
function apply_touch_drag(shown_shelf_view: ShelfView, delta_x: number): void {
  if (touch_horizontal_drag_target === "edge_settings_panel") {
    // A drag on the settings panel is a browse interaction, as a click in the panel is.
    shelf_edge_now_playing_follow_controller.note_browse_interaction();
    touch_rightward_drag_distance_on_settings_panel += delta_x;
    if (touch_rightward_drag_distance_on_settings_panel > SHELF_EDGE_SETTINGS_PANEL_SWIPE_TO_CLOSE_DISTANCE_PX) {
      shown_shelf_view.close_edge_settings_panel();
    }
  }
  // At the shelf's end, momentum stops at once instead of drawing still frames until it decays.
  // A drag that does not move the shelf stops its momentum in the same way.
  if (touch_horizontal_drag_target !== "shelf" || !shown_shelf_view.drag_shelf_by(delta_x)) {
    apply_touch_gesture_actions(shelf_edge_touch_gesture_recogniser.stop_momentum_at_shelf_end());
  }
}

function find_touch_scrolling_track_list(
  shown_shelf_view: ShelfView,
  touch_start_point: { touch_x: number; touch_y: number },
): HTMLElement | null {
  if (touch_scrolling_track_list === undefined) {
    touch_scrolling_track_list = shown_shelf_view.find_scrolling_track_list_at(
      touch_start_point.touch_x,
      touch_start_point.touch_y,
    );
  }
  return touch_scrolling_track_list;
}

/** Without a connected account and without demo mode, the Edge shows a line that says to connect in the menu bar. */
async function show_view_for_current_state(): Promise<void> {
  const { shelf_library_state, shelf_sync_state } = shelf_window_app_state;
  if (!shelf_library_state || !shelf_sync_state) {
    return;
  }
  if (shelf_library_state.album_view_available) {
    await show_shelf_view();
  } else {
    show_connect_spotify_message();
  }
}

function show_connect_spotify_message(): void {
  shown_shelf_edge_view = "connect_spotify_message";
  shelf_edge_visibility_reporter.set_shelf_view_shown(false);
  shelf_view_root.hidden = true;
  shelf_view?.pause();
  shelf_edge_connect_spotify_message.hidden = false;
}

async function show_shelf_view(): Promise<void> {
  shown_shelf_edge_view = "shelf_view";
  shelf_edge_connect_spotify_message.hidden = true;
  shelf_view_root.hidden = false;
  shelf_view ??= await (shelf_view_creation ??= create_shelf_edge_shelf_view(
    shelf_window_app_state.shelf_library_state!,
  ));
  shelf_edge_visibility_reporter.set_shelf_view_shown(shown_shelf_edge_view === "shelf_view");
  if (is_shelf_edge_visible()) {
    shelf_view.resume();
  } else {
    shelf_view.pause();
  }
  shelf_window_app_state.show_library_in_shelf_view(shelf_view);
  shelf_window_app_state.show_now_playing_strip_in_shelf_view(shelf_edge_now_playing_follow_controller.is_following());
}

function create_shelf_edge_shelf_view(library_state: ShelfLibraryState): Promise<ShelfView> {
  return create_shelf_view(
    shelf_view_root,
    {
      ...create_shelf_window_shelf_view_options({
        shelf_app_state_request_client,
        shelf_view_controls: "edge_settings_panel",
        saved_album_sort_order: library_state.saved_album_sort_order,
        is_demo_mode_enabled: () => shelf_window_app_state.shelf_library_state?.demo_mode_enabled ?? false,
        on_open_settings: () => void invoke("show_shelf_popup_settings_command"),
        on_browse_interaction: () => shelf_edge_now_playing_follow_controller.note_browse_interaction(),
        on_album_play_requested: (saved_album) =>
          shelf_edge_now_playing_follow_controller.start_following(saved_album.spotify_album_id),
        show_provisional_now_playing_strip: (saved_album) => {
          shelf_window_app_state.show_provisional_now_playing_strip(saved_album);
          shelf_window_app_state.show_now_playing_strip_in_shelf_view(shelf_edge_now_playing_follow_controller.is_following());
        },
        get_now_playing_track: () => shelf_window_app_state.now_playing_track,
        get_resumable_paused_track: () => shelf_window_app_state.resumable_paused_track,
      }),
      // Without the dev switch, the renderer gets no frame callback and does no timing work.
      on_frame: shelf_edge_touch_gesture_frame_timing_recorder
        ? (shelf_frame_timing) =>
            shelf_edge_touch_gesture_frame_timing_recorder.record_frame(shelf_frame_timing, performance.now())
        : undefined,
    },
  );
}

/** A touchscreen status event that arrives before the reply of `get_xeneon_edge_touchscreen_status` is newer than that reply. */
let xeneon_edge_touchscreen_status_event_received = false;

/**
 * Shows the Input Monitoring notice only while Shelf needs that permission to seize the touch controller.
 * Without the permission, the touchscreen works as a pointer, so a tap on the notice is a real click.
 */
function apply_xeneon_edge_touchscreen_status(xeneon_edge_touchscreen_status: XeneonEdgeTouchscreenStatus): void {
  shelf_edge_input_monitoring_notice.hidden = xeneon_edge_touchscreen_status !== "needs_input_monitoring";
}

shelf_edge_input_monitoring_notice.addEventListener("click", () => void openUrl(INPUT_MONITORING_SYSTEM_SETTINGS_URL));

function apply_xeneon_edge_display_event(display_state_change: Partial<XeneonEdgeDisplayState>): void {
  xeneon_edge_display_event_received = true;
  apply_xeneon_edge_display_state({ ...xeneon_edge_display_state, ...display_state_change });
}

/** Pauses the Edge shelf while the Edge is detached or the displays sleep, and resumes it after. */
function apply_xeneon_edge_display_state(display_state: XeneonEdgeDisplayState): void {
  xeneon_edge_display_state = display_state;
  const shelf_edge_visible = is_shelf_edge_visible();
  shelf_edge_visibility_reporter.set_window_shown(shelf_edge_visible);
  if (!shelf_edge_visible) {
    shelf_view?.pause();
  } else if (shown_shelf_edge_view === "shelf_view") {
    shelf_view?.resume();
  }
}

/** The Edge page has no keyboard, so it has no Esc handler. */
const shelf_window_app_state = new ShelfWindowAppState(shelf_app_state_request_client, {
  is_any_view_shown: () => shown_shelf_edge_view !== null,
  is_shelf_view_shown: () => shown_shelf_edge_view === "shelf_view",
  get_shelf_view: () => shelf_view,
  show_view_for_current_state,
  // When a new album starts to play, the Edge shelf scrolls to it, unless the user browses the shelf.
  apply_now_playing_track: (now_playing_track) => {
    shelf_edge_now_playing_follow_controller.apply_now_playing_track(now_playing_track);
    shelf_window_app_state.show_now_playing_strip_in_shelf_view(shelf_edge_now_playing_follow_controller.is_following());
  },
  after_album_list_reset: () =>
    open_current_album_in_following_shelf_view(
      shelf_view,
      shelf_edge_now_playing_follow_controller,
      shelf_window_app_state.now_playing_track?.spotify_album_id ?? null,
    ),
  // The Edge shelf starts with the now-playing album open in the middle, also when it starts during a sync.
  open_now_playing_album_in_new_shelf_view: true,
  listen_to_window_events: () => {
    const shelf_edge_window = getCurrentWebviewWindow();
    return [
      shelf_edge_window.listen("shelf_edge_display_attached", () =>
        apply_xeneon_edge_display_event({ xeneon_edge_display_attached: true }),
      ),
      shelf_edge_window.listen("shelf_edge_display_detached", () =>
        apply_xeneon_edge_display_event({ xeneon_edge_display_attached: false }),
      ),
      shelf_edge_window.listen("shelf_edge_display_asleep", () =>
        apply_xeneon_edge_display_event({ xeneon_edge_display_asleep: true }),
      ),
      shelf_edge_window.listen("shelf_edge_display_awake", () =>
        apply_xeneon_edge_display_event({ xeneon_edge_display_asleep: false }),
      ),
      shelf_edge_window.listen<XeneonEdgeTouchPayload>("xeneon_edge_touch", (touch_event) =>
        handle_xeneon_edge_touch(touch_event.payload),
      ),
      shelf_edge_window.listen<XeneonEdgeTouchscreenStatus>("xeneon_edge_touchscreen_status", (status_event) => {
        xeneon_edge_touchscreen_status_event_received = true;
        apply_xeneon_edge_touchscreen_status(status_event.payload);
      }),
    ];
  },
  before_state_snapshot: async () => {
    const [display_state_at_load, touchscreen_status_at_load] = await Promise.all([
      invoke<XeneonEdgeDisplayState>("get_xeneon_edge_display_state_command"),
      invoke<XeneonEdgeTouchscreenStatus>("get_xeneon_edge_touchscreen_status"),
    ]);
    if (!xeneon_edge_display_event_received) {
      apply_xeneon_edge_display_state(display_state_at_load);
    }
    if (!xeneon_edge_touchscreen_status_event_received) {
      apply_xeneon_edge_touchscreen_status(touchscreen_status_at_load);
    }
  },
}, Date.now);

void shelf_window_app_state.start();
