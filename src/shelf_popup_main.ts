import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type {
  ShelfAccountState,
  ShelfAppStateRequestBody,
  ShelfLibraryState,
} from "./app_state/shelf_app_state_protocol";
import { ShelfWindowAppState } from "./app_state/shelf_window_app_state";
import {
  create_shelf_window_app_state_request_client,
  create_shelf_window_now_playing_follow_controller,
  create_shelf_window_shelf_view_options,
  open_current_album_in_following_shelf_view,
  quit_shelf,
  send_shelf_app_state_request_without_reply,
} from "./app_state/shelf_window_app_state_connection";
import { ShelfWindowVisibilityReporter } from "./app_state/shelf_window_visibility_reporter";
import type { SpotifyNowPlayingTrack } from "./spotify/spotify_now_playing_poller";
import { create_shelf_view, type ShelfView } from "./views/shelf_view";
import { render_spotify_connection_view } from "./views/spotify_connection_view";

const shelf_view_root = document.getElementById("shelf_view_root")!;
const spotify_connection_view_root = document.getElementById("spotify_connection_view_root")!;

const shelf_app_state_request_client = create_shelf_window_app_state_request_client("shelf_popup");

/** The now-playing poller runs only while the popup is shown on its shelf view, not on Settings. */
const shelf_popup_visibility_reporter = new ShelfWindowVisibilityReporter((shelf_window_visible) =>
  send_shelf_app_state_request({ request_kind: "shelf_window_visibility_changed", shelf_window_visible }),
);

/** The account state from `shelf_app_state`. Null until the snapshot or the first broadcast arrives. */
let shelf_account_state: ShelfAccountState | null = null;

let shelf_view: ShelfView | null = null;
let shelf_view_creation: Promise<ShelfView> | null = null;
let shown_shelf_popup_view: "shelf_view" | "spotify_connection_view" | null = null;
/** The user opened Settings from the shelf view. Done, Connect and Try the demo close it. */
let spotify_settings_requested = false;
let shelf_popup_visible = false;

/** While the popup shows, moves its shelf to the album Spotify plays, and back to it after the user stops browsing. */
const shelf_popup_now_playing_follow_controller = create_shelf_window_now_playing_follow_controller(
  () => shelf_view,
  (following) => shelf_window_app_state.show_now_playing_strip_in_shelf_view(following),
);

document.addEventListener("keydown", (keyboard_event) => {
  if (keyboard_event.key === "Escape") {
    void invoke("hide_shelf_popup_command");
  }
});

/** Sends a request whose reply the popup does not use. */
function send_shelf_app_state_request(request_body: ShelfAppStateRequestBody): void {
  send_shelf_app_state_request_without_reply(shelf_app_state_request_client, request_body);
}

/** The Spotify connection view shows without a connected account and without demo mode, or when the user opens Settings. */
async function show_view_for_current_state(): Promise<void> {
  const { shelf_library_state, shelf_sync_state } = shelf_window_app_state;
  if (!shelf_library_state || !shelf_sync_state || !shelf_account_state) {
    return;
  }
  if (!shelf_library_state.album_view_available || spotify_settings_requested) {
    show_spotify_connection_view();
  } else {
    await show_library_view();
  }
}

function show_spotify_connection_view(): void {
  const account_state = shelf_account_state!;
  const album_view_available = shelf_window_app_state.shelf_library_state!.album_view_available;
  shown_shelf_popup_view = "spotify_connection_view";
  shelf_popup_visibility_reporter.set_shelf_view_shown(false);
  shelf_view_root.hidden = true;
  shelf_view?.pause();
  spotify_connection_view_root.hidden = false;
  render_spotify_connection_view(spotify_connection_view_root, {
    spotify_client_id: account_state.spotify_client_id,
    connected_spotify_display_name: account_state.connected_spotify_display_name,
    status_message: account_state.connection_status_message,
    on_connect: async (spotify_client_id) => {
      await shelf_app_state_request_client.request({ request_kind: "connect_spotify", spotify_client_id });
      spotify_settings_requested = false;
      await show_view_for_current_state();
    },
    on_disconnect: async () => {
      await shelf_app_state_request_client.request({ request_kind: "disconnect_spotify" });
      await show_view_for_current_state();
    },
    on_done: album_view_available
      ? () => {
          spotify_settings_requested = false;
          void show_view_for_current_state();
        }
      : null,
    on_try_demo: album_view_available
      ? null
      : async () => {
          await shelf_app_state_request_client.request({ request_kind: "try_demo" });
          spotify_settings_requested = false;
          await show_view_for_current_state();
        },
    on_quit: quit_shelf,
    start_at_login: account_state.start_at_login,
    on_start_at_login_change: (start_at_login) =>
      send_shelf_app_state_request({ request_kind: "change_start_at_login", start_at_login }),
  });
}

async function show_library_view(): Promise<void> {
  shown_shelf_popup_view = "shelf_view";
  spotify_connection_view_root.hidden = true;
  shelf_view_root.hidden = false;
  shelf_view ??= await (shelf_view_creation ??= create_popup_shelf_view(shelf_window_app_state.shelf_library_state!));
  shelf_popup_visibility_reporter.set_shelf_view_shown(shown_shelf_popup_view === "shelf_view");
  shelf_view.resume();
  shelf_window_app_state.show_library_in_shelf_view(shelf_view);
  shelf_window_app_state.show_now_playing_strip_in_shelf_view(shelf_popup_now_playing_follow_controller.is_following());
}

function create_popup_shelf_view(library_state: ShelfLibraryState): Promise<ShelfView> {
  return create_shelf_view(
    shelf_view_root,
    create_shelf_window_shelf_view_options({
      shelf_app_state_request_client,
      shelf_view_controls: "popup_toolbar",
      saved_album_sort_order: library_state.saved_album_sort_order,
      is_demo_mode_enabled: () => shelf_window_app_state.shelf_library_state?.demo_mode_enabled ?? false,
      on_open_settings: () => {
        spotify_settings_requested = true;
        show_spotify_connection_view();
      },
      on_browse_interaction: () => {
        shelf_window_app_state.cancel_album_jump_awaiting_list();
        shelf_popup_now_playing_follow_controller.note_browse_interaction();
      },
      on_album_play_requested: (saved_album) =>
        shelf_popup_now_playing_follow_controller.start_following(saved_album.spotify_album_id),
      show_provisional_now_playing_strip: (saved_album) => {
        shelf_window_app_state.show_provisional_now_playing_strip(saved_album);
        shelf_window_app_state.show_now_playing_strip_in_shelf_view(shelf_popup_now_playing_follow_controller.is_following());
      },
      get_now_playing_track: () => shelf_window_app_state.now_playing_track,
      get_resumable_paused_track: () => shelf_window_app_state.resumable_paused_track,
    }),
  );
}

/**
 * Resumes drawing and opens the album of the current track in the middle. An album outside the library is the guest album.
 * If its broadcast has not added it to the album list yet, the shelf opens it when the list holds it.
 * If no track plays, the shelf keeps its position and closes the centre album.
 * The shelf then follows the album of the current track.
 */
async function show_shelf_popup_contents(): Promise<void> {
  if (!shelf_view || shelf_view_root.hidden) {
    return;
  }
  shelf_view.resume();
  if (!shelf_account_state?.connected_spotify_display_name) {
    return;
  }
  // `shelf_app_state` uses a poll that the pointer on the tray icon started just before, and does not repeat it.
  const polled_now_playing_track = await shelf_app_state_request_client.request<SpotifyNowPlayingTrack | null>({
    request_kind: "poll_now_playing",
  });
  if (polled_now_playing_track) {
    shelf_window_app_state.jump_shelf_view_to_album_once_listed(shelf_view, polled_now_playing_track.spotify_album_id);
  } else {
    shelf_view.close_centre_album();
  }
  shelf_popup_now_playing_follow_controller.start_following(polled_now_playing_track?.spotify_album_id ?? null);
}

/** A change of the start-at-login setting alone does not draw the view again, so text typed in the form stays. */
function apply_shelf_account_state(account_state: ShelfAccountState): void {
  const previous_account_state = shelf_account_state;
  shelf_account_state = account_state;
  if (shown_shelf_popup_view === null) {
    void show_view_for_current_state();
    return;
  }
  const spotify_connection_view_changed =
    previous_account_state?.spotify_client_id !== account_state.spotify_client_id ||
    previous_account_state?.connected_spotify_display_name !== account_state.connected_spotify_display_name ||
    previous_account_state?.demo_mode_enabled !== account_state.demo_mode_enabled ||
    previous_account_state?.connection_status_message !== account_state.connection_status_message;
  if (shown_shelf_popup_view === "spotify_connection_view" && spotify_connection_view_changed) {
    show_spotify_connection_view();
  }
}

/**
 * While the popup shows, a new album that starts to play moves the shelf to it, unless the user browses the shelf.
 * While the popup is hidden, the shelf is set at once, so a click on the tray icon opens it ready.
 */
function apply_now_playing_track(now_playing_track: SpotifyNowPlayingTrack | null): void {
  if (shelf_popup_visible) {
    shelf_popup_now_playing_follow_controller.apply_now_playing_track(now_playing_track);
  } else {
    shelf_view?.show_now_playing_album_at_once(now_playing_track?.spotify_album_id ?? null);
  }
  shelf_window_app_state.show_now_playing_strip_in_shelf_view(shelf_popup_now_playing_follow_controller.is_following());
}

/**
 * A library change sets a new album list. While the popup is hidden, the shelf shows the current album at once.
 * While the popup shows, a following shelf opens the current album again.
 */
function open_current_album_after_album_list_reset(): void {
  const current_album_id = shelf_window_app_state.now_playing_track?.spotify_album_id ?? null;
  if (shelf_popup_visible) {
    open_current_album_in_following_shelf_view(shelf_view, shelf_popup_now_playing_follow_controller, current_album_id);
  } else {
    shelf_view?.show_now_playing_album_at_once(current_album_id);
  }
}

const shelf_window_app_state = new ShelfWindowAppState(shelf_app_state_request_client, {
  is_any_view_shown: () => shown_shelf_popup_view !== null,
  is_shelf_view_shown: () => shown_shelf_popup_view === "shelf_view",
  get_shelf_view: () => shelf_view,
  show_view_for_current_state,
  apply_now_playing_track,
  after_album_list_reset: open_current_album_after_album_list_reset,
  apply_shelf_account_state,
  listen_to_window_events: () => [
    listen("shelf_popup_shown", () => {
      shelf_popup_visible = true;
      shelf_popup_visibility_reporter.set_window_shown(true);
      void show_shelf_popup_contents();
    }),
    // Rust emits this after `shelf_popup_shown`, so Settings stays in view.
    getCurrentWebviewWindow().listen("shelf_popup_settings_requested", () => {
      spotify_settings_requested = true;
      void show_view_for_current_state();
    }),
    listen("shelf_popup_hidden", () => {
      shelf_popup_visible = false;
      shelf_window_app_state.cancel_album_jump_awaiting_list();
      const current_album_id = shelf_window_app_state.now_playing_track?.spotify_album_id ?? null;
      // The hidden shelf shows the current album, so it follows again, and `start_following` cancels a pending return.
      shelf_popup_now_playing_follow_controller.start_following(current_album_id);
      // The shelf is set now as the next showing will set it, so it does not change in view when the window opens.
      shelf_view?.show_now_playing_album_at_once(current_album_id);
      shelf_view?.pause();
      shelf_popup_visibility_reporter.set_window_shown(false);
    }),
  ],
}, Date.now);

void shelf_window_app_state.start();
