import type { AlbumTrack } from "../library/album_tracks";
import type { GuestAlbum } from "../library/guest_album";
import type { SavedAlbum } from "../library/saved_album";
import type { SavedAlbumSortOrder } from "../library/saved_album_sort_order";
import type { SpotifyNowPlayingTrack } from "../spotify/spotify_now_playing_poller";
import type { SpotifyRateLimitBlock } from "../spotify/spotify_web_api_client";

/**
 * The events between the hidden `shelf_app_state` window, which owns the app state,
 * and the shelf windows, which show it. The owner broadcasts state changes with `emit`.
 * A shelf window sends a request with `emitTo("shelf_app_state", ...)`. The owner answers with `emitTo(window_label, ...)`.
 */

export type ShelfWindowLabel = "shelf_popup" | "shelf_edge";

export interface ShelfLibraryState {
  sorted_saved_albums: SavedAlbum[];
  saved_album_sort_order: SavedAlbumSortOrder;
  demo_mode_enabled: boolean;
  /** False when no Spotify account is connected and demo mode is off. */
  album_view_available: boolean;
  /**
   * "Synced <date of the stored library>", the demo notice, or empty without a library.
   * A shelf view shows it each time it opens while no sync runs.
   */
  library_status_text: string;
}

export interface ShelfSyncState {
  /** The result of the last sync: "Synced <date>" or "Sync failed: <reason>". Empty before the first sync. */
  sync_status_text: string;
  sync_progress_text: string | null;
}

/** The last paused track, and the position it paused at. The name, artists and duration are for the now-playing strip. */
export interface ShelfResumablePausedTrack {
  spotify_album_id: string;
  spotify_album_uri: string;
  spotify_track_uri: string;
  track_name: string;
  track_artist_names: string;
  track_duration_ms: number;
  track_progress_ms: number;
}

export interface ShelfNowPlayingState {
  /** The current track, playing or paused. A view marks the album only when `is_playing` is true. */
  now_playing_track: SpotifyNowPlayingTrack | null;
  /** Whether the current track is in the user's Liked Songs. Null while unknown, or without a track. */
  now_playing_track_in_liked_songs: boolean | null;
  /**
   * The last paused track. It stays after the Spotify player is gone, for example after Spotify quits,
   * so that play-pause on the strip resumes it. A track that plays clears it.
   * It is not the current track, so a new album that it belongs to does not move a following shelf.
   * Without a current track, the shelves open its album and return to it, and the strip shows it.
   */
  resumable_paused_track: ShelfResumablePausedTrack | null;
  /**
   * The album of the current track, playing or paused, when the library does not hold it.
   * Without a current track, the guest stays while it is the album of the resumable paused track.
   * Null in demo mode and for a library album. The shelf windows show it in the middle of the album list.
   */
  now_playing_guest_album: GuestAlbum | null;
}

export interface ShelfAccountState {
  spotify_client_id: string | null;
  /** True while Shelf holds a working refresh token, also before `GET /me` gives the display name. */
  spotify_account_connected: boolean;
  /** Null without a connected account, and while `GET /me` has not succeeded yet. */
  connected_spotify_display_name: string | null;
  demo_mode_enabled: boolean;
  start_at_login: boolean;
  connection_status_message: string | null;
  /** Spotify's rate-limit block while it lasts, else null. The shelf views show the rate-limit panel for it. */
  spotify_rate_limit_block: SpotifyRateLimitBlock | null;
}

/** The reply value of the `get_state_snapshot` request. */
export interface ShelfAppStateSnapshot {
  library: ShelfLibraryState;
  sync: ShelfSyncState;
  now_playing: ShelfNowPlayingState;
  account: ShelfAccountState;
}

export const SHELF_LIBRARY_CHANGED_EVENT = "shelf_library_changed";
export const SHELF_SYNC_STATE_CHANGED_EVENT = "shelf_sync_state_changed";
export const SHELF_NOW_PLAYING_CHANGED_EVENT = "shelf_now_playing_changed";
export const SHELF_ACCOUNT_STATE_CHANGED_EVENT = "shelf_account_state_changed";

/** Window to owner. */
export const SHELF_APP_STATE_REQUEST_EVENT = "shelf_app_state_request";

/** Owner to one window. Each request gets exactly one reply. */
export const SHELF_APP_STATE_REPLY_EVENT = "shelf_app_state_reply";

/** Owner to the window that asked, for playback errors and the demo-mode notice. Payload: `ShelfWindowMessage`. */
export const SHELF_WINDOW_MESSAGE_EVENT = "shelf_window_message";

export interface ShelfWindowMessage {
  message_text: string;
}

/**
 * `load_album_tracks` replies with the tracks from `start_offset` on.
 * `like_track` and `unlike_track` reply with an error message when Spotify refuses the change.
 * `save_guest_album` replies true when Spotify added the album to the library. Else it replies false,
 * and a `ShelfWindowMessage` gives the reason to the window that asked.
 */
export type ShelfAppStateRequestBody =
  | { request_kind: "get_state_snapshot" }
  | { request_kind: "play_album"; spotify_album_id: string }
  | { request_kind: "play_album_track"; spotify_album_id: string; album_track: AlbumTrack }
  | { request_kind: "load_album_tracks"; spotify_album_id: string; start_offset: number }
  | { request_kind: "sync_library" }
  | { request_kind: "change_sort_order"; saved_album_sort_order: SavedAlbumSortOrder }
  | { request_kind: "connect_spotify"; spotify_client_id: string }
  | { request_kind: "disconnect_spotify" }
  | { request_kind: "try_demo" }
  | { request_kind: "change_start_at_login"; start_at_login: boolean }
  | { request_kind: "shelf_window_visibility_changed"; shelf_window_visible: boolean }
  | { request_kind: "poll_now_playing" }
  | { request_kind: "like_track"; spotify_track_uri: string }
  | { request_kind: "unlike_track"; spotify_track_uri: string }
  | { request_kind: "save_guest_album"; spotify_album_id: string }
  | { request_kind: "pause_playback" }
  | { request_kind: "resume_playback" }
  | { request_kind: "skip_to_next_track" }
  | { request_kind: "skip_to_previous_track" };

export type ShelfAppStateRequest = { request_id: string; window_label: ShelfWindowLabel } & ShelfAppStateRequestBody;

export type ShelfAppStateReply = { request_id: string } & (
  | { reply_ok: true; reply_value: unknown }
  | { reply_ok: false; reply_error_message: string }
);
