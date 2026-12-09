import {
  refresh_spotify_access_token,
  type SpotifyTokenRequestDependencies,
  type SpotifyTokenResponse,
} from "./spotify_pkce_auth";

/** Refresh this long before Spotify's stated expiry, so that no request carries an expired token. */
const ACCESS_TOKEN_REFRESH_MARGIN_MS = 60_000;

/** The side effects of a session. `shelf_app_state_main.ts` gives the Keychain commands and the real timers. Tests give fakes. */
export interface SpotifyAccessTokenSessionDependencies {
  token_request_dependencies: SpotifyTokenRequestDependencies;
  load_spotify_refresh_token: () => Promise<string | null>;
  save_spotify_refresh_token: (spotify_refresh_token: string) => Promise<void>;
  delete_spotify_refresh_token: () => Promise<void>;
  now_ms: () => number;
  set_timeout: (callback: () => void, delay_ms: number) => ReturnType<typeof setTimeout>;
  clear_timeout: (timeout_handle: ReturnType<typeof setTimeout>) => void;
}

/** The session stopped, so it sends no token request and drops a late token response. */
export class SpotifyAccessTokenSessionStoppedError extends Error {
  constructor() {
    super("The Spotify session has stopped.");
  }
}

/**
 * Holds the current Spotify access token in memory and refreshes it in the background.
 * The refresh token lives in the Keychain; a rotated refresh token replaces the stored one.
 */
export class SpotifyAccessTokenSession {
  private access_token = "";
  private access_token_expiry_time_ms = 0;
  private pending_refresh: Promise<string> | null = null;
  private background_refresh_timer: ReturnType<typeof setTimeout> | undefined;
  /** `stop_token_refresh` sets it. A stopped session never changes the Keychain or starts a timer again. */
  private token_refresh_stopped = false;

  private constructor(
    private readonly spotify_client_id: string,
    private spotify_refresh_token: string,
    private readonly session_dependencies: SpotifyAccessTokenSessionDependencies,
  ) {}

  /**
   * Returns null when the Keychain holds no refresh token, i.e. Shelf has never connected.
   * It sends no token request. The first `get_access_token` refreshes the token, so the caller sees a network error
   * or a rejected refresh token on its first Web API request, and can retry that request.
   */
  static async start_from_keychain(
    spotify_client_id: string,
    session_dependencies: SpotifyAccessTokenSessionDependencies,
  ): Promise<SpotifyAccessTokenSession | null> {
    const spotify_refresh_token = await session_dependencies.load_spotify_refresh_token();
    if (!spotify_refresh_token) {
      return null;
    }
    return new SpotifyAccessTokenSession(spotify_client_id, spotify_refresh_token, session_dependencies);
  }

  /** Starts a session from the tokens of a completed authorization and saves the refresh token. */
  static async start_from_authorization(
    spotify_client_id: string,
    token_response: SpotifyTokenResponse,
    session_dependencies: SpotifyAccessTokenSessionDependencies,
  ): Promise<SpotifyAccessTokenSession> {
    if (!token_response.refresh_token) {
      throw new Error("Spotify's authorization response had no refresh token.");
    }
    const session = new SpotifyAccessTokenSession(spotify_client_id, token_response.refresh_token, session_dependencies);
    await session_dependencies.save_spotify_refresh_token(token_response.refresh_token);
    session.accept_token_response(token_response);
    return session;
  }

  async get_access_token(): Promise<string> {
    if (this.session_dependencies.now_ms() < this.access_token_expiry_time_ms - ACCESS_TOKEN_REFRESH_MARGIN_MS) {
      return this.access_token;
    }
    return this.refresh_access_token();
  }

  /**
   * Concurrent callers share one refresh request. Call this after a 401 from the Web API.
   * A stopped session throws `SpotifyAccessTokenSessionStoppedError`, also for a response that arrives after the stop.
   */
  refresh_access_token(): Promise<string> {
    if (this.token_refresh_stopped) {
      return Promise.reject(new SpotifyAccessTokenSessionStoppedError());
    }
    this.pending_refresh ??= refresh_spotify_access_token(
      this.spotify_client_id,
      this.spotify_refresh_token,
      this.session_dependencies.token_request_dependencies,
    )
      .then(async (token_response) => {
        this.throw_if_token_refresh_stopped();
        if (token_response.refresh_token && token_response.refresh_token !== this.spotify_refresh_token) {
          this.spotify_refresh_token = token_response.refresh_token;
          await this.session_dependencies.save_spotify_refresh_token(token_response.refresh_token);
          this.throw_if_token_refresh_stopped();
        }
        this.accept_token_response(token_response);
        return this.access_token;
      })
      .finally(() => {
        this.pending_refresh = null;
      });
    return this.pending_refresh;
  }

  /**
   * Stops the session: no background refresh and no new token request. A token response that arrives later is dropped,
   * so it starts no timer and writes nothing to the Keychain. The refresh token stays in the Keychain.
   */
  stop_token_refresh(): void {
    this.token_refresh_stopped = true;
    this.clear_background_refresh_timer();
  }

  /** Stops the session and removes the refresh token from the Keychain. */
  async disconnect(): Promise<void> {
    this.stop_token_refresh();
    await this.session_dependencies.delete_spotify_refresh_token();
  }

  private throw_if_token_refresh_stopped(): void {
    if (this.token_refresh_stopped) {
      throw new SpotifyAccessTokenSessionStoppedError();
    }
  }

  private accept_token_response(token_response: SpotifyTokenResponse): void {
    this.access_token = token_response.access_token;
    this.access_token_expiry_time_ms = this.session_dependencies.now_ms() + token_response.expires_in * 1000;
    this.clear_background_refresh_timer();
    this.background_refresh_timer = this.session_dependencies.set_timeout(
      () => void this.refresh_access_token().catch((refresh_error) => console.warn(refresh_error)),
      token_response.expires_in * 1000 - ACCESS_TOKEN_REFRESH_MARGIN_MS,
    );
  }

  private clear_background_refresh_timer(): void {
    if (this.background_refresh_timer !== undefined) {
      this.session_dependencies.clear_timeout(this.background_refresh_timer);
      this.background_refresh_timer = undefined;
    }
  }
}
