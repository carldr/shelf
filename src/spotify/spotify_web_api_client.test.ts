import { describe, expect, it } from "vitest";
import {
  describe_spotify_rate_limit,
  SpotifyRateLimitedError,
  SpotifyWebApiClient,
  SpotifyWebApiError,
  SpotifyWebApiRateLimitGate,
  type SpotifyAccessTokenProvider,
} from "./spotify_web_api_client";

const START_MS = Date.parse("2026-12-09T14:00:00Z");

function create_access_token_provider(): SpotifyAccessTokenProvider & { refresh_count: number } {
  return {
    refresh_count: 0,
    async get_access_token() {
      return `token_${this.refresh_count}`;
    },
    async refresh_access_token() {
      this.refresh_count += 1;
      return `token_${this.refresh_count}`;
    },
  };
}

/**
 * A client that gets `responses` in order. Each wait moves the fake clock on at once, unless
 * `waits_need_clock_advance` is true. Then a wait ends only when `advance_clock_milliseconds` passes its end.
 */
function create_client_with_responses(responses: Response[], waits_need_clock_advance = false) {
  const sent_authorization_headers: string[] = [];
  const sent_request_times_ms: number[] = [];
  const waited_milliseconds: number[] = [];
  const pending_waits: { ends_at_ms: number; end_wait: () => void }[] = [];
  let fake_now_ms = START_MS;
  const access_token_provider = create_access_token_provider();
  const spotify_web_api_rate_limit_gate = new SpotifyWebApiRateLimitGate(() => fake_now_ms);
  const spotify_web_api_client = new SpotifyWebApiClient(access_token_provider, spotify_web_api_rate_limit_gate, {
    fetch_function: async (_url, request_init) => {
      sent_authorization_headers.push(new Headers(request_init?.headers).get("Authorization")!);
      sent_request_times_ms.push(fake_now_ms - START_MS);
      const next_response = responses.shift();
      if (!next_response) throw new Error("test ran out of responses");
      return next_response;
    },
    wait_milliseconds: async (milliseconds) => {
      waited_milliseconds.push(milliseconds);
      if (!waits_need_clock_advance) {
        fake_now_ms += milliseconds;
        return;
      }
      await new Promise<void>((end_wait) => pending_waits.push({ ends_at_ms: fake_now_ms + milliseconds, end_wait }));
    },
    random_fraction: () => 0.5,
  });
  const advance_clock_milliseconds = (milliseconds: number) => {
    fake_now_ms += milliseconds;
    for (const pending_wait of pending_waits.filter((pending_wait) => pending_wait.ends_at_ms <= fake_now_ms)) {
      pending_waits.splice(pending_waits.indexOf(pending_wait), 1);
      pending_wait.end_wait();
    }
  };
  return {
    spotify_web_api_client,
    spotify_web_api_rate_limit_gate,
    sent_authorization_headers,
    sent_request_times_ms,
    waited_milliseconds,
    access_token_provider,
    advance_clock_milliseconds,
  };
}

const ok_json_response = () => new Response(JSON.stringify({ ok: true }), { status: 200 });

const rate_limit_response = (retry_after_seconds: number | null, spotify_reason: string | null = null) =>
  new Response(spotify_reason ? JSON.stringify({ error: { status: 429, message: "Rate limited", reason: spotify_reason } }) : null, {
    status: 429,
    headers: retry_after_seconds === null ? {} : { "Retry-After": String(retry_after_seconds) },
  });

/** Lets the promises that a request started finish. */
async function settle_promises(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) {
    await Promise.resolve();
  }
}

describe("SpotifyWebApiClient", () => {
  it("waits for Retry-After seconds after a 429, then retries", async () => {
    const { spotify_web_api_client, waited_milliseconds, sent_request_times_ms } = create_client_with_responses([
      rate_limit_response(3),
      ok_json_response(),
    ]);
    await expect(spotify_web_api_client.get_json("/me/albums")).resolves.toEqual({ ok: true });
    expect(waited_milliseconds).toEqual([3000]);
    expect(sent_request_times_ms).toEqual([0, 3000]);
  });

  it("sends_no_request_before_a_7_second_block_ends_and_then_sends_the_waiting_requests", async () => {
    const { spotify_web_api_client, sent_request_times_ms, advance_clock_milliseconds } = create_client_with_responses(
      [rate_limit_response(7), ok_json_response(), ok_json_response()],
      true,
    );
    const rate_limited_request = spotify_web_api_client.get_json("/me/albums");
    await settle_promises();
    expect(spotify_web_api_client.get_rate_limited_until_ms()).toBe(START_MS + 7000);
    const later_request = spotify_web_api_client.get_json("/me/player");
    await settle_promises();
    advance_clock_milliseconds(6999);
    await settle_promises();
    expect(sent_request_times_ms).toEqual([0]);
    advance_clock_milliseconds(1);
    await expect(rate_limited_request).resolves.toEqual({ ok: true });
    await expect(later_request).resolves.toEqual({ ok: true });
    expect(sent_request_times_ms).toEqual([0, 7000, 7000]);
    expect(spotify_web_api_client.get_rate_limited_until_ms()).toBeNull();
  });

  it("throws_SpotifyRateLimitedError_at_once_for_a_one_hour_block_and_sends_no_retry", async () => {
    const { spotify_web_api_client, sent_request_times_ms, waited_milliseconds } = create_client_with_responses([
      rate_limit_response(3600),
      ok_json_response(),
    ]);
    const request = spotify_web_api_client.get_json("/me");
    await expect(request).rejects.toBeInstanceOf(SpotifyRateLimitedError);
    await expect(request).rejects.toMatchObject({
      rate_limited_until_ms: START_MS + 3_600_000,
      message: describe_spotify_rate_limit(START_MS + 3_600_000),
    });
    expect(sent_request_times_ms).toEqual([0]);
    expect(waited_milliseconds).toEqual([]);
    await expect(spotify_web_api_client.get_json("/me/player")).rejects.toBeInstanceOf(SpotifyRateLimitedError);
    expect(sent_request_times_ms).toEqual([0]);
    expect(spotify_web_api_client.get_rate_limited_until_ms()).toBe(START_MS + 3_600_000);
  });

  it("a_QUOTA_EXCEEDED_429_never_retries_even_with_a_short_Retry_After", async () => {
    const { spotify_web_api_client, sent_request_times_ms } = create_client_with_responses([
      rate_limit_response(2, "QUOTA_EXCEEDED"),
      ok_json_response(),
    ]);
    await expect(spotify_web_api_client.get_json("/me")).rejects.toMatchObject({
      rate_limited_until_ms: START_MS + 2000,
    });
    expect(sent_request_times_ms).toEqual([0]);
    expect(spotify_web_api_client.get_rate_limited_until_ms()).toBe(START_MS + 2000);
  });

  it("a_429_without_Retry_After_blocks_for_30_seconds", async () => {
    const { spotify_web_api_client, sent_request_times_ms } = create_client_with_responses([rate_limit_response(null)]);
    await expect(spotify_web_api_client.get_json("/me")).rejects.toMatchObject({ rate_limited_until_ms: START_MS + 30_000 });
    expect(sent_request_times_ms).toEqual([0]);
  });

  it("two_overlapping_blocks_keep_the_later_end", async () => {
    const { spotify_web_api_client, advance_clock_milliseconds } = create_client_with_responses(
      [rate_limit_response(60), rate_limit_response(5)],
      true,
    );
    const answers: unknown[] = [];
    // Both requests are in flight before either 429 arrives, so neither waits for the gate.
    const first_request = spotify_web_api_client.get_json("/me").catch((request_error) => answers.push(request_error));
    const second_request = spotify_web_api_client.get_json("/me/player").catch((request_error) => answers.push(request_error));
    await first_request;
    await second_request;
    expect(spotify_web_api_client.get_rate_limited_until_ms()).toBe(START_MS + 60_000);
    advance_clock_milliseconds(10_000);
    expect(spotify_web_api_client.get_rate_limited_until_ms()).toBe(START_MS + 60_000);
    expect(answers.every((answer) => answer instanceof SpotifyRateLimitedError)).toBe(true);
  });

  it("a_block_set_through_one_client_stops_a_second_client_that_shares_the_gate", async () => {
    const { spotify_web_api_client, spotify_web_api_rate_limit_gate, sent_request_times_ms } = create_client_with_responses([
      rate_limit_response(3600),
    ]);
    await expect(spotify_web_api_client.get_json("/me")).rejects.toBeInstanceOf(SpotifyRateLimitedError);
    let second_client_request_count = 0;
    const second_spotify_web_api_client = new SpotifyWebApiClient(create_access_token_provider(), spotify_web_api_rate_limit_gate, {
      fetch_function: async () => {
        second_client_request_count += 1;
        return ok_json_response();
      },
    });
    await expect(second_spotify_web_api_client.get_json("/me")).rejects.toMatchObject({
      rate_limited_until_ms: START_MS + 3_600_000,
    });
    expect(second_client_request_count).toBe(0);
    expect(second_spotify_web_api_client.get_rate_limited_until_ms()).toBe(START_MS + 3_600_000);
    expect(sent_request_times_ms).toEqual([0]);
  });

  it("backs off exponentially after 5xx responses", async () => {
    const { spotify_web_api_client, waited_milliseconds } = create_client_with_responses([
      new Response(null, { status: 503 }),
      new Response(null, { status: 502 }),
      new Response(null, { status: 500 }),
      ok_json_response(),
    ]);
    await spotify_web_api_client.get_json("/me/albums");
    // 1 s, 2 s, 4 s base, each scaled by a jitter factor of 0.75 + random_fraction / 2 = 1.
    expect(waited_milliseconds).toEqual([1000, 2000, 4000]);
  });

  it("gives up after six attempts and reports the last status", async () => {
    const { spotify_web_api_client, waited_milliseconds } = create_client_with_responses(
      Array.from({ length: 6 }, () => rate_limit_response(1)),
    );
    const request = spotify_web_api_client.get_json("/me/albums");
    await expect(request).rejects.toBeInstanceOf(SpotifyWebApiError);
    await expect(request).rejects.toMatchObject({ http_status: 429 });
    expect(waited_milliseconds).toHaveLength(5);
  });

  it("refreshes the access token once after a 401 and retries with the new token", async () => {
    const { spotify_web_api_client, sent_authorization_headers, access_token_provider } = create_client_with_responses([
      new Response(null, { status: 401 }),
      ok_json_response(),
    ]);
    await spotify_web_api_client.get_json("/me");
    expect(sent_authorization_headers).toEqual(["Bearer token_0", "Bearer token_1"]);
    expect(access_token_provider.refresh_count).toBe(1);
  });

  it("returns null for 204 No Content, as /me/player sends when nothing is playing", async () => {
    const { spotify_web_api_client } = create_client_with_responses([new Response(null, { status: 204 })]);
    await expect(spotify_web_api_client.get_json_or_null("/me/player")).resolves.toBeNull();
  });

  it("reports Spotify's error reason, such as NO_ACTIVE_DEVICE", async () => {
    const { spotify_web_api_client } = create_client_with_responses([
      new Response(JSON.stringify({ error: { status: 404, message: "Player command failed", reason: "NO_ACTIVE_DEVICE" } }), {
        status: 404,
      }),
    ]);
    await expect(spotify_web_api_client.send_request("/me/player/play", { method: "PUT" })).rejects.toMatchObject({
      http_status: 404,
      spotify_reason: "NO_ACTIVE_DEVICE",
    });
  });
});

describe("SpotifyWebApiRateLimitGate", () => {
  it("get_rate_limit_block_reports_the_reason_of_the_429_that_set_the_latest_end", () => {
    let fake_now_ms = START_MS;
    const spotify_web_api_rate_limit_gate = new SpotifyWebApiRateLimitGate(() => fake_now_ms);
    expect(spotify_web_api_rate_limit_gate.get_rate_limit_block()).toBeNull();
    spotify_web_api_rate_limit_gate.record_rate_limit_block("3600", "QUOTA_EXCEEDED");
    expect(spotify_web_api_rate_limit_gate.get_rate_limit_block()).toEqual({
      rate_limited_until_ms: START_MS + 3_600_000,
      quota_exceeded: true,
    });
    // A plain 429 that ends earlier does not change the block or its reason.
    spotify_web_api_rate_limit_gate.record_rate_limit_block("60", null);
    expect(spotify_web_api_rate_limit_gate.get_rate_limit_block()).toEqual({
      rate_limited_until_ms: START_MS + 3_600_000,
      quota_exceeded: true,
    });
    // A plain 429 that ends later sets the end and its reason.
    spotify_web_api_rate_limit_gate.record_rate_limit_block("7200", null);
    expect(spotify_web_api_rate_limit_gate.get_rate_limit_block()).toEqual({
      rate_limited_until_ms: START_MS + 7_200_000,
      quota_exceeded: false,
    });
    fake_now_ms = START_MS + 7_200_000;
    expect(spotify_web_api_rate_limit_gate.get_rate_limit_block()).toBeNull();
  });

  it("a_QUOTA_EXCEEDED_429_from_a_request_marks_the_block_as_quota_exceeded", async () => {
    const { spotify_web_api_client, spotify_web_api_rate_limit_gate } = create_client_with_responses([
      rate_limit_response(3600, "QUOTA_EXCEEDED"),
    ]);
    await expect(spotify_web_api_client.get_json("/me")).rejects.toBeInstanceOf(SpotifyRateLimitedError);
    expect(spotify_web_api_rate_limit_gate.get_rate_limit_block()).toEqual({
      rate_limited_until_ms: START_MS + 3_600_000,
      quota_exceeded: true,
    });
  });
});

describe("describe_spotify_rate_limit", () => {
  it("names_the_local_time_rounded_up_to_the_minute", () => {
    const rate_limited_until = new Date(2026, 11, 9, 14, 31, 20);
    expect(describe_spotify_rate_limit(rate_limited_until.getTime())).toBe("Spotify asked Shelf to wait until 14:32.");
    expect(describe_spotify_rate_limit(new Date(2026, 11, 9, 9, 5, 0).getTime())).toBe(
      "Spotify asked Shelf to wait until 09:05.",
    );
  });
});
