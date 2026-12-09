import { describe, expect, it } from "vitest";
import {
  SPOTIFY_REDIRECT_URI,
  build_spotify_authorize_url,
  compute_pkce_code_challenge,
  generate_pkce_code_verifier,
  read_spotify_authorization_code_from_callback,
  refresh_spotify_access_token,
  type SpotifyTokenRequestDependencies,
} from "./spotify_pkce_auth";
import { SpotifyRateLimitedError, SpotifyWebApiRateLimitGate } from "./spotify_web_api_client";

describe("compute_pkce_code_challenge", () => {
  it("is the unpadded base64url SHA-256 of the verifier", async () => {
    // Expected value from: printf %s <verifier> | openssl dgst -sha256 -binary | base64 | tr '+/' '-_' | tr -d '='
    const code_challenge = await compute_pkce_code_challenge("dBjftJeZ4CVP-mJ0kZOIQuO9Ys1lIVwTSHnfjNJh1pE");
    expect(code_challenge).toBe("0NvD1h6K578ukS1wsEBLLueHXfQ16FZwE_5ftHPnKXw");
  });
});

describe("generate_pkce_code_verifier", () => {
  it("uses 64 unreserved characters and differs on each call", () => {
    const first_code_verifier = generate_pkce_code_verifier();
    expect(first_code_verifier).toMatch(/^[A-Za-z0-9\-._~]{64}$/);
    expect(generate_pkce_code_verifier()).not.toBe(first_code_verifier);
  });
});

describe("build_spotify_authorize_url", () => {
  it("asks for a PKCE code with the redirect URI and the four scopes", () => {
    const authorize_url = new URL(
      build_spotify_authorize_url({ spotify_client_id: "client123", code_challenge: "challenge456", state: "state789" }),
    );
    expect(authorize_url.origin + authorize_url.pathname).toBe("https://accounts.spotify.com/authorize");
    expect(Object.fromEntries(authorize_url.searchParams)).toEqual({
      client_id: "client123",
      response_type: "code",
      redirect_uri: SPOTIFY_REDIRECT_URI,
      code_challenge_method: "S256",
      code_challenge: "challenge456",
      state: "state789",
      scope: "user-library-read user-library-modify user-read-playback-state user-modify-playback-state",
    });
  });

  it("authorize_url_asks_for_user_library_modify", () => {
    const request = { spotify_client_id: "client123", code_challenge: "challenge456", state: "state789" };
    expect(new URL(build_spotify_authorize_url(request)).searchParams.get("scope")!.split(" ")).toContain(
      "user-library-modify",
    );
  });
});

describe("read_spotify_authorization_code_from_callback", () => {
  it("returns the code when the state matches", () => {
    expect(read_spotify_authorization_code_from_callback("code=abc&state=xyz", "xyz")).toBe("abc");
  });

  it("rejects a callback whose state does not match", () => {
    expect(() => read_spotify_authorization_code_from_callback("code=abc&state=other", "xyz")).toThrow(/state/);
  });

  it("reports access_denied as a refusal in the browser", () => {
    expect(() => read_spotify_authorization_code_from_callback("error=access_denied&state=xyz", "xyz")).toThrow(
      /denied/,
    );
  });
});

const TOKEN_TEST_START_MS = Date.parse("2026-12-09T14:00:00Z");

/** Token request dependencies whose fetch answers `responses` in order, with a fake clock that each wait moves on. */
function create_token_request_dependencies_with_responses(responses: Response[]) {
  const fake_clock = { now_ms: TOKEN_TEST_START_MS };
  const sent_token_request_urls: string[] = [];
  const spotify_web_api_rate_limit_gate = new SpotifyWebApiRateLimitGate(() => fake_clock.now_ms);
  const token_request_dependencies: SpotifyTokenRequestDependencies = {
    fetch_function: async (url) => {
      sent_token_request_urls.push(url);
      const next_response = responses.shift();
      if (!next_response) throw new Error("test ran out of responses");
      return next_response;
    },
    wait_milliseconds: async (milliseconds) => {
      fake_clock.now_ms += milliseconds;
    },
    spotify_web_api_rate_limit_gate,
  };
  return { token_request_dependencies, spotify_web_api_rate_limit_gate, sent_token_request_urls, fake_clock };
}

const token_rate_limit_response = (retry_after_seconds: number | null) =>
  new Response(null, {
    status: 429,
    headers: retry_after_seconds === null ? {} : { "Retry-After": String(retry_after_seconds) },
  });

describe("refresh_spotify_access_token", () => {
  it("a_429_blocks_the_shared_gate_for_Retry_After_and_throws_SpotifyRateLimitedError", async () => {
    const { token_request_dependencies, spotify_web_api_rate_limit_gate, sent_token_request_urls } =
      create_token_request_dependencies_with_responses([token_rate_limit_response(120)]);
    const refresh = refresh_spotify_access_token("client_id_1", "refresh_token_1", token_request_dependencies);
    await expect(refresh).rejects.toBeInstanceOf(SpotifyRateLimitedError);
    await expect(refresh).rejects.toMatchObject({ rate_limited_until_ms: TOKEN_TEST_START_MS + 120_000 });
    expect(spotify_web_api_rate_limit_gate.get_rate_limited_until_ms()).toBe(TOKEN_TEST_START_MS + 120_000);
    expect(sent_token_request_urls).toEqual(["https://accounts.spotify.com/api/token"]);
  });

  it("a_429_without_Retry_After_blocks_for_30_seconds", async () => {
    const { token_request_dependencies, spotify_web_api_rate_limit_gate } = create_token_request_dependencies_with_responses([
      token_rate_limit_response(null),
    ]);
    await expect(
      refresh_spotify_access_token("client_id_1", "refresh_token_1", token_request_dependencies),
    ).rejects.toBeInstanceOf(SpotifyRateLimitedError);
    expect(spotify_web_api_rate_limit_gate.get_rate_limited_until_ms()).toBe(TOKEN_TEST_START_MS + 30_000);
  });

  it("sends_no_token_request_while_a_long_block_lasts", async () => {
    const { token_request_dependencies, spotify_web_api_rate_limit_gate, sent_token_request_urls } =
      create_token_request_dependencies_with_responses([]);
    spotify_web_api_rate_limit_gate.record_rate_limit_block("3600", null);
    await expect(
      refresh_spotify_access_token("client_id_1", "refresh_token_1", token_request_dependencies),
    ).rejects.toMatchObject({ rate_limited_until_ms: TOKEN_TEST_START_MS + 3_600_000 });
    expect(sent_token_request_urls).toEqual([]);
  });

  it("waits_for_a_short_block_then_sends_the_token_request", async () => {
    const { token_request_dependencies, spotify_web_api_rate_limit_gate, sent_token_request_urls, fake_clock } =
      create_token_request_dependencies_with_responses([
        new Response(JSON.stringify({ access_token: "access_token_2", expires_in: 3600 }), { status: 200 }),
      ]);
    spotify_web_api_rate_limit_gate.record_rate_limit_block("5", null);
    await expect(
      refresh_spotify_access_token("client_id_1", "refresh_token_1", token_request_dependencies),
    ).resolves.toMatchObject({ access_token: "access_token_2" });
    expect(sent_token_request_urls).toHaveLength(1);
    expect(fake_clock.now_ms).toBe(TOKEN_TEST_START_MS + 5_000);
  });
});
