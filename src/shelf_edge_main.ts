import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import {
  SHELF_LIBRARY_CHANGED_EVENT,
  SHELF_NOW_PLAYING_CHANGED_EVENT,
  SHELF_SYNC_STATE_CHANGED_EVENT,
  SHELF_WINDOW_MESSAGE_EVENT,
  type ShelfAppStateSnapshot,
  type ShelfLibraryState,
  type ShelfNowPlayingState,
  type ShelfSyncState,
  type ShelfWindowMessage,
} from "./app_state/shelf_app_state_protocol";
import {
  create_shelf_window_app_state_request_client,
  create_shelf_window_shelf_view_options,
  send_shelf_app_state_request_without_reply,
} from "./app_state/shelf_window_app_state_connection";
import { ShelfWindowVisibilityReporter } from "./app_state/shelf_window_visibility_reporter";
import { resolve_album_covers_directory_path } from "./library/album_cover_cache";
import { should_edge_shelf_follow_now_playing_album } from "./shelf/shelf_edge_now_playing_follow";
import type { SpotifyNowPlayingTrack } from "./spotify/spotify_now_playing_poller";
import { create_shelf_view, type ShelfView } from "./views/shelf_view";

/** The reply of `get_xeneon_edge_display_state_command`. */
interface XeneonEdgeDisplayState {
  xeneon_edge_display_attached: boolean;
  xeneon_edge_display_asleep: boolean;
}

const shelf_view_root = document.getElementById("shelf_view_root")!;
const shelf_edge_connect_spotify_message = document.getElementById("shelf_edge_connect_spotify_message")!;

const shelf_app_state_request_client = create_shelf_window_app_state_request_client("shelf_edge");

/** The Edge shelf counts as visible while the Edge is attached, the displays are awake, and the shelf view shows. */
const shelf_edge_visibility_reporter = new ShelfWindowVisibilityReporter((shelf_window_visible) =>
  send_shelf_app_state_request_without_reply(shelf_app_state_request_client, {
    request_kind: "shelf_window_visibility_changed",
    shelf_window_visible,
  }),
);

/** The state from `shelf_app_state`. Null until the snapshot or the first broadcast arrives. */
let shelf_library_state: ShelfLibraryState | null = null;
let shelf_sync_state: ShelfSyncState | null = null;
/** The album of the current track, playing or paused. */
let now_playing_album_id: string | null = null;

let xeneon_edge_display_state: XeneonEdgeDisplayState = {
  xeneon_edge_display_attached: false,
  xeneon_edge_display_asleep: false,
};

/** A display event that arrives before the reply of `get_xeneon_edge_display_state_command` is newer than that reply. */
let xeneon_edge_display_event_received = false;

let shelf_view: ShelfView | null = null;
let shelf_view_creation: Promise<ShelfView> | null = null;
let shown_shelf_edge_view: "shelf_view" | "connect_spotify_message" | null = null;
/** The time of the last mouse click or scroll on the Edge shelf. A touch on the Edge counts the same. */
let last_edge_shelf_touch_ms: number | null = null;

function is_shelf_edge_visible(): boolean {
  return xeneon_edge_display_state.xeneon_edge_display_attached && !xeneon_edge_display_state.xeneon_edge_display_asleep;
}

for (const shelf_input_event_name of ["pointerdown", "wheel"]) {
  shelf_view_root.addEventListener(shelf_input_event_name, () => (last_edge_shelf_touch_ms = Date.now()), {
    capture: true,
    passive: true,
  });
}

/** Without a connected account and without demo mode, the Edge shows a line that says to connect in the menu bar. */
async function show_view_for_current_state(): Promise<void> {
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
  const shelf_view_created_now = shelf_view === null;
  shelf_view ??= await (shelf_view_creation ??= create_edge_shelf_view(shelf_library_state!));
  shelf_edge_visibility_reporter.set_shelf_view_shown(shown_shelf_edge_view === "shelf_view");
  if (is_shelf_edge_visible()) {
    shelf_view.resume();
  } else {
    shelf_view.pause();
  }
  if (shelf_sync_state!.sync_progress_text !== null) {
    shelf_view.show_sync_in_progress(shelf_sync_state!.sync_progress_text);
    return;
  }
  shelf_view.show_albums(shelf_library_state!.sorted_saved_albums);
  if (shelf_view_created_now) {
    // The Edge shelf starts with the now-playing album open in the middle.
    shelf_view.show_now_playing_album_at_once(now_playing_album_id);
  }
}

function create_edge_shelf_view(library_state: ShelfLibraryState): Promise<ShelfView> {
  return create_shelf_view(
    shelf_view_root,
    create_shelf_window_shelf_view_options({
      shelf_app_state_request_client,
      shelf_view_controls: "edge_settings_panel",
      saved_album_sort_order: library_state.saved_album_sort_order,
      is_demo_mode_enabled: () => shelf_library_state?.demo_mode_enabled ?? false,
      on_open_settings: () => void invoke("show_shelf_popup_settings_command"),
    }),
  );
}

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

function apply_shelf_library_state(library_state: ShelfLibraryState): void {
  const previous_library_state = shelf_library_state;
  shelf_library_state = library_state;
  if (
    shown_shelf_edge_view === null ||
    previous_library_state?.album_view_available !== library_state.album_view_available
  ) {
    void show_view_for_current_state();
  } else if (shown_shelf_edge_view === "shelf_view") {
    shelf_view?.show_albums(library_state.sorted_saved_albums);
  }
}

function apply_shelf_sync_state(sync_state: ShelfSyncState): void {
  shelf_sync_state = sync_state;
  if (shown_shelf_edge_view === null) {
    void show_view_for_current_state();
  }
  if (!shelf_view) {
    return;
  }
  shelf_view.show_sync_in_progress(sync_state.sync_progress_text);
  if (sync_state.sync_progress_text === null && sync_state.sync_status_text) {
    shelf_view.show_sync_status(sync_state.sync_status_text);
  }
}

/**
 * The green bars mark only an album and a track that play, not paused ones.
 * When another album becomes the current album, the shelf scrolls to it, unless the user touched the shelf recently.
 */
function apply_shelf_now_playing_state(now_playing_state: ShelfNowPlayingState): void {
  const now_playing_track: SpotifyNowPlayingTrack | null = now_playing_state.now_playing_track;
  const previous_now_playing_album_id = now_playing_album_id;
  now_playing_album_id = now_playing_track?.spotify_album_id ?? null;
  const playing_track = now_playing_track?.is_playing ? now_playing_track : null;
  shelf_view?.set_now_playing_album(playing_track?.spotify_album_id ?? null);
  shelf_view?.set_now_playing_track(playing_track?.spotify_track_id ?? null);
  if (
    now_playing_album_id !== null &&
    should_edge_shelf_follow_now_playing_album(
      previous_now_playing_album_id,
      now_playing_album_id,
      last_edge_shelf_touch_ms,
      Date.now(),
    )
  ) {
    shelf_view?.bring_album_to_middle_and_open(now_playing_album_id);
  }
}

/**
 * Listens before the first request, so that the broadcasts at the end of the start of `shelf_app_state`
 * reach the Edge shelf even if `shelf_app_state` was not yet listening for the snapshot request.
 * The Edge page has no keyboard, so it has no Esc handler.
 */
async function start_shelf_edge(): Promise<void> {
  await resolve_album_covers_directory_path();
  const shelf_edge_window = getCurrentWebviewWindow();
  await Promise.all([
    listen<ShelfLibraryState>(SHELF_LIBRARY_CHANGED_EVENT, (state_event) => apply_shelf_library_state(state_event.payload)),
    listen<ShelfSyncState>(SHELF_SYNC_STATE_CHANGED_EVENT, (state_event) => apply_shelf_sync_state(state_event.payload)),
    listen<ShelfNowPlayingState>(SHELF_NOW_PLAYING_CHANGED_EVENT, (state_event) =>
      apply_shelf_now_playing_state(state_event.payload),
    ),
    shelf_edge_window.listen<ShelfWindowMessage>(SHELF_WINDOW_MESSAGE_EVENT, (message_event) =>
      shelf_view?.show_message(message_event.payload.message_text),
    ),
    shelf_edge_window.listen("shelf_edge_display_attached", () => apply_xeneon_edge_display_event({ xeneon_edge_display_attached: true })),
    shelf_edge_window.listen("shelf_edge_display_detached", () => apply_xeneon_edge_display_event({ xeneon_edge_display_attached: false })),
    shelf_edge_window.listen("shelf_edge_display_asleep", () => apply_xeneon_edge_display_event({ xeneon_edge_display_asleep: true })),
    shelf_edge_window.listen("shelf_edge_display_awake", () => apply_xeneon_edge_display_event({ xeneon_edge_display_asleep: false })),
  ]);
  const display_state_at_load = await invoke<XeneonEdgeDisplayState>("get_xeneon_edge_display_state_command");
  if (!xeneon_edge_display_event_received) {
    apply_xeneon_edge_display_state(display_state_at_load);
  }
  const shelf_app_state_snapshot = await shelf_app_state_request_client.request<ShelfAppStateSnapshot>({
    request_kind: "get_state_snapshot",
  });
  apply_shelf_sync_state(shelf_app_state_snapshot.sync);
  apply_shelf_now_playing_state(shelf_app_state_snapshot.now_playing);
  apply_shelf_library_state(shelf_app_state_snapshot.library);
}

void start_shelf_edge();
