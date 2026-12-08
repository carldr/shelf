import { invoke } from "@tauri-apps/api/core";
import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { draw_demo_album_cover_bitmap } from "../demo/demo_album_cover";
import { generate_demo_album_tracks } from "../demo/demo_album_tracks";
import {
  ALBUM_COVER_THUMBNAIL_SIZE_PX,
  load_cached_album_cover_bitmap,
  load_cached_album_cover_thumbnail_bitmap,
} from "../library/album_cover_cache";
import type { AlbumTracksLoad } from "../library/album_tracks";
import { is_guest_album } from "../library/guest_album";
import type { SavedAlbum } from "../library/saved_album";
import type { SavedAlbumSortOrder } from "../library/saved_album_sort_order";
import type { SpotifyNowPlayingTrack } from "../spotify/spotify_now_playing_poller";
import { ShelfNowPlayingFollowController } from "../shelf/shelf_now_playing_follow";
import type { ShelfView, ShelfViewControls, ShelfViewOptions } from "../views/shelf_view";
import { choose_album_click_request } from "./shelf_album_click_request";
import {
  SHELF_APP_STATE_REPLY_EVENT,
  SHELF_APP_STATE_REQUEST_EVENT,
  type ShelfAppStateReply,
  type ShelfAppStateRequestBody,
  type ShelfResumablePausedTrack,
  type ShelfWindowLabel,
} from "./shelf_app_state_protocol";
import { ShelfAppStateRequestClient } from "./shelf_app_state_request_client";

/**
 * The parts that `shelf_popup_main.ts` and `shelf_edge_main.ts` share:
 * the request client of a shelf window, and the shelf view options that send requests to `shelf_app_state`.
 */

const SHELF_APP_STATE_WINDOW_LABEL = "shelf_app_state";

/** Sends the requests of the shelf window to `shelf_app_state`, and receives the replies in that window only. */
export function create_shelf_window_app_state_request_client(window_label: ShelfWindowLabel): ShelfAppStateRequestClient {
  return new ShelfAppStateRequestClient(
    window_label,
    (request) => emitTo(SHELF_APP_STATE_WINDOW_LABEL, SHELF_APP_STATE_REQUEST_EVENT, request),
    (on_reply) =>
      getCurrentWebviewWindow().listen<ShelfAppStateReply>(SHELF_APP_STATE_REPLY_EVENT, (reply_event) =>
        on_reply(reply_event.payload),
      ),
    () => crypto.randomUUID(),
  );
}

/** Sends a request whose reply the shelf window does not use. A failure goes to the console as a warning. */
export function send_shelf_app_state_request_without_reply(
  shelf_app_state_request_client: ShelfAppStateRequestClient,
  request_body: ShelfAppStateRequestBody,
): void {
  shelf_app_state_request_client
    .request(request_body)
    .catch((request_error) => console.warn(`Shelf could not ${request_body.request_kind}`, request_error));
}

export function quit_shelf(): void {
  void invoke("quit_shelf_command");
}

/**
 * A follow controller that moves the window's shelf view, with the real clock and timers.
 * `on_following_change` receives each change between following and browsing.
 */
export function create_shelf_window_now_playing_follow_controller(
  get_shelf_view: () => ShelfView | null,
  on_following_change: (following: boolean) => void,
): ShelfNowPlayingFollowController {
  return new ShelfNowPlayingFollowController({
    now_ms: Date.now,
    set_timeout: (callback, delay_ms) => setTimeout(callback, delay_ms),
    clear_timeout: (timeout_handle) => clearTimeout(timeout_handle),
    bring_album_to_middle_and_open: (spotify_album_id) =>
      void get_shelf_view()?.bring_album_to_middle_and_open(spotify_album_id),
    close_edge_settings_panel: () => get_shelf_view()?.close_edge_settings_panel(),
    on_following_change,
  });
}

/**
 * A library change sets a new album list in the shelf view. A following shelf then opens the current album again.
 * A browsing shelf stays where it is.
 */
export function open_current_album_in_following_shelf_view(
  shelf_view: ShelfView | null,
  now_playing_follow_controller: ShelfNowPlayingFollowController,
  current_album_id: string | null,
): void {
  if (current_album_id && now_playing_follow_controller.is_following()) {
    shelf_view?.bring_album_to_middle_and_open(current_album_id);
  }
}

export interface ShelfWindowShelfViewOptionsParameters {
  shelf_app_state_request_client: ShelfAppStateRequestClient;
  shelf_view_controls: ShelfViewControls;
  saved_album_sort_order: SavedAlbumSortOrder;
  /** Read at each cover and track load, because demo mode can change after the shelf view starts. */
  is_demo_mode_enabled: () => boolean;
  on_open_settings: () => void;
  /** Receives each browse interaction on the shelf view. */
  on_browse_interaction: () => void;
  /**
   * Receives the album of each play request, from a click on the open album or on a track row.
   * A click on the current album sends no request, and a click on a strip button is not a play request.
   */
  on_album_play_requested: (saved_album: SavedAlbum) => void;
  /**
   * Receives the album of a click that plays it from its first track, after `on_album_play_requested`.
   * The window shows the now-playing strip for that track at once.
   */
  show_provisional_now_playing_strip: (saved_album: SavedAlbum) => void;
  /** The current track, playing or paused, as the window last received it. A click on its album does nothing. */
  get_now_playing_track: () => SpotifyNowPlayingTrack | null;
  /** The last paused track, as the window last received it. A click on its album does nothing. */
  get_resumable_paused_track: () => ShelfResumablePausedTrack | null;
}

/** Shelf view options that send each action to `shelf_app_state`, and load covers and tracks for the current mode. */
export function create_shelf_window_shelf_view_options(parameters: ShelfWindowShelfViewOptionsParameters): ShelfViewOptions {
  const { shelf_app_state_request_client, is_demo_mode_enabled } = parameters;
  const send_request = (request_body: ShelfAppStateRequestBody) =>
    send_shelf_app_state_request_without_reply(shelf_app_state_request_client, request_body);
  return {
    shelf_view_controls: parameters.shelf_view_controls,
    saved_album_sort_order: parameters.saved_album_sort_order,
    on_sort_order_change: (saved_album_sort_order) =>
      send_request({ request_kind: "change_sort_order", saved_album_sort_order }),
    on_refresh_library: () => send_request({ request_kind: "sync_library" }),
    on_open_settings: parameters.on_open_settings,
    on_quit: quit_shelf,
    on_album_click: (saved_album) => {
      const album_click_request = choose_album_click_request(
        saved_album,
        parameters.get_now_playing_track(),
        parameters.get_resumable_paused_track(),
      );
      if (!album_click_request) {
        return;
      }
      parameters.on_album_play_requested(saved_album);
      parameters.show_provisional_now_playing_strip(saved_album);
      send_request(album_click_request);
    },
    on_browse_interaction: parameters.on_browse_interaction,
    // A pause, a resume or a skip keeps the shelf following the current album, so it is no play request.
    on_now_playing_playback_control_click: (playback_control_request_kind) =>
      send_request({ request_kind: playback_control_request_kind }),
    // `request`, not `send_request`, so that a refused change rejects with the message to show.
    on_now_playing_track_like_change: (spotify_track_uri, track_in_liked_songs) =>
      shelf_app_state_request_client.request<void>({
        request_kind: track_in_liked_songs ? "like_track" : "unlike_track",
        spotify_track_uri,
      }),
    load_album_tracks: (saved_album) =>
      load_album_tracks(saved_album, is_demo_mode_enabled(), shelf_app_state_request_client),
    on_track_click: (saved_album, album_track) => {
      parameters.on_album_play_requested(saved_album);
      send_request({ request_kind: "play_album_track", spotify_album_id: saved_album.spotify_album_id, album_track });
    },
    load_cover_bitmap: (saved_album, size_px) =>
      is_demo_mode_enabled()
        ? draw_demo_album_cover_bitmap(saved_album, size_px)
        : is_uncached_guest_album(saved_album)
          ? Promise.resolve(null)
          : load_cached_album_cover_bitmap(saved_album, size_px),
    load_cover_thumbnail_bitmap: (saved_album) =>
      is_demo_mode_enabled()
        ? draw_demo_album_cover_bitmap(saved_album, ALBUM_COVER_THUMBNAIL_SIZE_PX)
        : is_uncached_guest_album(saved_album)
          ? Promise.resolve(null)
          : load_cached_album_cover_thumbnail_bitmap(saved_album),
  };
}

/** A guest album whose cover the cache does not hold yet. It shows a neutral insert, so Shelf reads no cover file for it. */
function is_uncached_guest_album(saved_album: SavedAlbum): boolean {
  return is_guest_album(saved_album) && !saved_album.guest_cover_cached;
}

/** Generated tracks in demo mode. Otherwise the stored tracks at once, and a request for the rest to `shelf_app_state`. */
function load_album_tracks(
  saved_album: SavedAlbum,
  demo_mode_enabled: boolean,
  shelf_app_state_request_client: ShelfAppStateRequestClient,
): AlbumTracksLoad {
  if (demo_mode_enabled) {
    const demo_album_tracks = generate_demo_album_tracks(saved_album);
    return {
      stored_album_tracks: demo_album_tracks,
      remaining_album_tracks: null,
      album_track_count: demo_album_tracks.length,
    };
  }
  return shelf_app_state_request_client.request_album_tracks(saved_album);
}
