import { invoke } from "@tauri-apps/api/core";
import { emit, emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { openUrl } from "@tauri-apps/plugin-opener";
import { fetch as fetch_through_tauri_http_plugin } from "@tauri-apps/plugin-http";
import { hostname } from "@tauri-apps/plugin-os";
import { load_app_settings, save_app_settings } from "./app_settings_store";
import { SHELF_APP_STATE_REQUEST_EVENT, type ShelfAppStateRequest } from "./app_state/shelf_app_state_protocol";
import { ShelfAppStateOwner } from "./app_state/shelf_app_state_owner";
import { cache_one_album_cover } from "./library/album_cover_cache";
import { load_saved_albums_library, save_saved_albums_library } from "./library/saved_albums_library_store";
import { sync_saved_albums_library } from "./library/saved_albums_sync";
import {
  SpotifyAccessTokenSession,
  type SpotifyAccessTokenSessionDependencies,
} from "./spotify/spotify_access_token_session";
import { play_spotify_album } from "./spotify/spotify_album_playback";
import { authorize_spotify_with_pkce, type SpotifyTokenRequestDependencies } from "./spotify/spotify_pkce_auth";
import { SpotifyWebApiClient, SpotifyWebApiRateLimitGate } from "./spotify/spotify_web_api_client";
import { apply_start_at_login_setting } from "./start_at_login";

/** One gate for the whole app, so a new sign-in does not end Spotify's rate-limit block. */
const spotify_web_api_rate_limit_gate = new SpotifyWebApiRateLimitGate();

/** The token requests read Retry-After and share the gate, as the Web API requests do. */
const spotify_token_request_dependencies: SpotifyTokenRequestDependencies = {
  fetch_function: fetch_through_tauri_http_plugin,
  wait_milliseconds: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  spotify_web_api_rate_limit_gate,
};

const spotify_access_token_session_dependencies: SpotifyAccessTokenSessionDependencies = {
  token_request_dependencies: spotify_token_request_dependencies,
  load_spotify_refresh_token: () => invoke<string | null>("load_spotify_refresh_token"),
  save_spotify_refresh_token: (spotify_refresh_token) =>
    invoke("save_spotify_refresh_token", { spotifyRefreshToken: spotify_refresh_token }),
  delete_spotify_refresh_token: () => invoke("delete_spotify_refresh_token"),
  now_ms: () => Date.now(),
  set_timeout: (callback, delay_ms) => setTimeout(callback, delay_ms),
  clear_timeout: (timeout_handle) => clearTimeout(timeout_handle),
};

const shelf_app_state_owner = new ShelfAppStateOwner({
  load_app_settings,
  save_app_settings,
  start_access_token_session_from_keychain: (spotify_client_id) =>
    SpotifyAccessTokenSession.start_from_keychain(spotify_client_id, spotify_access_token_session_dependencies),
  authorize_spotify_with_pkce: (spotify_client_id) =>
    authorize_spotify_with_pkce(spotify_client_id, spotify_token_request_dependencies),
  start_access_token_session_from_authorization: (spotify_client_id, token_response) =>
    SpotifyAccessTokenSession.start_from_authorization(
      spotify_client_id,
      token_response,
      spotify_access_token_session_dependencies,
    ),
  create_spotify_web_api_client: (access_token_session) =>
    // The webview's fetch cannot read Retry-After, because Spotify does not expose it to cross-origin pages.
    new SpotifyWebApiClient(access_token_session, spotify_web_api_rate_limit_gate, {
      fetch_function: fetch_through_tauri_http_plugin,
    }),
  load_saved_albums_library,
  sync_saved_albums_library,
  cache_guest_album_cover: async (guest_album) => ({
    guest_cover_cached: true,
    cover_dominant_colour: (await cache_one_album_cover(guest_album)).cover_dominant_colour,
  }),
  cache_saved_album_cover: cache_one_album_cover,
  save_saved_albums_library,
  play_spotify_album: async (spotify_album_uri, spotify_web_api_client, start_spotify_track_uri, start_position_ms) =>
    play_spotify_album(
      spotify_album_uri,
      {
        spotify_web_api_client,
        hostname: (await hostname()) ?? "",
        // Hidden and in the background on macOS; elsewhere, or if that fails, through the spotify: URI.
        launch_spotify_app: (spotify_album_uri) =>
          invoke<void>("launch_spotify_app_in_background").catch(() => openUrl(spotify_album_uri)),
        wait_milliseconds: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
      },
      start_spotify_track_uri,
      start_position_ms,
    ),
  apply_start_at_login_setting,
  delete_spotify_refresh_token: spotify_access_token_session_dependencies.delete_spotify_refresh_token,
  broadcast: (event_name, payload) => emit(event_name, payload),
  emit_to_window: (window_label, event_name, payload) => emitTo(window_label, event_name, payload),
  now_ms: () => Date.now(),
  spotify_web_api_rate_limit_gate,
  set_interval: (callback, interval_ms) => setInterval(callback, interval_ms),
  clear_interval: (interval_handle) => clearInterval(interval_handle),
  set_timeout: (callback, delay_ms) => setTimeout(callback, delay_ms),
  clear_timeout: (timeout_handle) => clearTimeout(timeout_handle),
});

/**
 * Listens before `start()`, so that a request sent during the start waits for it and is not lost.
 * Requests come with `emitTo("shelf_app_state", ...)`, so this window listens on its own webview.
 */
async function start_shelf_app_state(): Promise<void> {
  await getCurrentWebviewWindow().listen<ShelfAppStateRequest>(SHELF_APP_STATE_REQUEST_EVENT, (request_event) => {
    void shelf_app_state_owner.handle_request(request_event.payload);
  });
  await listen("shelf_tray_icon_hovered", () => void shelf_app_state_owner.handle_tray_icon_hovered());
  start_fake_spotify_rate_limit_block();
  await shelf_app_state_owner.start();
}

/**
 * Dev builds only: `VITE_SHELF_FAKE_SPOTIFY_RATE_LIMIT_SECONDS=<n> pnpm tauri dev` blocks the shared gate for n seconds
 * at start, as a 429 with that Retry-After does. Requests stop, both shelves show the rate-limit panel, and it ends by itself.
 * `VITE_SHELF_FAKE_SPOTIFY_RATE_LIMIT_QUOTA_EXCEEDED=1` gives the block the reason QUOTA_EXCEEDED.
 */
function start_fake_spotify_rate_limit_block(): void {
  const fake_spotify_rate_limit_seconds = import.meta.env.DEV
    ? Number(import.meta.env.VITE_SHELF_FAKE_SPOTIFY_RATE_LIMIT_SECONDS ?? 0)
    : 0;
  if (!(fake_spotify_rate_limit_seconds > 0)) {
    return;
  }
  const fake_spotify_reason =
    import.meta.env.VITE_SHELF_FAKE_SPOTIFY_RATE_LIMIT_QUOTA_EXCEEDED === "1" ? "QUOTA_EXCEEDED" : null;
  spotify_web_api_rate_limit_gate.record_rate_limit_block(String(fake_spotify_rate_limit_seconds), fake_spotify_reason);
  console.info(
    `[shelf_fake_spotify_rate_limit] blocked for ${fake_spotify_rate_limit_seconds} s, reason ${fake_spotify_reason ?? "none"}`,
  );
}

void start_shelf_app_state();
