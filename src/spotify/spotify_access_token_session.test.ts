import { describe, expect, it } from "vitest";
import { SpotifyAccessTokenSession, type SpotifyAccessTokenSessionDependencies } from "./spotify_access_token_session";
import { SpotifyWebApiRateLimitGate } from "./spotify_web_api_client";

const NOW_MS = Date.parse("2026-12-09T14:00:00Z");

/**
 * Session dependencies whose token endpoint answers only when the test calls `answer_token_request`.
 * They record the Keychain writes, the timers and the token requests.
 */
function create_session_dependencies_with_held_token_response() {
  const saved_refresh_tokens: string[] = [];
  const started_timer_delays: number[] = [];
  let token_request_count = 0;
  let answer_token_request: (response: Response) => void = () => {};
  const session_dependencies: SpotifyAccessTokenSessionDependencies = {
    token_request_dependencies: {
      fetch_function: () => {
        token_request_count += 1;
        return new Promise<Response>((resolve) => (answer_token_request = resolve));
      },
      wait_milliseconds: async () => {},
      spotify_web_api_rate_limit_gate: new SpotifyWebApiRateLimitGate(() => NOW_MS),
    },
    load_spotify_refresh_token: async () => "refresh_token_1",
    save_spotify_refresh_token: async (spotify_refresh_token) => {
      saved_refresh_tokens.push(spotify_refresh_token);
    },
    delete_spotify_refresh_token: async () => {},
    now_ms: () => NOW_MS,
    set_timeout: (_callback, delay_ms) => {
      started_timer_delays.push(delay_ms);
      return 0 as unknown as ReturnType<typeof setTimeout>;
    },
    clear_timeout: () => {},
  };
  return {
    session_dependencies,
    saved_refresh_tokens,
    started_timer_delays,
    read_token_request_count: () => token_request_count,
    answer_token_request: (response: Response) => answer_token_request(response),
  };
}

const rotated_token_response = () =>
  new Response(JSON.stringify({ access_token: "access_token_2", expires_in: 3600, refresh_token: "refresh_token_rotated" }), {
    status: 200,
  });

describe("SpotifyAccessTokenSession", () => {
  it("drops_a_token_response_that_arrives_after_the_session_stopped", async () => {
    const { session_dependencies, saved_refresh_tokens, started_timer_delays, answer_token_request } =
      create_session_dependencies_with_held_token_response();
    const session = (await SpotifyAccessTokenSession.start_from_keychain("client_id_1", session_dependencies))!;
    const refresh = session.refresh_access_token();
    await Promise.resolve();
    session.stop_token_refresh();
    answer_token_request(rotated_token_response());
    await expect(refresh).rejects.toThrow();
    expect(saved_refresh_tokens).toEqual([]);
    expect(started_timer_delays).toEqual([]);
  });

  it("drops_a_token_response_that_arrives_after_a_disconnect", async () => {
    const { session_dependencies, saved_refresh_tokens, started_timer_delays, answer_token_request } =
      create_session_dependencies_with_held_token_response();
    const session = (await SpotifyAccessTokenSession.start_from_keychain("client_id_1", session_dependencies))!;
    const refresh = session.refresh_access_token();
    await Promise.resolve();
    await session.disconnect();
    answer_token_request(rotated_token_response());
    await expect(refresh).rejects.toThrow();
    expect(saved_refresh_tokens).toEqual([]);
    expect(started_timer_delays).toEqual([]);
  });

  it("sends_no_token_request_after_the_session_stopped", async () => {
    const { session_dependencies, read_token_request_count } = create_session_dependencies_with_held_token_response();
    const session = (await SpotifyAccessTokenSession.start_from_keychain("client_id_1", session_dependencies))!;
    session.stop_token_refresh();
    await expect(session.get_access_token()).rejects.toThrow();
    expect(read_token_request_count()).toBe(0);
  });

  it("saves_a_rotated_refresh_token_and_starts_the_background_refresh_while_the_session_runs", async () => {
    const { session_dependencies, saved_refresh_tokens, started_timer_delays, answer_token_request } =
      create_session_dependencies_with_held_token_response();
    const session = (await SpotifyAccessTokenSession.start_from_keychain("client_id_1", session_dependencies))!;
    const refresh = session.refresh_access_token();
    await Promise.resolve();
    answer_token_request(rotated_token_response());
    await expect(refresh).resolves.toBe("access_token_2");
    expect(saved_refresh_tokens).toEqual(["refresh_token_rotated"]);
    expect(started_timer_delays).toEqual([3_600_000 - 60_000]);
  });
});
