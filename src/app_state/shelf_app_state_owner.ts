import type { AppSettings } from "../app_settings_store";
import { generate_demo_saved_albums } from "../demo/demo_saved_albums";
import { fetch_spotify_album_tracks, type AlbumTrack } from "../library/album_tracks";
import { convert_spotify_player_album_to_guest_album, type GuestAlbum } from "../library/guest_album";
import type { SavedAlbum } from "../library/saved_album";
import { sort_saved_albums } from "../library/saved_album_sort_order";
import { is_saved_albums_library_stale, type SavedAlbumsLibrary } from "../library/saved_albums_library_store";
import {
  fetch_first_saved_albums_page,
  insert_saved_album_into_saved_albums_library,
  type SavedAlbumsSyncProgress,
} from "../library/saved_albums_sync";
import type { SpotifyAccessTokenSession } from "../spotify/spotify_access_token_session";
import {
  describe_spotify_playback_error,
  is_spotify_playback_command_refused,
  pause_spotify_playback,
  resume_spotify_playback,
  skip_spotify_playback_to_next_track,
  seek_spotify_playback_to_track_start,
  skip_spotify_playback_to_previous_track,
} from "../spotify/spotify_album_playback";
import {
  check_spotify_library_contains_uris,
  describe_spotify_album_save_error,
  describe_spotify_library_change_error,
  remove_spotify_library_uris,
  save_spotify_library_uris,
} from "../spotify/spotify_library_items";
import {
  compute_now_playing_track_progress_ms,
  NOW_PLAYING_POLL_INTERVAL_MS,
  SpotifyNowPlayingPoller,
  type SpotifyNowPlayingTrack,
} from "../spotify/spotify_now_playing_poller";
import {
  SpotifyRefreshTokenRejectedError,
  SpotifyTokenRequestError,
  type SpotifyTokenResponse,
} from "../spotify/spotify_pkce_auth";
import {
  SpotifyRateLimitedError,
  SpotifyWebApiError,
  type SpotifyAccessTokenProvider,
  type SpotifyWebApiClient,
  type SpotifyRateLimitBlock,
  type SpotifyWebApiRateLimitGate,
} from "../spotify/spotify_web_api_client";
import {
  SHELF_ACCOUNT_STATE_CHANGED_EVENT,
  SHELF_APP_STATE_REPLY_EVENT,
  SHELF_LIBRARY_CHANGED_EVENT,
  SHELF_NOW_PLAYING_CHANGED_EVENT,
  SHELF_SYNC_STATE_CHANGED_EVENT,
  SHELF_WINDOW_MESSAGE_EVENT,
  type ShelfAccountState,
  type ShelfAppStateReply,
  type ShelfAppStateRequest,
  type ShelfAppStateSnapshot,
  type ShelfLibraryState,
  type ShelfNowPlayingState,
  type ShelfResumablePausedTrack,
  type ShelfSyncState,
  type ShelfWindowLabel,
  type ShelfWindowMessage,
} from "./shelf_app_state_protocol";

/** The parts of `SpotifyAccessTokenSession` that the owner uses. */
export type ShelfSpotifyAccessTokenSession = SpotifyAccessTokenProvider &
  Pick<SpotifyAccessTokenSession, "disconnect" | "stop_token_refresh">;

/** The parts of `SpotifyWebApiClient` that the owner and the functions it calls use. */
export type ShelfSpotifyWebApiClient = Pick<
  SpotifyWebApiClient,
  "get_json" | "get_json_or_null" | "send_request" | "get_rate_limited_until_ms"
>;

/** The side effects of the owner. `shelf_app_state_main.ts` gives the real ones, and tests give fakes. */
export interface ShelfAppStateOwnerDependencies {
  load_app_settings: () => Promise<AppSettings>;
  save_app_settings: (app_settings: AppSettings) => Promise<void>;
  /** Returns null when the Keychain holds no refresh token. It sends no token request. */
  start_access_token_session_from_keychain: (spotify_client_id: string) => Promise<ShelfSpotifyAccessTokenSession | null>;
  /** Opens Spotify's consent page in the browser and returns tokens once the user approves. */
  authorize_spotify_with_pkce: (spotify_client_id: string) => Promise<SpotifyTokenResponse>;
  /** Saves the new refresh token in the Keychain. */
  start_access_token_session_from_authorization: (
    spotify_client_id: string,
    token_response: SpotifyTokenResponse,
  ) => Promise<ShelfSpotifyAccessTokenSession>;
  create_spotify_web_api_client: (access_token_session: ShelfSpotifyAccessTokenSession) => ShelfSpotifyWebApiClient;
  load_saved_albums_library: () => Promise<SavedAlbumsLibrary | null>;
  sync_saved_albums_library: (
    spotify_web_api_client: ShelfSpotifyWebApiClient,
    previous_saved_albums_library: SavedAlbumsLibrary | null,
    on_progress: (sync_progress: SavedAlbumsSyncProgress) => void,
    read_kept_cover_image_urls: () => readonly string[],
  ) => Promise<SavedAlbumsLibrary>;
  /** Caches the guest album's cover through the cover cache, and returns the fields that change: the flag and the colour. */
  cache_guest_album_cover: (guest_album: GuestAlbum) => Promise<Pick<GuestAlbum, "guest_cover_cached" | "cover_dominant_colour">>;
  /** Caches the cover of one library album, as the sync does, and returns the album with its colour. */
  cache_saved_album_cover: (saved_album: SavedAlbum) => Promise<SavedAlbum>;
  /** Writes albums.json. */
  save_saved_albums_library: (saved_albums_library: SavedAlbumsLibrary) => Promise<void>;
  /**
   * Plays the album from `start_spotify_track_uri`, or from its first track when that is null,
   * `start_position_ms` into that track.
   */
  play_spotify_album: (
    spotify_album_uri: string,
    spotify_web_api_client: ShelfSpotifyWebApiClient,
    start_spotify_track_uri: string | null,
    start_position_ms: number,
  ) => Promise<void>;
  apply_start_at_login_setting: (start_at_login: boolean) => Promise<void>;
  delete_spotify_refresh_token: () => Promise<void>;
  /** Sends the event to every window. */
  broadcast: (event_name: string, payload: unknown) => Promise<void>;
  /** Sends the event to one window only. */
  emit_to_window: (window_label: ShelfWindowLabel, event_name: string, payload: unknown) => Promise<void>;
  now_ms: () => number;
  /** The one rate-limit gate that every Web API client shares. The block comes from it, so it outlives a reconnect. */
  spotify_web_api_rate_limit_gate: Pick<SpotifyWebApiRateLimitGate, "get_rate_limited_until_ms" | "get_rate_limit_block">;
  set_interval: (callback: () => void, interval_ms: number) => ReturnType<typeof setInterval>;
  clear_interval: (interval_handle: ReturnType<typeof setInterval>) => void;
  set_timeout: (callback: () => void, delay_ms: number) => ReturnType<typeof setTimeout>;
  clear_timeout: (timeout_handle: ReturnType<typeof setTimeout>) => void;
}

interface ConnectedSpotifyAccount {
  access_token_session: ShelfSpotifyAccessTokenSession;
  spotify_web_api_client: ShelfSpotifyWebApiClient;
  /** Null until `GET /me` succeeds. The account counts as connected before that, so the shelves show the stored library. */
  spotify_display_name: string | null;
  now_playing_poller: SpotifyNowPlayingPoller;
  /** See `ShelfNowPlayingState.resumable_paused_track`. */
  resumable_paused_track: ShelfResumablePausedTrack | null;
}

/**
 * Whether the first `GET /me` of the account succeeded. Before it, only the `GET /me` retries and the user's
 * commands send requests, so a failing token endpoint gets no request from a poll or a check.
 */
function is_spotify_current_user_read(connected_spotify_account: ConnectedSpotifyAccount): boolean {
  return connected_spotify_account.spotify_display_name !== null;
}

/** The play that a resume without an active device falls back to failed. Its error is a play error. */
class ResumeFallbackPlayAlbumError extends Error {
  constructor(readonly play_album_error: unknown) {
    super(describe_error(play_album_error));
  }
}

/** Whether one track is in Liked Songs, as Spotify last answered. */
interface SpotifyTrackLikedSongsState {
  spotify_track_uri: string;
  in_liked_songs: boolean;
}

/** Spotify takes a moment to report a change that Shelf requested, so the poll after it waits this long. */
const NOW_PLAYING_POLL_AFTER_CHANGE_DELAY_MS = 1_000;

/** A poll that the pointer on the tray icon starts serves a showing within this time, and blocks another such poll. */
const HOVER_NOW_PLAYING_POLL_REUSE_MS = 2_500;
/** While a track plays, Shelf checks again this long after the last check whether the track is in Liked Songs. */
const LIKED_SONGS_RECHECK_INTERVAL_MS = 30_000;
/** After a `GET /me` or a token refresh that failed with a 5xx or a network error, Shelf tries again this long later. */
const SPOTIFY_CURRENT_USER_RETRY_DELAY_MS = 30_000;
/** Previous restarts the current track once it has played this long, as the Spotify app does. */
const PREVIOUS_TRACK_RESTARTS_TRACK_AFTER_MS = 5_000;

/** A play, pause, resume or skip that the owner sends to Spotify. */
type SpotifyPlaybackCommandKind = "play_album" | "pause" | "resume" | "next_track" | "previous_track";

/** Names the command in a playback error message. */
const FAILED_ACTION_TEXT_BY_SPOTIFY_PLAYBACK_COMMAND_KIND: Record<SpotifyPlaybackCommandKind, string> = {
  play_album: "play the album",
  pause: "pause",
  resume: "resume",
  next_track: "skip to the next track",
  previous_track: "skip to the previous track",
};

const DEMO_PLAYBACK_NOTICE_TEXT = "This is the demo library. Connect Spotify in Settings to play your own albums.";
const DEMO_LIBRARY_STATUS_TEXT = "Demo library. Connect Spotify in Settings to see your own albums.";

function describe_error(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Whether a failed `GET /me` can succeed later without a new sign-in: a rate limit, a 5xx or a network error.
 * The failure can come from `GET /me` or from the token refresh before it.
 * Another HTTP error lasts, for example a 403 for a user who is not on the app's allowlist.
 */
function is_spotify_current_user_failure_temporary(current_user_error: unknown): boolean {
  if (current_user_error instanceof SpotifyWebApiError || current_user_error instanceof SpotifyTokenRequestError) {
    return current_user_error.http_status === 429 || current_user_error.http_status >= 500;
  }
  return !(current_user_error instanceof SpotifyRefreshTokenRejectedError);
}

/** The resumable paused track for `now_playing_track` at `track_progress_ms`. */
function build_resumable_paused_track(
  now_playing_track: SpotifyNowPlayingTrack,
  track_progress_ms: number,
): ShelfResumablePausedTrack {
  return {
    spotify_album_id: now_playing_track.spotify_album_id,
    spotify_album_uri: now_playing_track.spotify_player_album.uri,
    spotify_track_uri: now_playing_track.spotify_track_uri,
    track_name: now_playing_track.track_name,
    track_artist_names: now_playing_track.track_artist_names,
    track_duration_ms: now_playing_track.track_duration_ms,
    track_progress_ms,
  };
}

/**
 * Owns the app state in the hidden `shelf_app_state` window: settings, the one Spotify token session,
 * the library, sync, track reads, playback and the now-playing poller.
 * It broadcasts each state change to the shelf windows and answers their requests.
 */
export class ShelfAppStateOwner {
  /** `start()` sets it. Requests wait for `start()`, so they always see it set. */
  private app_settings!: AppSettings;
  private connected_spotify_account: ConnectedSpotifyAccount | null = null;
  private saved_albums_library: SavedAlbumsLibrary | null = null;
  /** The error from the start of the token session, shown on the Spotify connection view. */
  private connection_status_message: string | null = null;
  /** The rate-limit block of the last account broadcast. A block with another end or reason is broadcast. */
  private broadcast_spotify_rate_limit_block: SpotifyRateLimitBlock | null = null;
  /** The timeout at the end of the broadcast rate-limit block. It broadcasts the state without the block. */
  private spotify_rate_limit_block_end_timeout: {
    rate_limited_until_ms: number;
    timeout_handle: ReturnType<typeof setTimeout>;
  } | null = null;
  private library_sync_in_progress = false;
  /** A sync request that arrived during a sync. One more sync runs when the current one ends. */
  private library_sync_requested_during_sync = false;
  private library_sync_progress_text = "";
  /** The result of the last sync. */
  private sync_status_text = "";
  /** Tracks past those stored at sync, read from Spotify on a spin and kept until Shelf quits. */
  private readonly remaining_album_tracks_by_spotify_album_id = new Map<string, Promise<AlbumTrack[]>>();
  private readonly visible_shelf_windows = new Set<ShelfWindowLabel>();
  private now_playing_poll_interval_handle: ReturnType<typeof setInterval> | null = null;
  /** See `ShelfNowPlayingState.now_playing_guest_album`. `update_now_playing_guest_album` sets it. */
  private now_playing_guest_album: GuestAlbum | null = null;
  /**
   * The cover caching of the last guest. It settles when the attempt ends, with or without a cover.
   * `add_saved_guest_album_to_library` waits for it, so that the cover of the album downloads only once.
   */
  private guest_album_cover_caching: { spotify_album_id: string; cover_caching_ended: Promise<void> } | null = null;
  /** The running adds of saved guest albums. A second add of the same album joins the running one. */
  private readonly saved_guest_album_additions_by_spotify_album_id = new Map<string, Promise<void>>();
  /** The Liked Songs state of the last track that Shelf checked. It counts only while that track is current. */
  private track_liked_songs_state: SpotifyTrackLikedSongsState | null = null;
  /** The track of the last Liked Songs check that Shelf started, and when it started. */
  private last_liked_songs_check: { spotify_track_uri: string; checked_at_ms: number } | null = null;
  /** Counts the likes and unlikes that completed. A check that started before one of them drops its answer. */
  private completed_liked_songs_change_count = 0;
  /** The last poll that the pointer on the tray icon started, and when. */
  private hover_now_playing_poll: {
    started_at_ms: number;
    now_playing_track: Promise<SpotifyNowPlayingTrack | null>;
  } | null = null;
  private mark_start_completed: () => void = () => {};
  private readonly start_completed = new Promise<void>((resolve) => (this.mark_start_completed = resolve));

  constructor(private readonly owner_dependencies: ShelfAppStateOwnerDependencies) {}

  /**
   * Loads the settings, the token session and the library. Requests wait until it completes.
   * It then broadcasts every state once, so that a shelf window whose first request was lost still gets the state.
   */
  async start(): Promise<void> {
    try {
      await this.load_state_at_start();
    } finally {
      this.mark_start_completed();
      this.broadcast_every_state();
    }
  }

  /** Answers the request with exactly one reply to the window that sent it. */
  async handle_request(request: ShelfAppStateRequest): Promise<void> {
    await this.start_completed;
    let reply: ShelfAppStateReply;
    try {
      const reply_value = await this.answer_request(request);
      reply = { request_id: request.request_id, reply_ok: true, reply_value: reply_value ?? null };
    } catch (request_error) {
      reply = { request_id: request.request_id, reply_ok: false, reply_error_message: describe_error(request_error) };
    }
    // A request can meet a 429, and a window that becomes visible needs the rate-limit block of now.
    this.broadcast_account_state_if_spotify_rate_limit_block_changed();
    await this.owner_dependencies.emit_to_window(request.window_label, SHELF_APP_STATE_REPLY_EVENT, reply);
  }

  /**
   * The pointer on the tray icon reads Spotify's state, so that the hidden popup can set its shelf
   * and a click opens it ready.
   */
  async handle_tray_icon_hovered(): Promise<void> {
    const now_playing_poller = this.connected_spotify_account?.now_playing_poller;
    if (!now_playing_poller || this.visible_shelf_windows.has("shelf_popup") || this.recent_hover_now_playing_poll()) {
      return;
    }
    const now_playing_track = this.poll_now_playing_track(now_playing_poller);
    this.hover_now_playing_poll = { started_at_ms: this.owner_dependencies.now_ms(), now_playing_track };
    await now_playing_track;
    this.broadcast_now_playing_state();
  }

  private async load_state_at_start(): Promise<void> {
    this.app_settings = await this.owner_dependencies.load_app_settings();
    // Applied at every start, so a new install registers the login item without a visit to Settings.
    void this.owner_dependencies.apply_start_at_login_setting(this.app_settings.start_at_login);
    if (this.app_settings.demo_mode_enabled) {
      this.load_demo_library();
      return;
    }
    if (!this.app_settings.spotify_client_id) {
      return;
    }
    try {
      const access_token_session = await this.owner_dependencies.start_access_token_session_from_keychain(
        this.app_settings.spotify_client_id,
      );
      if (!access_token_session) {
        return;
      }
      this.connected_spotify_account = this.create_connected_spotify_account(access_token_session);
    } catch (start_error) {
      // The session start only reads the Keychain. The token refresh runs with the first `GET /me`.
      console.warn("Shelf could not read the Spotify refresh token from the Keychain", start_error);
      this.connection_status_message = describe_error(start_error);
      return;
    }
    this.saved_albums_library = await this.owner_dependencies.load_saved_albums_library();
    // The start does not wait for `GET /me`, so both shelves show the stored library while the client retries.
    // The sync waits for `GET /me`, so that it sends no request while Spotify's rate limit blocks Shelf.
    // A lasting failure of `GET /me` disconnects the account and broadcasts it, so the throw needs no handling here.
    void this.read_spotify_display_name_until_read(this.connected_spotify_account, () => {
      if (is_saved_albums_library_stale(this.saved_albums_library, this.owner_dependencies.now_ms())) {
        void this.sync_library();
      }
    }).catch(() => {});
  }

  private async answer_request(request: ShelfAppStateRequest): Promise<unknown> {
    switch (request.request_kind) {
      case "get_state_snapshot":
        return this.state_snapshot();
      case "play_album":
        return this.play_album_on_spotify(request.window_label, this.find_saved_album(request.spotify_album_id), null);
      case "play_album_track":
        return this.play_album_on_spotify(
          request.window_label,
          this.find_saved_album(request.spotify_album_id),
          request.album_track,
        );
      case "like_track":
        return this.change_track_in_liked_songs(request.spotify_track_uri, true);
      case "unlike_track":
        return this.change_track_in_liked_songs(request.spotify_track_uri, false);
      case "save_guest_album":
        return this.save_guest_album_in_spotify_library(request.window_label, request.spotify_album_id);
      case "pause_playback":
        return this.send_spotify_playback_command(request.window_label, "pause", (connected_spotify_account) =>
          pause_spotify_playback(connected_spotify_account.spotify_web_api_client),
        );
      case "resume_playback":
        return this.send_spotify_playback_command(request.window_label, "resume", (connected_spotify_account) =>
          this.resume_or_play_current_track_again(connected_spotify_account),
        );
      case "skip_to_next_track":
        return this.send_spotify_playback_command(request.window_label, "next_track", (connected_spotify_account) =>
          skip_spotify_playback_to_next_track(connected_spotify_account.spotify_web_api_client),
        );
      case "skip_to_previous_track":
        return this.send_spotify_playback_command(request.window_label, "previous_track", (connected_spotify_account) =>
          this.restart_track_or_skip_to_previous_track(connected_spotify_account),
        );
      case "load_album_tracks":
        return this.read_remaining_album_tracks(request.spotify_album_id, request.start_offset);
      case "sync_library":
        return this.sync_library();
      case "change_sort_order":
        this.app_settings = { ...this.app_settings, saved_album_sort_order: request.saved_album_sort_order };
        void this.owner_dependencies.save_app_settings(this.app_settings);
        this.broadcast_library_state();
        return null;
      case "connect_spotify":
        return this.connect_spotify(request.spotify_client_id);
      case "disconnect_spotify":
        return this.disconnect_spotify();
      case "try_demo":
        return this.try_demo();
      case "change_start_at_login":
        this.app_settings = { ...this.app_settings, start_at_login: request.start_at_login };
        void this.owner_dependencies.save_app_settings(this.app_settings);
        void this.owner_dependencies.apply_start_at_login_setting(request.start_at_login);
        this.broadcast_account_state();
        return null;
      case "shelf_window_visibility_changed":
        if (request.shelf_window_visible) {
          this.visible_shelf_windows.add(request.window_label);
        } else {
          this.visible_shelf_windows.delete(request.window_label);
        }
        this.update_now_playing_poll_interval();
        return null;
      case "poll_now_playing":
        return this.poll_now_playing();
    }
  }

  private state_snapshot(): ShelfAppStateSnapshot {
    return {
      library: this.library_state(),
      sync: this.sync_state(),
      now_playing: this.now_playing_state(),
      account: this.account_state(),
    };
  }

  private library_state(): ShelfLibraryState {
    return {
      sorted_saved_albums: sort_saved_albums(
        this.saved_albums_library?.saved_albums ?? [],
        this.app_settings.saved_album_sort_order,
      ),
      saved_album_sort_order: this.app_settings.saved_album_sort_order,
      demo_mode_enabled: this.app_settings.demo_mode_enabled,
      album_view_available: this.connected_spotify_account !== null || this.app_settings.demo_mode_enabled,
      library_status_text: this.library_status_text(),
    };
  }

  private library_status_text(): string {
    if (this.app_settings.demo_mode_enabled) {
      return DEMO_LIBRARY_STATUS_TEXT;
    }
    return this.saved_albums_library
      ? `Synced ${new Date(this.saved_albums_library.synced_at).toLocaleString()}`
      : "";
  }

  private sync_state(): ShelfSyncState {
    return {
      sync_status_text: this.sync_status_text,
      sync_progress_text: this.library_sync_in_progress ? this.library_sync_progress_text : null,
    };
  }

  private now_playing_state(): ShelfNowPlayingState {
    const now_playing_track = this.connected_spotify_account?.now_playing_poller.last_now_playing_track ?? null;
    const track_liked_songs_state = this.track_liked_songs_state;
    return {
      now_playing_track,
      now_playing_track_in_liked_songs:
        now_playing_track && track_liked_songs_state?.spotify_track_uri === now_playing_track.spotify_track_uri
          ? track_liked_songs_state.in_liked_songs
          : null,
      resumable_paused_track: this.connected_spotify_account?.resumable_paused_track ?? null,
      now_playing_guest_album: this.now_playing_guest_album,
    };
  }

  private account_state(): ShelfAccountState {
    return {
      spotify_client_id: this.app_settings.spotify_client_id,
      spotify_account_connected: this.connected_spotify_account !== null,
      connected_spotify_display_name: this.connected_spotify_account?.spotify_display_name ?? null,
      demo_mode_enabled: this.app_settings.demo_mode_enabled,
      start_at_login: this.app_settings.start_at_login,
      connection_status_message: this.connection_status_message,
      // The block comes from the rate-limit gate, so it is current at each call.
      spotify_rate_limit_block: this.owner_dependencies.spotify_web_api_rate_limit_gate.get_rate_limit_block(),
    };
  }

  /**
   * Broadcasts the account state when the end or the reason of the rate-limit block differs from the last broadcast one.
   * Call it after each request to Spotify and when a window shows, so a block that starts or ends shows at once.
   */
  private broadcast_account_state_if_spotify_rate_limit_block_changed(): void {
    const spotify_rate_limit_block = this.owner_dependencies.spotify_web_api_rate_limit_gate.get_rate_limit_block();
    const broadcast_spotify_rate_limit_block = this.broadcast_spotify_rate_limit_block;
    if (
      spotify_rate_limit_block?.rate_limited_until_ms !== broadcast_spotify_rate_limit_block?.rate_limited_until_ms ||
      spotify_rate_limit_block?.quota_exceeded !== broadcast_spotify_rate_limit_block?.quota_exceeded
    ) {
      this.broadcast_account_state();
    }
  }

  /**
   * Starts one timeout for the end of the broadcast block, so the shelves stop showing it at that time
   * without a request or a poll. A block with a new end replaces the timeout. No block stops it.
   */
  private start_spotify_rate_limit_block_end_timeout(spotify_rate_limit_block: SpotifyRateLimitBlock | null): void {
    if (this.spotify_rate_limit_block_end_timeout?.rate_limited_until_ms === spotify_rate_limit_block?.rate_limited_until_ms) {
      return;
    }
    if (this.spotify_rate_limit_block_end_timeout) {
      this.owner_dependencies.clear_timeout(this.spotify_rate_limit_block_end_timeout.timeout_handle);
      this.spotify_rate_limit_block_end_timeout = null;
    }
    if (!spotify_rate_limit_block) {
      return;
    }
    const { rate_limited_until_ms } = spotify_rate_limit_block;
    const timeout_handle = this.owner_dependencies.set_timeout(() => {
      this.spotify_rate_limit_block_end_timeout = null;
      this.broadcast_account_state_if_spotify_rate_limit_block_changed();
      // A timer that runs a little early finds the block still there. Then a new timeout waits for the rest.
      this.start_spotify_rate_limit_block_end_timeout(this.broadcast_spotify_rate_limit_block);
    }, Math.max(rate_limited_until_ms - this.owner_dependencies.now_ms(), 0));
    this.spotify_rate_limit_block_end_timeout = { rate_limited_until_ms, timeout_handle };
  }

  private broadcast_every_state(): void {
    // `app_settings` is unset only when loading the settings failed; then there is no state to send.
    if (!this.app_settings) {
      return;
    }
    this.broadcast_sync_state();
    this.broadcast_now_playing_state();
    this.broadcast_account_state();
    this.broadcast_library_state();
  }

  private broadcast_library_state(): void {
    this.broadcast_state_event(SHELF_LIBRARY_CHANGED_EVENT, this.library_state());
  }

  private broadcast_sync_state(): void {
    this.broadcast_state_event(SHELF_SYNC_STATE_CHANGED_EVENT, this.sync_state());
  }

  private broadcast_now_playing_state(): void {
    this.broadcast_state_event(SHELF_NOW_PLAYING_CHANGED_EVENT, this.now_playing_state());
  }

  private broadcast_account_state(): void {
    const account_state = this.account_state();
    this.broadcast_spotify_rate_limit_block = account_state.spotify_rate_limit_block;
    this.start_spotify_rate_limit_block_end_timeout(account_state.spotify_rate_limit_block);
    this.broadcast_state_event(SHELF_ACCOUNT_STATE_CHANGED_EVENT, account_state);
  }

  private broadcast_state_event(event_name: string, payload: unknown): void {
    this.owner_dependencies
      .broadcast(event_name, payload)
      .catch((broadcast_error) => console.warn(`Shelf could not broadcast ${event_name}`, broadcast_error));
  }

  private send_window_message(window_label: ShelfWindowLabel, message_text: string): void {
    const window_message: ShelfWindowMessage = { message_text };
    this.owner_dependencies
      .emit_to_window(window_label, SHELF_WINDOW_MESSAGE_EVENT, window_message)
      .catch((emit_error) => console.warn(`Shelf could not send a message to ${window_label}`, emit_error));
  }

  /** The album in the library, or else the guest album. */
  private find_saved_album(spotify_album_id: string): SavedAlbum {
    const saved_album =
      this.find_library_album(spotify_album_id) ??
      (this.now_playing_guest_album?.spotify_album_id === spotify_album_id ? this.now_playing_guest_album : null);
    if (!saved_album) {
      throw new Error(`The album ${spotify_album_id} is not in the library and is not the guest album.`);
    }
    return saved_album;
  }

  private find_library_album(spotify_album_id: string): SavedAlbum | null {
    return (
      this.saved_albums_library?.saved_albums.find((library_album) => library_album.spotify_album_id === spotify_album_id) ??
      null
    );
  }

  /**
   * Sets the guest album from the current track and the library. The guest object stays while its album stays,
   * so that it keeps the state that later steps add to it. Returns whether the guest's album changed.
   * Without a current track, the guest stays while it is the album of the resumable paused track,
   * so that ▶ on its strip can resume that track.
   */
  private update_now_playing_guest_album(): boolean {
    const connected_spotify_account = this.connected_spotify_account;
    const now_playing_track = connected_spotify_account?.now_playing_poller.last_now_playing_track ?? null;
    const previous_guest_album_id = this.now_playing_guest_album?.spotify_album_id ?? null;
    const guest_album_id_to_keep = now_playing_track
      ? now_playing_track.spotify_album_id
      : connected_spotify_account?.resumable_paused_track?.spotify_album_id === previous_guest_album_id
        ? previous_guest_album_id
        : null;
    if (
      guest_album_id_to_keep === null ||
      this.app_settings.demo_mode_enabled ||
      this.find_library_album(guest_album_id_to_keep)
    ) {
      this.now_playing_guest_album = null;
    } else if (now_playing_track && previous_guest_album_id !== now_playing_track.spotify_album_id) {
      this.now_playing_guest_album = convert_spotify_player_album_to_guest_album(now_playing_track.spotify_player_album);
      this.cache_guest_album_cover_and_check_spotify_library(this.now_playing_guest_album);
    }
    return (this.now_playing_guest_album?.spotify_album_id ?? null) !== previous_guest_album_id;
  }

  /**
   * Starts two steps for a new guest, which run in parallel. The cover cache gives the guest its cover and spine colour.
   * The check asks Spotify whether the user saved the album after the last sync.
   * If so, `add_saved_guest_album_to_library` puts it in the library.
   * The caller broadcasts the new guest first, because each step broadcasts its answer only later.
   */
  private cache_guest_album_cover_and_check_spotify_library(guest_album: GuestAlbum): void {
    const cover_caching_ended = this.owner_dependencies.cache_guest_album_cover(guest_album).then(
      (guest_album_cover_changes) => this.update_current_guest_album(guest_album.spotify_album_id, guest_album_cover_changes),
      (cover_error) => {
        console.warn(`Shelf could not cache the cover of the guest album ${guest_album.spotify_album_id}`, cover_error);
        // The cover attempt is over. Without a cover URL, the shelves read no file and end a cover fade.
        this.update_current_guest_album(guest_album.spotify_album_id, { guest_cover_cached: true, cover_image_url: null });
      },
    );
    this.guest_album_cover_caching = {
      spotify_album_id: guest_album.spotify_album_id,
      cover_caching_ended: cover_caching_ended.then(() => {}),
    };
    const connected_spotify_account = this.connected_spotify_account;
    if (!connected_spotify_account || !is_spotify_current_user_read(connected_spotify_account)) {
      return;
    }
    check_spotify_library_contains_uris(connected_spotify_account.spotify_web_api_client, [guest_album.spotify_album_uri]).then(
      ([saved_in_spotify_library_since_sync]) => {
        const guest_album_is_current = this.update_current_guest_album(guest_album.spotify_album_id, {
          saved_in_spotify_library_since_sync,
        });
        if (guest_album_is_current && saved_in_spotify_library_since_sync) {
          void this.add_saved_guest_album_to_library(guest_album.spotify_album_id);
        }
      },
      (check_error) =>
        console.warn(`Shelf could not check whether the library holds the guest album ${guest_album.spotify_album_id}`, check_error),
    );
  }

  /**
   * Replaces the guest with a new object that holds `guest_album_changes`, and broadcasts it.
   * It does nothing when the guest of `spotify_album_id` is no longer current. Returns whether that guest is current.
   */
  private update_current_guest_album(
    spotify_album_id: string,
    guest_album_changes: Partial<
      Pick<GuestAlbum, "guest_cover_cached" | "cover_dominant_colour" | "cover_image_url" | "saved_in_spotify_library_since_sync">
    >,
  ): boolean {
    const current_guest_album = this.now_playing_guest_album;
    if (current_guest_album?.spotify_album_id !== spotify_album_id) {
      return false;
    }
    this.now_playing_guest_album = { ...current_guest_album, ...guest_album_changes };
    this.broadcast_now_playing_state();
    return true;
  }

  /**
   * Sets the guest album after a change of the library, the account or demo mode, and broadcasts a changed guest.
   * A sync calls it before `broadcast_library_state`. When a sync adds the playing album, the guest then leaves before the album
   * joins the library. `add_saved_guest_album_to_library` calls it after, for the reason that its comment gives. When a sync removes it, `insert_guest_album_into_sorted_albums` leaves the guest out
   * until the library without the album arrives.
   */
  private update_now_playing_guest_album_and_broadcast_change(): void {
    if (this.update_now_playing_guest_album()) {
      this.broadcast_now_playing_state();
    }
  }

  /** The account with its display name unknown. `read_spotify_display_name_until_read` sets the name. */
  private create_connected_spotify_account(access_token_session: ShelfSpotifyAccessTokenSession): ConnectedSpotifyAccount {
    const spotify_web_api_client = this.owner_dependencies.create_spotify_web_api_client(access_token_session);
    return {
      access_token_session,
      spotify_web_api_client,
      spotify_display_name: null,
      now_playing_poller: new SpotifyNowPlayingPoller(
        spotify_web_api_client,
        () => this.handle_now_playing_track_change(),
        () => this.owner_dependencies.now_ms(),
      ),
      resumable_paused_track: null,
    };
  }

  /**
   * Reads the display name with `GET /me`, then calls `on_display_name_read` and broadcasts the account state.
   * After a rate limit, a 5xx or a network error, the account stays connected, and the owner tries again
   * when the rate-limit block ends, or 30 s later. It stops when the account is no longer current.
   * After any other failure, it disconnects the account, shows the error, and throws it.
   */
  private async read_spotify_display_name_until_read(
    connected_spotify_account: ConnectedSpotifyAccount,
    on_display_name_read: () => void,
  ): Promise<void> {
    if (this.connected_spotify_account !== connected_spotify_account) {
      return;
    }
    let spotify_current_user: { id: string; display_name: string | null };
    try {
      spotify_current_user = await connected_spotify_account.spotify_web_api_client.get_json("/me");
    } catch (current_user_error) {
      if (this.connected_spotify_account !== connected_spotify_account) {
        return;
      }
      console.warn("Shelf could not read the Spotify account with GET /me", current_user_error);
      if (!is_spotify_current_user_failure_temporary(current_user_error)) {
        await this.disconnect_spotify_account_after_lasting_failure(connected_spotify_account, current_user_error);
        throw current_user_error;
      }
      const retry_delay_ms =
        current_user_error instanceof SpotifyRateLimitedError
          ? Math.max(current_user_error.rate_limited_until_ms - this.owner_dependencies.now_ms(), 0)
          : SPOTIFY_CURRENT_USER_RETRY_DELAY_MS;
      this.owner_dependencies.set_timeout(
        () =>
          // A lasting failure of the retry already shows its error, so the throw needs no handling here.
          void this.read_spotify_display_name_until_read(connected_spotify_account, on_display_name_read).catch(() => {}),
        retry_delay_ms,
      );
      this.broadcast_account_state_if_spotify_rate_limit_block_changed();
      return;
    }
    if (this.connected_spotify_account !== connected_spotify_account) {
      return;
    }
    connected_spotify_account.spotify_display_name = spotify_current_user.display_name ?? spotify_current_user.id;
    this.update_now_playing_poll_interval();
    on_display_name_read();
    this.broadcast_account_state();
  }

  /**
   * Shows the connection view with the error. Only a rejected refresh token deletes the Keychain item.
   * After another error, the next start tries the stored refresh token again.
   */
  private async disconnect_spotify_account_after_lasting_failure(
    connected_spotify_account: ConnectedSpotifyAccount,
    failure_error: unknown,
  ): Promise<void> {
    connected_spotify_account.access_token_session.stop_token_refresh();
    if (failure_error instanceof SpotifyRefreshTokenRejectedError) {
      await this.owner_dependencies.delete_spotify_refresh_token();
      // A disconnect or a new sign-in during the Keychain delete already changed the account.
      if (this.connected_spotify_account !== connected_spotify_account) {
        return;
      }
    }
    this.connected_spotify_account = null;
    this.connection_status_message = describe_error(failure_error);
    this.update_now_playing_poll_interval();
    this.update_now_playing_guest_album_and_broadcast_change();
    this.broadcast_account_state();
    this.broadcast_library_state();
  }

  /** The PKCE authorization runs here, so the one token session stays in this window. */
  private async connect_spotify(spotify_client_id: string): Promise<void> {
    const token_response = await this.owner_dependencies.authorize_spotify_with_pkce(spotify_client_id);
    this.app_settings = { ...this.app_settings, spotify_client_id };
    await this.owner_dependencies.save_app_settings(this.app_settings);
    // The old session deletes the Keychain item, so it disconnects before the new session saves its refresh token.
    await this.connected_spotify_account?.access_token_session.disconnect();
    const access_token_session = await this.owner_dependencies.start_access_token_session_from_authorization(
      spotify_client_id,
      token_response,
    );
    const connected_spotify_account = this.create_connected_spotify_account(access_token_session);
    this.connected_spotify_account = connected_spotify_account;
    this.connection_status_message = null;
    if (this.app_settings.demo_mode_enabled) {
      this.app_settings = { ...this.app_settings, demo_mode_enabled: false };
      await this.owner_dependencies.save_app_settings(this.app_settings);
    }
    this.saved_albums_library = await this.owner_dependencies.load_saved_albums_library();
    this.update_now_playing_poll_interval();
    this.update_now_playing_guest_album_and_broadcast_change();
    this.broadcast_account_state();
    this.broadcast_library_state();
    // The new login can be a different Spotify account, so the stored library is synced again after `GET /me`.
    await this.read_spotify_display_name_until_read(connected_spotify_account, () => void this.sync_library());
  }

  private async disconnect_spotify(): Promise<void> {
    await this.connected_spotify_account?.access_token_session.disconnect();
    this.connected_spotify_account = null;
    this.connection_status_message = null;
    this.update_now_playing_poll_interval();
    this.update_now_playing_guest_album_and_broadcast_change();
    this.broadcast_account_state();
    this.broadcast_library_state();
  }

  private async try_demo(): Promise<void> {
    this.app_settings = { ...this.app_settings, demo_mode_enabled: true };
    await this.owner_dependencies.save_app_settings(this.app_settings);
    this.load_demo_library();
    this.connection_status_message = null;
    this.update_now_playing_guest_album_and_broadcast_change();
    this.broadcast_account_state();
    this.broadcast_library_state();
  }

  /** Loads the generated library. It lives in memory only; nothing is written to albums.json. */
  private load_demo_library(): void {
    this.saved_albums_library = {
      synced_at: new Date(this.owner_dependencies.now_ms()).toISOString(),
      saved_albums: generate_demo_saved_albums(),
    };
  }

  /** Reads the album's tracks from `start_offset` on, once per album until Shelf quits. A failed read is tried again next time. */
  private read_remaining_album_tracks(spotify_album_id: string, start_offset: number): Promise<AlbumTrack[]> {
    if (!this.connected_spotify_account) {
      return Promise.reject(new Error("No Spotify account is connected."));
    }
    const cached_remaining_album_tracks = this.remaining_album_tracks_by_spotify_album_id.get(spotify_album_id);
    if (cached_remaining_album_tracks) {
      return cached_remaining_album_tracks;
    }
    const remaining_album_tracks = fetch_spotify_album_tracks(
      this.connected_spotify_account.spotify_web_api_client,
      spotify_album_id,
      start_offset,
    );
    this.remaining_album_tracks_by_spotify_album_id.set(spotify_album_id, remaining_album_tracks);
    remaining_album_tracks.catch(() => this.remaining_album_tracks_by_spotify_album_id.delete(spotify_album_id));
    return remaining_album_tracks;
  }

  /** Plays the album from `start_album_track`, or from its first track when that is null. */
  private play_album_on_spotify(
    window_label: ShelfWindowLabel,
    saved_album: SavedAlbum,
    start_album_track: AlbumTrack | null,
  ): Promise<void> {
    return this.send_spotify_playback_command(window_label, "play_album", (connected_spotify_account) =>
      this.owner_dependencies.play_spotify_album(
        saved_album.spotify_album_uri,
        connected_spotify_account.spotify_web_api_client,
        start_album_track?.spotify_track_uri ?? null,
        0,
      ),
    );
  }

  /**
   * Sends a play, pause, resume or skip to Spotify, and polls 1 s later.
   * A playback error and the demo notice go to the window that asked.
   * When Spotify refuses a pause, a resume or a skip, the window's state was old, so the owner polls at once and sends no message.
   * Each of these polls broadcasts the now-playing state.
   */
  private async send_spotify_playback_command(
    window_label: ShelfWindowLabel,
    spotify_playback_command_kind: SpotifyPlaybackCommandKind,
    spotify_playback_command: (connected_spotify_account: ConnectedSpotifyAccount) => Promise<void>,
  ): Promise<void> {
    if (this.app_settings.demo_mode_enabled) {
      this.send_window_message(window_label, DEMO_PLAYBACK_NOTICE_TEXT);
      return;
    }
    const connected_spotify_account = this.connected_spotify_account;
    if (!connected_spotify_account) {
      return;
    }
    const { now_playing_poller } = connected_spotify_account;
    try {
      await spotify_playback_command(connected_spotify_account);
    } catch (command_error) {
      console.warn(`Shelf could not send ${spotify_playback_command_kind} to Spotify`, command_error);
      const [failed_command_kind, playback_error] =
        command_error instanceof ResumeFallbackPlayAlbumError
          ? (["play_album", command_error.play_album_error] as const)
          : ([spotify_playback_command_kind, command_error] as const);
      if (failed_command_kind !== "play_album" && is_spotify_playback_command_refused(playback_error)) {
        void this.poll_now_playing_track_and_broadcast_it(now_playing_poller);
        return;
      }
      this.send_window_message(
        window_label,
        describe_spotify_playback_error(playback_error, FAILED_ACTION_TEXT_BY_SPOTIFY_PLAYBACK_COMMAND_KIND[failed_command_kind]),
      );
      return;
    }
    this.owner_dependencies.set_timeout(
      () => void this.poll_now_playing_track_and_broadcast_it(now_playing_poller),
      NOW_PLAYING_POLL_AFTER_CHANGE_DELAY_MS,
    );
  }

  /**
   * Polls after a playback command, and broadcasts the now-playing state also when the poller reports no change.
   * A window that shows a provisional play-pause state then gets Spotify's state, whatever the poll finds.
   */
  private async poll_now_playing_track_and_broadcast_it(now_playing_poller: SpotifyNowPlayingPoller): Promise<void> {
    const reported_track_before_poll = now_playing_poller.last_now_playing_track;
    await this.poll_now_playing_track(now_playing_poller);
    // A reported change already broadcast the state, so a second broadcast follows only when the poller reported none.
    if (now_playing_poller.last_now_playing_track === reported_track_before_poll) {
      this.broadcast_now_playing_state();
    }
  }

  /**
   * Resumes playback. When Spotify has no active device, for example after Spotify quit, it plays the current track,
   * or else the resumable paused track, from the position it had. `play_spotify_album` then starts Spotify on this Mac.
   * An error of that play is a play error.
   */
  private async resume_or_play_current_track_again(connected_spotify_account: ConnectedSpotifyAccount): Promise<void> {
    const { spotify_web_api_client } = connected_spotify_account;
    try {
      await resume_spotify_playback(spotify_web_api_client);
    } catch (resume_error) {
      const resume_fallback_track = this.find_resume_fallback_track(connected_spotify_account);
      const no_active_device = resume_error instanceof SpotifyWebApiError && resume_error.http_status === 404;
      if (!no_active_device || !resume_fallback_track) {
        throw resume_error;
      }
      try {
        await this.owner_dependencies.play_spotify_album(
          resume_fallback_track.spotify_album_uri,
          spotify_web_api_client,
          resume_fallback_track.spotify_track_uri,
          resume_fallback_track.track_progress_ms,
        );
      } catch (play_album_error) {
        throw new ResumeFallbackPlayAlbumError(play_album_error);
      }
    }
  }

  /** The current track at its progress now, or the resumable paused track when Spotify reports no current track. */
  /**
   * Restarts the current track when it has played for more than `PREVIOUS_TRACK_RESTARTS_TRACK_AFTER_MS`,
   * as the Spotify app does. Otherwise it skips to the previous track.
   */
  private async restart_track_or_skip_to_previous_track(connected_spotify_account: ConnectedSpotifyAccount): Promise<void> {
    const now_playing_track = connected_spotify_account.now_playing_poller.last_now_playing_track;
    const track_progress_ms = now_playing_track
      ? compute_now_playing_track_progress_ms(now_playing_track, this.owner_dependencies.now_ms())
      : 0;
    if (track_progress_ms > PREVIOUS_TRACK_RESTARTS_TRACK_AFTER_MS) {
      await seek_spotify_playback_to_track_start(connected_spotify_account.spotify_web_api_client);
    } else {
      await skip_spotify_playback_to_previous_track(connected_spotify_account.spotify_web_api_client);
    }
  }

  private find_resume_fallback_track(
    connected_spotify_account: ConnectedSpotifyAccount,
  ): ShelfResumablePausedTrack | null {
    const now_playing_track = connected_spotify_account.now_playing_poller.last_now_playing_track;
    if (!now_playing_track) {
      return connected_spotify_account.resumable_paused_track;
    }
    return build_resumable_paused_track(
      now_playing_track,
      compute_now_playing_track_progress_ms(now_playing_track, this.owner_dependencies.now_ms()),
    );
  }

  /** Syncs the library. A request during a sync runs one more sync when the current one ends, so that it sees later changes. */
  private async sync_library(): Promise<void> {
    if (!this.connected_spotify_account) {
      return;
    }
    if (this.library_sync_in_progress) {
      this.library_sync_requested_during_sync = true;
      return;
    }
    this.library_sync_in_progress = true;
    this.show_library_sync_progress("Syncing…");
    let sync_status_text: string;
    try {
      this.saved_albums_library = await this.owner_dependencies.sync_saved_albums_library(
        this.connected_spotify_account.spotify_web_api_client,
        this.saved_albums_library,
        (sync_progress) =>
          this.show_library_sync_progress(
            sync_progress.sync_stage === "fetching_albums"
              ? `Fetching albums ${sync_progress.completed_count} of ${sync_progress.total_count}`
              : `Caching covers ${sync_progress.completed_count} of ${sync_progress.total_count}`,
          ),
        // The sync keeps the cover files of the guest when it deletes files, so that the shelves can still read them.
        () => (this.now_playing_guest_album?.cover_image_url ? [this.now_playing_guest_album.cover_image_url] : []),
      );
      sync_status_text = `Synced ${new Date(this.saved_albums_library.synced_at).toLocaleString()}`;
    } catch (sync_error) {
      sync_status_text = `Sync failed: ${describe_error(sync_error)}`;
    }
    this.library_sync_in_progress = false;
    this.sync_status_text = sync_status_text;
    this.broadcast_account_state_if_spotify_rate_limit_block_changed();
    // After a failed sync the shelves show the library from before it.
    this.update_now_playing_guest_album_and_broadcast_change();
    this.broadcast_library_state();
    this.broadcast_sync_state();
    if (this.library_sync_requested_during_sync) {
      this.library_sync_requested_during_sync = false;
      void this.sync_library();
    }
  }

  /**
   * Puts the guest's album, which the user saved after the last sync, into the stored library with one request:
   * the first page of GET /me/albums. Spotify lists the most recently added albums first, so that page holds the album
   * unless the user saved more albums since. Without the album on that page, or during a sync, a full sync runs.
   * After a failed request, the guest stays as saved, and the next sync adds the album.
   * The library keeps the time of its last sync, because it got no full sync.
   * A second call for the same album while the first runs gets the running add, so it sends no second request.
   */
  private add_saved_guest_album_to_library(spotify_album_id: string): Promise<void> {
    const running_saved_guest_album_addition = this.saved_guest_album_additions_by_spotify_album_id.get(spotify_album_id);
    if (running_saved_guest_album_addition) {
      return running_saved_guest_album_addition;
    }
    const saved_guest_album_addition = this.add_saved_guest_album_to_library_once(spotify_album_id).finally(() =>
      this.saved_guest_album_additions_by_spotify_album_id.delete(spotify_album_id),
    );
    this.saved_guest_album_additions_by_spotify_album_id.set(spotify_album_id, saved_guest_album_addition);
    return saved_guest_album_addition;
  }

  /** One add of a saved guest album, as `add_saved_guest_album_to_library` describes. */
  private async add_saved_guest_album_to_library_once(spotify_album_id: string): Promise<void> {
    const connected_spotify_account = this.connected_spotify_account;
    if (!connected_spotify_account) {
      return;
    }
    // A running sync can have read the first page before the save, so one more sync runs after it.
    if (this.library_sync_in_progress || !this.saved_albums_library) {
      void this.sync_library();
      return;
    }
    let first_page_saved_albums: SavedAlbum[];
    try {
      first_page_saved_albums = await fetch_first_saved_albums_page(connected_spotify_account.spotify_web_api_client);
    } catch (first_page_error) {
      console.warn(`Shelf could not read the first page of the library to add the album ${spotify_album_id}`, first_page_error);
      this.broadcast_account_state_if_spotify_rate_limit_block_changed();
      return;
    }
    const fetched_album = first_page_saved_albums.find((saved_album) => saved_album.spotify_album_id === spotify_album_id);
    if (!fetched_album) {
      void this.sync_library();
      return;
    }
    if (this.guest_album_cover_caching?.spotify_album_id === spotify_album_id) {
      await this.guest_album_cover_caching.cover_caching_ended;
    }
    const saved_album = await this.cache_cover_of_saved_guest_album(fetched_album);
    if (
      this.connected_spotify_account !== connected_spotify_account ||
      !this.saved_albums_library ||
      this.find_library_album(spotify_album_id)
    ) {
      return;
    }
    this.saved_albums_library = insert_saved_album_into_saved_albums_library(this.saved_albums_library, saved_album);
    // The library goes first, while the shelves still show the guest. The album keeps its id, so each shelf keeps it
    // open and moves it to its sorted place. A guest that left first would give its place to another album.
    this.broadcast_library_state();
    this.update_now_playing_guest_album_and_broadcast_change();
    await this.owner_dependencies
      .save_saved_albums_library(this.saved_albums_library)
      .catch((library_save_error) => console.warn("Shelf could not write albums.json", library_save_error));
  }

  /**
   * Gives the album from the first page the colour of the guest when their cover URLs are equal, then caches its cover.
   * The guest's files have the same names, so the cover cache finds them and decodes nothing.
   * When the cover cache fails, the album keeps no colour, as in a sync.
   */
  private async cache_cover_of_saved_guest_album(fetched_album: SavedAlbum): Promise<SavedAlbum> {
    const guest_album = this.now_playing_guest_album;
    const fetched_album_with_guest_colour: SavedAlbum = {
      ...fetched_album,
      cover_dominant_colour:
        guest_album?.spotify_album_id === fetched_album.spotify_album_id &&
        guest_album.cover_image_url === fetched_album.cover_image_url
          ? guest_album.cover_dominant_colour
          : null,
    };
    try {
      return await this.owner_dependencies.cache_saved_album_cover(fetched_album_with_guest_colour);
    } catch (cover_error) {
      console.warn(`Shelf could not cache the cover of ${fetched_album.spotify_album_id}`, cover_error);
      return fetched_album_with_guest_colour;
    }
  }

  /** Keeps the text for a shelf window that asks for the state during the sync, and broadcasts it. */
  private show_library_sync_progress(sync_progress_text: string): void {
    this.library_sync_progress_text = sync_progress_text;
    this.broadcast_sync_state();
  }

  /**
   * The poller runs while one or more shelf windows is visible and a Spotify account is connected,
   * after the first `GET /me` of that account succeeded.
   */
  private update_now_playing_poll_interval(): void {
    const now_playing_poll_should_run =
      this.visible_shelf_windows.size > 0 &&
      this.connected_spotify_account !== null &&
      is_spotify_current_user_read(this.connected_spotify_account);
    if (now_playing_poll_should_run && this.now_playing_poll_interval_handle === null) {
      this.now_playing_poll_interval_handle = this.owner_dependencies.set_interval(
        () => void this.poll_now_playing_and_check_liked_songs(),
        NOW_PLAYING_POLL_INTERVAL_MS,
      );
    } else if (!now_playing_poll_should_run && this.now_playing_poll_interval_handle !== null) {
      this.owner_dependencies.clear_interval(this.now_playing_poll_interval_handle);
      this.now_playing_poll_interval_handle = null;
    }
  }

  /**
   * The interval poll. It also checks Liked Songs every 30 s while a track plays,
   * so that a like made in another app reaches the shelves.
   */
  private async poll_now_playing_and_check_liked_songs(): Promise<void> {
    const now_playing_poller = this.connected_spotify_account?.now_playing_poller;
    if (!now_playing_poller) {
      return;
    }
    await this.poll_now_playing_track(now_playing_poller);
    this.check_now_playing_track_in_liked_songs_when_due();
  }

  /**
   * Broadcasts the new track and the guest album at once, with the Liked Songs state unknown if it is a new track.
   * It then checks that state if the track is new and plays.
   */
  private handle_now_playing_track_change(): void {
    this.update_resumable_paused_track();
    this.update_now_playing_guest_album();
    this.broadcast_now_playing_state();
    this.check_now_playing_track_in_liked_songs_when_due();
  }

  /**
   * Checks Liked Songs for a playing track that Shelf did not check yet, or that it checked 30 s ago or more.
   * A paused track, no track, or a rate-limit block gets no check, and the heart keeps its last state.
   * So a pause, a resume or a seek of the same track within 30 s does not check again.
   */
  private check_now_playing_track_in_liked_songs_when_due(): void {
    const connected_spotify_account = this.connected_spotify_account;
    const now_playing_track = connected_spotify_account?.now_playing_poller.last_now_playing_track;
    if (
      !connected_spotify_account ||
      !is_spotify_current_user_read(connected_spotify_account) ||
      !now_playing_track?.is_playing ||
      this.owner_dependencies.spotify_web_api_rate_limit_gate.get_rate_limited_until_ms() !== null
    ) {
      return;
    }
    const now_ms = this.owner_dependencies.now_ms();
    const last_liked_songs_check = this.last_liked_songs_check;
    if (
      last_liked_songs_check?.spotify_track_uri === now_playing_track.spotify_track_uri &&
      now_ms - last_liked_songs_check.checked_at_ms < LIKED_SONGS_RECHECK_INTERVAL_MS
    ) {
      return;
    }
    this.last_liked_songs_check = { spotify_track_uri: now_playing_track.spotify_track_uri, checked_at_ms: now_ms };
    void this.check_now_playing_track_in_liked_songs();
  }

  /** Keeps a paused current track as the resumable paused track, clears it when a track plays, and keeps it without a track. */
  private update_resumable_paused_track(): void {
    const connected_spotify_account = this.connected_spotify_account;
    const now_playing_track = connected_spotify_account?.now_playing_poller.last_now_playing_track;
    if (!connected_spotify_account || !now_playing_track) {
      return;
    }
    connected_spotify_account.resumable_paused_track = now_playing_track.is_playing
      ? null
      : build_resumable_paused_track(now_playing_track, now_playing_track.track_progress_ms);
  }

  /** Asks Spotify whether the current track is in Liked Songs, and broadcasts a changed answer while that track is current. */
  private async check_now_playing_track_in_liked_songs(): Promise<void> {
    const connected_spotify_account = this.connected_spotify_account;
    const now_playing_track = connected_spotify_account?.now_playing_poller.last_now_playing_track;
    if (!connected_spotify_account || !now_playing_track) {
      return;
    }
    const spotify_track_uri = now_playing_track.spotify_track_uri;
    const completed_liked_songs_change_count_at_check_start = this.completed_liked_songs_change_count;
    let in_liked_songs: boolean;
    try {
      [in_liked_songs] = await check_spotify_library_contains_uris(connected_spotify_account.spotify_web_api_client, [
        spotify_track_uri,
      ]);
    } catch (check_error) {
      console.warn("Shelf could not check whether the track is in Liked Songs", check_error);
      return;
    }
    // A like or an unlike that completed during the check is newer than the answer.
    if (this.completed_liked_songs_change_count !== completed_liked_songs_change_count_at_check_start) {
      return;
    }
    this.apply_track_liked_songs_state({ spotify_track_uri, in_liked_songs });
  }

  /** Keeps the state and broadcasts it, if it is for the current track and differs from what the shelves have. */
  private apply_track_liked_songs_state(track_liked_songs_state: SpotifyTrackLikedSongsState): void {
    const current_spotify_track_uri =
      this.connected_spotify_account?.now_playing_poller.last_now_playing_track?.spotify_track_uri;
    if (track_liked_songs_state.spotify_track_uri !== current_spotify_track_uri) {
      return;
    }
    const previous_in_liked_songs = this.now_playing_state().now_playing_track_in_liked_songs;
    this.track_liked_songs_state = track_liked_songs_state;
    if (previous_in_liked_songs !== track_liked_songs_state.in_liked_songs) {
      this.broadcast_now_playing_state();
    }
  }

  /**
   * Saves the track in Liked Songs, or removes it. When Spotify refuses, the error carries a message
   * for the shelf, and the reply takes it to the window that asked.
   */
  private async change_track_in_liked_songs(spotify_track_uri: string, in_liked_songs: boolean): Promise<void> {
    if (!this.connected_spotify_account) {
      throw new Error("No Spotify account is connected.");
    }
    const { spotify_web_api_client, now_playing_poller } = this.connected_spotify_account;
    try {
      if (in_liked_songs) {
        await save_spotify_library_uris(spotify_web_api_client, [spotify_track_uri]);
      } else {
        await remove_spotify_library_uris(spotify_web_api_client, [spotify_track_uri]);
      }
    } catch (library_change_error) {
      throw new Error(describe_spotify_library_change_error(library_change_error));
    }
    this.completed_liked_songs_change_count += 1;
    if (spotify_track_uri === now_playing_poller.last_now_playing_track?.spotify_track_uri) {
      this.track_liked_songs_state = { spotify_track_uri, in_liked_songs };
      this.broadcast_now_playing_state();
    }
    this.owner_dependencies.set_timeout(
      () => void this.poll_now_playing_track(now_playing_poller),
      NOW_PLAYING_POLL_AFTER_CHANGE_DELAY_MS,
    );
  }

  /**
   * Adds the album to the user's Spotify library, after a tap on the "+" of a guest. Returns whether Spotify added it.
   * On success, the guest is marked as saved, so both shelves hide its "+",
   * and `add_saved_guest_album_to_library` puts the album in its place.
   * A failure goes to the window that asked. Demo mode has no guest, so no "+" sends this request there.
   */
  private async save_guest_album_in_spotify_library(
    window_label: ShelfWindowLabel,
    spotify_album_id: string,
  ): Promise<boolean> {
    const connected_spotify_account = this.connected_spotify_account;
    if (!connected_spotify_account) {
      return false;
    }
    try {
      await save_spotify_library_uris(connected_spotify_account.spotify_web_api_client, [`spotify:album:${spotify_album_id}`]);
    } catch (album_save_error) {
      console.warn(`Shelf could not add the album ${spotify_album_id} to the Spotify library`, album_save_error);
      this.broadcast_account_state_if_spotify_rate_limit_block_changed();
      this.send_window_message(window_label, describe_spotify_album_save_error(album_save_error));
      return false;
    }
    this.update_current_guest_album(spotify_album_id, { saved_in_spotify_library_since_sync: true });
    void this.add_saved_guest_album_to_library(spotify_album_id);
    return true;
  }

  /** A poll that the pointer on the tray icon started just before is used, not repeated. */
  private poll_now_playing(): Promise<SpotifyNowPlayingTrack | null> {
    const now_playing_poller = this.connected_spotify_account?.now_playing_poller;
    if (!now_playing_poller) {
      return Promise.resolve(null);
    }
    return this.recent_hover_now_playing_poll() ?? this.poll_now_playing_track(now_playing_poller);
  }

  /**
   * Polls the player, then broadcasts a changed wait message, because the poll can meet a 429 or outlast a block.
   * It sends no poll for an account that is no longer current, or before the first `GET /me` of the account succeeded.
   */
  private async poll_now_playing_track(now_playing_poller: SpotifyNowPlayingPoller): Promise<SpotifyNowPlayingTrack | null> {
    const connected_spotify_account = this.connected_spotify_account;
    if (
      connected_spotify_account?.now_playing_poller !== now_playing_poller ||
      !is_spotify_current_user_read(connected_spotify_account)
    ) {
      return now_playing_poller.last_now_playing_track;
    }
    const now_playing_track = await now_playing_poller.poll_now();
    this.broadcast_account_state_if_spotify_rate_limit_block_changed();
    return now_playing_track;
  }

  /** The hover poll, if it started recently enough to serve now, or null. */
  private recent_hover_now_playing_poll(): Promise<SpotifyNowPlayingTrack | null> | null {
    return this.hover_now_playing_poll &&
      this.owner_dependencies.now_ms() - this.hover_now_playing_poll.started_at_ms < HOVER_NOW_PLAYING_POLL_REUSE_MS
      ? this.hover_now_playing_poll.now_playing_track
      : null;
  }
}
