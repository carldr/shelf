import { describe, expect, it } from "vitest";
import {
  check_spotify_library_contains_uris,
  describe_spotify_album_save_error,
  describe_spotify_library_change_error,
  remove_spotify_library_uris,
  save_spotify_library_uris,
} from "./spotify_library_items";
import { describe_spotify_rate_limit, SpotifyRateLimitedError, SpotifyWebApiError } from "./spotify_web_api_client";

describe("spotify_library_items", () => {
  it("contains_sends_the_uris_and_returns_the_answers", async () => {
    const requested_paths: string[] = [];
    const fake_client = {
      get_json: async <ResponseBody>(path: string) => {
        requested_paths.push(path);
        return [true] as ResponseBody;
      },
    };
    expect(await check_spotify_library_contains_uris(fake_client, ["spotify:track:t1"])).toEqual([true]);
    expect(requested_paths).toEqual(["/me/library/contains?uris=spotify%3Atrack%3At1"]);
  });

  it("save_puts_and_remove_deletes_the_uris", async () => {
    const sent_requests: { path: string; method: string | undefined }[] = [];
    const fake_client = {
      send_request: async (path: string, request_init: RequestInit) => {
        sent_requests.push({ path, method: request_init.method });
        return new Response(null, { status: 200 });
      },
    };
    await save_spotify_library_uris(fake_client, ["spotify:track:t1"]);
    await remove_spotify_library_uris(fake_client, ["spotify:track:t1"]);
    expect(sent_requests).toEqual([
      { path: "/me/library?uris=spotify%3Atrack%3At1", method: "PUT" },
      { path: "/me/library?uris=spotify%3Atrack%3At1", method: "DELETE" },
    ]);
  });

  it("more_than_40_uris_are_refused", async () => {
    const fake_client = { get_json: async <ResponseBody>() => [] as ResponseBody };
    const spotify_uris = Array.from({ length: 41 }, (_, uri_index) => `spotify:track:t${uri_index}`);
    await expect(check_spotify_library_contains_uris(fake_client, spotify_uris)).rejects.toThrow(/40/);
  });

  it("missing_scope_asks_to_reconnect", () => {
    expect(describe_spotify_library_change_error(new SpotifyWebApiError(403, null, "Insufficient client scope"))).toBe(
      "Reconnect Spotify in Settings to like tracks.",
    );
  });

  it("other_errors_carry_their_message", () => {
    expect(describe_spotify_library_change_error(new Error("Network down"))).toBe(
      "Spotify could not change Liked Songs: Network down",
    );
  });

  it("album_save_error_gives_the_rate_limit_text_or_the_save_failed_text", () => {
    const rate_limited_until_ms = Date.parse("2026-12-11T15:30:00");
    expect(describe_spotify_album_save_error(new SpotifyRateLimitedError(rate_limited_until_ms))).toBe(
      describe_spotify_rate_limit(rate_limited_until_ms),
    );
    expect(describe_spotify_album_save_error(new SpotifyWebApiError(500, null, "Server error"))).toBe(
      "Spotify could not add the album to your library.",
    );
  });
});
