const SPOTIFY_WEB_API_BASE_URL = "https://api.spotify.com/v1";

/** One first attempt plus five retries for 429 and 5xx responses. */
const MAX_REQUEST_ATTEMPTS = 6;
const BACKOFF_BASE_MILLISECONDS = 1000;
const RETRYABLE_SERVER_ERROR_STATUSES = new Set([500, 502, 503, 504]);

/** A request waits for a rate-limit block that ends within this time. A longer block makes it throw `SpotifyRateLimitedError`. */
export const SPOTIFY_RATE_LIMIT_LONGEST_WAIT_MS = 10_000;
/** The block after a 429 whose Retry-After is missing or is not a positive number. */
export const SPOTIFY_RATE_LIMIT_DEFAULT_BLOCK_MS = 30_000;
/** The 429 reason for the account quota. Spotify sends no reason for a short rate limit. */
const SPOTIFY_QUOTA_EXCEEDED_REASON = "QUOTA_EXCEEDED";

export interface SpotifyAccessTokenProvider {
  get_access_token(): Promise<string>;
  refresh_access_token(): Promise<string>;
}

/** Replaceable in tests, so that retries run without real network or real waiting. */
export interface SpotifyWebApiClientDependencies {
  fetch_function: (url: string, request_init?: RequestInit) => Promise<Response>;
  wait_milliseconds: (milliseconds: number) => Promise<void>;
  random_fraction: () => number;
}

const DEFAULT_SPOTIFY_WEB_API_CLIENT_DEPENDENCIES: SpotifyWebApiClientDependencies = {
  fetch_function: (url, request_init) => fetch(url, request_init),
  wait_milliseconds: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  random_fraction: Math.random,
};

/** Spotify's current rate-limit block: when it ends, and whether a 429 with the reason QUOTA_EXCEEDED set that end. */
export interface SpotifyRateLimitBlock {
  rate_limited_until_ms: number;
  quota_exceeded: boolean;
}

/**
 * Holds the end of Spotify's rate-limit block for the whole app. Every `SpotifyWebApiClient` shares one gate,
 * so a client of a new sign-in sends no request while the block from an earlier client lasts.
 */
export class SpotifyWebApiRateLimitGate {
  /** The end of the rate-limit block from the 429s so far. No client sends a request before it. */
  private rate_limited_until_ms = 0;
  /** True when the 429 that set `rate_limited_until_ms` had the reason QUOTA_EXCEEDED. */
  private rate_limit_quota_exceeded = false;

  /** The clock is replaceable in tests. */
  constructor(readonly now_ms: () => number = () => Date.now()) {}

  /** The end of the current rate-limit block, or null when a client can send a request now. */
  get_rate_limited_until_ms(): number | null {
    return this.rate_limited_until_ms > this.now_ms() ? this.rate_limited_until_ms : null;
  }

  /** The current rate-limit block and its reason, or null when a client can send a request now. */
  get_rate_limit_block(): SpotifyRateLimitBlock | null {
    const rate_limited_until_ms = this.get_rate_limited_until_ms();
    return rate_limited_until_ms === null
      ? null
      : { rate_limited_until_ms, quota_exceeded: this.rate_limit_quota_exceeded };
  }

  /**
   * Blocks requests until Retry-After ends, or for 30 s without it. Of two overlapping blocks, the later end counts,
   * and the block keeps the reason of the 429 that set that end. Returns the end of the block.
   */
  record_rate_limit_block(retry_after_header: string | null, spotify_reason: string | null): number {
    const retry_after_seconds = Number(retry_after_header);
    const block_ms =
      retry_after_header !== null && retry_after_seconds > 0
        ? retry_after_seconds * 1000
        : SPOTIFY_RATE_LIMIT_DEFAULT_BLOCK_MS;
    const new_rate_limited_until_ms = this.now_ms() + block_ms;
    if (new_rate_limited_until_ms > this.rate_limited_until_ms) {
      this.rate_limited_until_ms = new_rate_limited_until_ms;
      this.rate_limit_quota_exceeded = spotify_reason === SPOTIFY_QUOTA_EXCEEDED_REASON;
    }
    return this.rate_limited_until_ms;
  }

  /**
   * Waits until the rate-limit block ends, if it ends within `SPOTIFY_RATE_LIMIT_LONGEST_WAIT_MS`.
   * It throws `SpotifyRateLimitedError` for a longer block. A 429 of another request during the wait can extend the block.
   */
  async wait_for_rate_limit_block_end(wait_milliseconds: (milliseconds: number) => Promise<void>): Promise<void> {
    for (;;) {
      const rate_limited_until_ms = this.get_rate_limited_until_ms();
      if (rate_limited_until_ms === null) {
        return;
      }
      const remaining_block_ms = rate_limited_until_ms - this.now_ms();
      if (remaining_block_ms > SPOTIFY_RATE_LIMIT_LONGEST_WAIT_MS) {
        throw new SpotifyRateLimitedError(rate_limited_until_ms);
      }
      await wait_milliseconds(remaining_block_ms);
    }
  }
}

export class SpotifyWebApiError extends Error {
  constructor(
    readonly http_status: number,
    readonly spotify_reason: string | null,
    message: string,
  ) {
    super(message);
  }
}

/** The end of a rate-limit block as "HH:MM" in local time. The minute rounds up, so the user does not try too early. */
export function format_spotify_rate_limit_end_time(rate_limited_until_ms: number): string {
  const rate_limit_end = new Date(Math.ceil(rate_limited_until_ms / 60_000) * 60_000);
  const hours_text = String(rate_limit_end.getHours()).padStart(2, "0");
  const minutes_text = String(rate_limit_end.getMinutes()).padStart(2, "0");
  return `${hours_text}:${minutes_text}`;
}

/** "Spotify asked Shelf to wait until HH:MM.", for logs and for the error of a Connect. */
export function describe_spotify_rate_limit(rate_limited_until_ms: number): string {
  return `Spotify asked Shelf to wait until ${format_spotify_rate_limit_end_time(rate_limited_until_ms)}.`;
}

/** The client sent no request, because Spotify's rate-limit block ends later than a request waits. */
export class SpotifyRateLimitedError extends Error {
  constructor(readonly rate_limited_until_ms: number) {
    super(describe_spotify_rate_limit(rate_limited_until_ms));
  }
}

/** The JSON error body of a failed request. It is empty when the body is not JSON. */
interface SpotifyWebApiErrorBody {
  error?: { message?: string; reason?: string };
}

/**
 * Sends authorized requests to the Spotify Web API.
 * After a 401 it refreshes the access token once and retries. After a 5xx it backs off exponentially.
 * After a 429 it blocks every request of every client that shares its gate, until Retry-After ends, or for 30 s without it.
 * A request waits for a block of at most 10 s. A longer block, or a QUOTA_EXCEEDED 429, makes it throw `SpotifyRateLimitedError`.
 */
export class SpotifyWebApiClient {
  private readonly dependencies: SpotifyWebApiClientDependencies;

  constructor(
    private readonly access_token_provider: SpotifyAccessTokenProvider,
    private readonly rate_limit_gate: SpotifyWebApiRateLimitGate,
    dependencies: Partial<SpotifyWebApiClientDependencies> = {},
  ) {
    this.dependencies = { ...DEFAULT_SPOTIFY_WEB_API_CLIENT_DEPENDENCIES, ...dependencies };
  }

  async get_json<ResponseBody>(path_or_url: string): Promise<ResponseBody> {
    const response = await this.send_request(path_or_url, { method: "GET" });
    return (await response.json()) as ResponseBody;
  }

  /** Like get_json, but returns null for 204 No Content. */
  async get_json_or_null<ResponseBody>(path_or_url: string): Promise<ResponseBody | null> {
    const response = await this.send_request(path_or_url, { method: "GET" });
    return response.status === 204 ? null : ((await response.json()) as ResponseBody);
  }

  async send_request(path_or_url: string, request_init: RequestInit): Promise<Response> {
    const url = path_or_url.startsWith("https://") ? path_or_url : SPOTIFY_WEB_API_BASE_URL + path_or_url;
    let access_token = await this.access_token_provider.get_access_token();
    let access_token_was_refreshed = false;

    for (let attempt_number = 1; ; attempt_number += 1) {
      await this.rate_limit_gate.wait_for_rate_limit_block_end(this.dependencies.wait_milliseconds);
      const response = await this.fetch_with_access_token(url, request_init, access_token);

      if (response.status === 401 && !access_token_was_refreshed) {
        access_token = await this.access_token_provider.refresh_access_token();
        access_token_was_refreshed = true;
        attempt_number -= 1;
        continue;
      }
      if (response.status === 429) {
        const error_body = await read_spotify_web_api_error_body(response);
        const spotify_reason = error_body.error?.reason ?? null;
        const retry_after_header = response.headers.get("Retry-After");
        console.warn(
          `Spotify rate limit (429${spotify_reason ? `, ${spotify_reason}` : ""}) on ${request_init.method ?? "GET"} ${url}: Retry-After ${retry_after_header ?? "missing"} s`,
        );
        const rate_limited_until_ms = this.rate_limit_gate.record_rate_limit_block(retry_after_header, spotify_reason);
        if (spotify_reason === SPOTIFY_QUOTA_EXCEEDED_REASON) {
          throw new SpotifyRateLimitedError(rate_limited_until_ms);
        }
        // The retry waits at the top of the loop until the block ends, or throws for a long block.
        if (attempt_number < MAX_REQUEST_ATTEMPTS) {
          continue;
        }
        throw create_spotify_web_api_error(response, error_body);
      }
      if (RETRYABLE_SERVER_ERROR_STATUSES.has(response.status) && attempt_number < MAX_REQUEST_ATTEMPTS) {
        await this.dependencies.wait_milliseconds(this.compute_backoff_delay_milliseconds(attempt_number));
        continue;
      }
      if (!response.ok) {
        throw create_spotify_web_api_error(response, await read_spotify_web_api_error_body(response));
      }
      return response;
    }
  }

  /** The end of the current rate-limit block of the shared gate, or null when the client can send a request now. */
  get_rate_limited_until_ms(): number | null {
    return this.rate_limit_gate.get_rate_limited_until_ms();
  }

  private compute_backoff_delay_milliseconds(attempt_number: number): number {
    const jitter_factor = 0.75 + this.dependencies.random_fraction() / 2;
    return BACKOFF_BASE_MILLISECONDS * 2 ** (attempt_number - 1) * jitter_factor;
  }

  private fetch_with_access_token(url: string, request_init: RequestInit, access_token: string): Promise<Response> {
    const headers = new Headers(request_init.headers);
    headers.set("Authorization", `Bearer ${access_token}`);
    return this.dependencies.fetch_function(url, { ...request_init, headers });
  }
}

async function read_spotify_web_api_error_body(response: Response): Promise<SpotifyWebApiErrorBody> {
  return (await response.json().catch(() => ({}))) as SpotifyWebApiErrorBody;
}

function create_spotify_web_api_error(response: Response, error_body: SpotifyWebApiErrorBody): SpotifyWebApiError {
  return new SpotifyWebApiError(
    response.status,
    error_body.error?.reason ?? null,
    `Spotify Web API request failed (${response.status}): ${error_body.error?.message ?? response.statusText}`,
  );
}
