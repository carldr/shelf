import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import {
  SHELF_ACCOUNT_STATE_CHANGED_EVENT,
  SHELF_APP_STATE_REPLY_EVENT,
  SHELF_APP_STATE_REQUEST_EVENT,
  SHELF_LIBRARY_CHANGED_EVENT,
  SHELF_NOW_PLAYING_CHANGED_EVENT,
  SHELF_SYNC_STATE_CHANGED_EVENT,
  SHELF_WINDOW_MESSAGE_EVENT,
  type ShelfAccountState,
  type ShelfAppStateReply,
  type ShelfAppStateRequestBody,
  type ShelfAppStateSnapshot,
  type ShelfLibraryState,
  type ShelfNowPlayingState,
  type ShelfSyncState,
  type ShelfWindowMessage,
} from "./app_state/shelf_app_state_protocol";
import { ShelfAppStateRequestClient } from "./app_state/shelf_app_state_request_client";
import { ShelfWindowVisibilityReporter } from "./app_state/shelf_window_visibility_reporter";
import { draw_demo_album_cover_bitmap } from "./demo/demo_album_cover";
import { generate_demo_album_tracks } from "./demo/demo_album_tracks";
import {
  ALBUM_COVER_THUMBNAIL_SIZE_PX,
  load_cached_album_cover_bitmap,
  load_cached_album_cover_thumbnail_bitmap,
  resolve_album_covers_directory_path,
} from "./library/album_cover_cache";
import type { AlbumTracksLoad } from "./library/album_tracks";
import type { SavedAlbum } from "./library/saved_album";
import type { SpotifyNowPlayingTrack } from "./spotify/spotify_now_playing_poller";
import { create_shelf_view, type ShelfView } from "./views/shelf_view";
import { render_spotify_connection_view } from "./views/spotify_connection_view";

const SHELF_APP_STATE_WINDOW_LABEL = "shelf_app_state";

const shelf_view_root = document.getElementById("shelf_view_root")!;
const spotify_connection_view_root = document.getElementById("spotify_connection_view_root")!;

const shelf_app_state_request_client = new ShelfAppStateRequestClient(
  "shelf_popup",
  (request) => emitTo(SHELF_APP_STATE_WINDOW_LABEL, SHELF_APP_STATE_REQUEST_EVENT, request),
  (on_reply) =>
    getCurrentWebviewWindow().listen<ShelfAppStateReply>(SHELF_APP_STATE_REPLY_EVENT, (reply_event) =>
      on_reply(reply_event.payload),
    ),
  () => crypto.randomUUID(),
);

/** The now-playing poller runs only while the popup is shown on its shelf view, not on Settings. */
const shelf_popup_visibility_reporter = new ShelfWindowVisibilityReporter((shelf_window_visible) =>
  send_shelf_app_state_request({ request_kind: "shelf_window_visibility_changed", shelf_window_visible }),
);

/** The state from `shelf_app_state`. Null until the snapshot or the first broadcast arrives. */
let shelf_library_state: ShelfLibraryState | null = null;
let shelf_sync_state: ShelfSyncState | null = null;
let shelf_account_state: ShelfAccountState | null = null;
/** The current track, playing or paused. */
let now_playing_track: SpotifyNowPlayingTrack | null = null;

let shelf_view: ShelfView | null = null;
let shelf_view_creation: Promise<ShelfView> | null = null;
let shown_shelf_popup_view: "shelf_view" | "spotify_connection_view" | null = null;
/** The user opened Settings from the shelf view. Done, Connect and Try the demo close it. */
let spotify_settings_requested = false;
let shelf_popup_visible = false;

document.addEventListener("keydown", (keyboard_event) => {
  if (keyboard_event.key === "Escape") {
    void invoke("hide_shelf_window_command");
  }
});

/** Sends a request whose reply the popup does not use. */
function send_shelf_app_state_request(request_body: ShelfAppStateRequestBody): void {
  shelf_app_state_request_client
    .request(request_body)
    .catch((request_error) => console.warn(`Shelf could not ${request_body.request_kind}`, request_error));
}

function quit_shelf(): void {
  void invoke("quit_shelf_command");
}

/** The Spotify connection view shows without a connected account and without demo mode, or when the user opens Settings. */
async function show_view_for_current_state(): Promise<void> {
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
  const album_view_available = shelf_library_state!.album_view_available;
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
  shelf_view ??= await (shelf_view_creation ??= create_popup_shelf_view(shelf_library_state!));
  shelf_popup_visibility_reporter.set_shelf_view_shown(shown_shelf_popup_view === "shelf_view");
  shelf_view.resume();
  if (shelf_sync_state!.sync_progress_text !== null) {
    shelf_view.show_sync_in_progress(shelf_sync_state!.sync_progress_text);
    return;
  }
  shelf_view.show_albums(shelf_library_state!.sorted_saved_albums);
  if (shelf_library_state!.library_status_text) {
    shelf_view.show_sync_status(shelf_library_state!.library_status_text);
  }
}

function create_popup_shelf_view(library_state: ShelfLibraryState): Promise<ShelfView> {
  return create_shelf_view(shelf_view_root, {
    saved_album_sort_order: library_state.saved_album_sort_order,
    on_sort_order_change: (saved_album_sort_order) =>
      send_shelf_app_state_request({ request_kind: "change_sort_order", saved_album_sort_order }),
    on_refresh_library: () => send_shelf_app_state_request({ request_kind: "sync_library" }),
    on_open_settings: () => {
      spotify_settings_requested = true;
      show_spotify_connection_view();
    },
    on_quit: quit_shelf,
    on_album_click: (saved_album) =>
      send_shelf_app_state_request({ request_kind: "play_album", spotify_album_id: saved_album.spotify_album_id }),
    load_album_tracks,
    on_track_click: (saved_album, album_track) =>
      send_shelf_app_state_request({
        request_kind: "play_album_track",
        spotify_album_id: saved_album.spotify_album_id,
        album_track,
      }),
    load_cover_bitmap: (saved_album, size_px) =>
      shelf_library_state?.demo_mode_enabled
        ? draw_demo_album_cover_bitmap(saved_album, size_px)
        : load_cached_album_cover_bitmap(saved_album, size_px),
    load_cover_thumbnail_bitmap: (saved_album) =>
      shelf_library_state?.demo_mode_enabled
        ? draw_demo_album_cover_bitmap(saved_album, ALBUM_COVER_THUMBNAIL_SIZE_PX)
        : load_cached_album_cover_thumbnail_bitmap(saved_album),
  });
}

/** Generated tracks in demo mode. Otherwise the stored tracks at once, and a request for the rest to `shelf_app_state`. */
function load_album_tracks(saved_album: SavedAlbum): AlbumTracksLoad {
  if (shelf_library_state?.demo_mode_enabled) {
    const demo_album_tracks = generate_demo_album_tracks(saved_album);
    return {
      stored_album_tracks: demo_album_tracks,
      remaining_album_tracks: null,
      album_track_count: demo_album_tracks.length,
    };
  }
  return shelf_app_state_request_client.request_album_tracks(saved_album);
}

/**
 * Resumes drawing and opens the album of the current track in the middle.
 * If that album is not in the library, or no track plays, the shelf keeps its position and closes the centre album.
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
  if (!polled_now_playing_track || !shelf_view.jump_to_album(polled_now_playing_track.spotify_album_id)) {
    shelf_view.close_centre_album();
  }
}

function apply_shelf_library_state(library_state: ShelfLibraryState): void {
  const previous_library_state = shelf_library_state;
  shelf_library_state = library_state;
  if (
    shown_shelf_popup_view === null ||
    previous_library_state?.album_view_available !== library_state.album_view_available
  ) {
    void show_view_for_current_state();
  } else if (shown_shelf_popup_view === "shelf_view") {
    shelf_view?.show_albums(library_state.sorted_saved_albums);
  }
}

function apply_shelf_sync_state(sync_state: ShelfSyncState): void {
  shelf_sync_state = sync_state;
  if (shown_shelf_popup_view === null) {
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
 * The green bars mark only an album and a track that play, not paused ones.
 * While the popup is hidden, the shelf is set at once, so a click on the tray icon opens it ready.
 */
function apply_shelf_now_playing_state(now_playing_state: ShelfNowPlayingState): void {
  now_playing_track = now_playing_state.now_playing_track;
  const playing_track = now_playing_track?.is_playing ? now_playing_track : null;
  shelf_view?.set_now_playing_album(playing_track?.spotify_album_id ?? null);
  shelf_view?.set_now_playing_track(playing_track?.spotify_track_id ?? null);
  if (!shelf_popup_visible) {
    shelf_view?.show_now_playing_album_at_once(now_playing_track?.spotify_album_id ?? null);
  }
}

/**
 * Listens before the first request, so that the broadcasts at the end of the start of `shelf_app_state`
 * reach the popup even if `shelf_app_state` was not yet listening for the snapshot request.
 */
async function start_shelf_popup(): Promise<void> {
  await resolve_album_covers_directory_path();
  await Promise.all([
    listen<ShelfLibraryState>(SHELF_LIBRARY_CHANGED_EVENT, (state_event) => apply_shelf_library_state(state_event.payload)),
    listen<ShelfSyncState>(SHELF_SYNC_STATE_CHANGED_EVENT, (state_event) => apply_shelf_sync_state(state_event.payload)),
    listen<ShelfAccountState>(SHELF_ACCOUNT_STATE_CHANGED_EVENT, (state_event) =>
      apply_shelf_account_state(state_event.payload),
    ),
    listen<ShelfNowPlayingState>(SHELF_NOW_PLAYING_CHANGED_EVENT, (state_event) =>
      apply_shelf_now_playing_state(state_event.payload),
    ),
    getCurrentWebviewWindow().listen<ShelfWindowMessage>(SHELF_WINDOW_MESSAGE_EVENT, (message_event) =>
      shelf_view?.show_message(message_event.payload.message_text),
    ),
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
      // The shelf is set now as the next showing will set it, so it does not change in view when the window opens.
      shelf_view?.show_now_playing_album_at_once(now_playing_track?.spotify_album_id ?? null);
      shelf_view?.pause();
      shelf_popup_visibility_reporter.set_window_shown(false);
    }),
  ]);
  const shelf_app_state_snapshot = await shelf_app_state_request_client.request<ShelfAppStateSnapshot>({
    request_kind: "get_state_snapshot",
  });
  apply_shelf_sync_state(shelf_app_state_snapshot.sync);
  apply_shelf_now_playing_state(shelf_app_state_snapshot.now_playing);
  apply_shelf_account_state(shelf_app_state_snapshot.account);
  apply_shelf_library_state(shelf_app_state_snapshot.library);
}

void start_shelf_popup();
