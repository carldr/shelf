import { describe, expect, it } from "vitest";
import {
  choose_spotify_playback_device,
  describe_spotify_playback_error,
  pause_spotify_playback,
  play_spotify_album,
  resume_spotify_playback,
  skip_spotify_playback_to_next_track,
  skip_spotify_playback_to_previous_track,
  type SpotifyPlaybackDevice,
} from "./spotify_album_playback";
import { SpotifyWebApiError } from "./spotify_web_api_client";

const speaker: SpotifyPlaybackDevice = { id: "speaker", name: "Kitchen Speaker", type: "Speaker", is_active: false };
const this_computer: SpotifyPlaybackDevice = { id: "office", name: "Office Computer", type: "Computer", is_active: false };
const other_computer: SpotifyPlaybackDevice = { id: "laptop", name: "Laptop", type: "Computer", is_active: false };

describe("choose_spotify_playback_device", () => {
  it("prefers the active device", () => {
    expect(
      choose_spotify_playback_device([this_computer, { ...speaker, is_active: true }], "Office-Computer.local"),
    ).toBe("speaker");
  });

  it("otherwise picks the computer whose name matches this machine's hostname", () => {
    expect(choose_spotify_playback_device([speaker, other_computer, this_computer], "Office-Computer.local")).toBe(
      "office",
    );
  });

  it("ignores the hostname's domain", () => {
    expect(
      choose_spotify_playback_device([speaker, other_computer, this_computer], "office-computer.example.net"),
    ).toBe("office");
  });

  it("uses the only computer when no name matches", () => {
    expect(choose_spotify_playback_device([speaker, other_computer], "studio.example.net")).toBe("laptop");
  });

  it("returns null when nothing is active, no name matches and there are several computers", () => {
    expect(choose_spotify_playback_device([speaker, other_computer, this_computer], "studio.example.net")).toBeNull();
  });
});

describe("play_spotify_album", () => {
  function create_playback_dependencies(device_lists: SpotifyPlaybackDevice[][]) {
    const sent_requests: { path: string; body: unknown }[] = [];
    const launched_album_uris: string[] = [];
    return {
      sent_requests,
      launched_album_uris,
      dependencies: {
        spotify_web_api_client: {
          get_json: async <ResponseBody>(path: string) => {
            expect(path).toBe("/me/player/devices");
            return { devices: device_lists.shift() ?? [] } as ResponseBody;
          },
          send_request: async (path: string, request_init: RequestInit) => {
            sent_requests.push({ path, body: JSON.parse(String(request_init.body)) });
            return new Response(null, { status: 204 });
          },
        },
        hostname: "Office-Computer.local",
        launch_spotify_app: async (spotify_album_uri: string) => {
          launched_album_uris.push(spotify_album_uri);
        },
        wait_milliseconds: async () => {},
      },
    };
  }

  it("plays on the chosen device without starting Spotify", async () => {
    const { dependencies, sent_requests, launched_album_uris } = create_playback_dependencies([[this_computer]]);
    await play_spotify_album("spotify:album:abc", dependencies);
    expect(sent_requests).toEqual([
      { path: "/me/player/play?device_id=office", body: { context_uri: "spotify:album:abc" } },
    ]);
    expect(launched_album_uris).toEqual([]);
  });

  it("plays the album from the chosen track", async () => {
    const { dependencies, sent_requests } = create_playback_dependencies([[this_computer]]);
    await play_spotify_album("spotify:album:abc", dependencies, "spotify:track:t4");
    expect(sent_requests).toEqual([
      {
        path: "/me/player/play?device_id=office",
        body: { context_uri: "spotify:album:abc", offset: { uri: "spotify:track:t4" } },
      },
    ]);
  });

  it("starts Spotify, waits for this computer to appear, then plays there", async () => {
    const { dependencies, sent_requests, launched_album_uris } = create_playback_dependencies([
      [speaker],
      [speaker],
      [speaker, this_computer],
    ]);
    await play_spotify_album("spotify:album:abc", dependencies);
    expect(launched_album_uris).toEqual(["spotify:album:abc"]);
    expect(sent_requests).toEqual([
      { path: "/me/player/play?device_id=office", body: { context_uri: "spotify:album:abc" } },
    ]);
  });

  it("play_from_a_position_sends_position_ms", async () => {
    const { dependencies, sent_requests } = create_playback_dependencies([[this_computer]]);
    await play_spotify_album("spotify:album:a1", dependencies, "spotify:track:t3", 61_000);
    expect(sent_requests[0].body).toEqual({
      context_uri: "spotify:album:a1",
      offset: { uri: "spotify:track:t3" },
      position_ms: 61_000,
    });
  });

  it("gives up with NO_ACTIVE_DEVICE when Spotify never appears", async () => {
    const { dependencies } = create_playback_dependencies([]);
    await expect(play_spotify_album("spotify:album:abc", dependencies)).rejects.toMatchObject({
      spotify_reason: "NO_ACTIVE_DEVICE",
    });
  });
});

describe("pause, resume, next and previous", () => {
  it("pause_and_resume_send_put_without_a_body", async () => {
    const sent_requests: { path: string; method: string | undefined; body: unknown }[] = [];
    const fake_client = {
      send_request: async (path: string, request_init: RequestInit) => {
        sent_requests.push({ path, method: request_init.method, body: request_init.body });
        return new Response(null, { status: 204 });
      },
    };
    await pause_spotify_playback(fake_client);
    await resume_spotify_playback(fake_client);
    expect(sent_requests).toEqual([
      { path: "/me/player/pause", method: "PUT", body: undefined },
      { path: "/me/player/play", method: "PUT", body: undefined },
    ]);
  });

  it("next_and_previous_send_post_without_a_body", async () => {
    const sent_requests: { path: string; method: string | undefined; body: unknown }[] = [];
    const fake_client = {
      send_request: async (path: string, request_init: RequestInit) => {
        sent_requests.push({ path, method: request_init.method, body: request_init.body });
        return new Response(null, { status: 204 });
      },
    };
    await skip_spotify_playback_to_next_track(fake_client);
    await skip_spotify_playback_to_previous_track(fake_client);
    expect(sent_requests).toEqual([
      { path: "/me/player/next", method: "POST", body: undefined },
      { path: "/me/player/previous", method: "POST", body: undefined },
    ]);
  });
});

describe("describe_spotify_playback_error", () => {
  it("explains a missing device and a free account in plain words", () => {
    expect(describe_spotify_playback_error(new SpotifyWebApiError(404, "NO_ACTIVE_DEVICE", ""))).toMatch(/Open Spotify/);
    expect(describe_spotify_playback_error(new SpotifyWebApiError(403, "PREMIUM_REQUIRED", ""))).toMatch(/Premium/);
  });

  it("names_the_failed_action", () => {
    expect(describe_spotify_playback_error(new Error("Timeout"))).toBe("Spotify could not play the album: Timeout");
    expect(describe_spotify_playback_error(new Error("Timeout"), "pause")).toBe("Spotify could not pause: Timeout");
  });

  it("names_the_failed_action_in_the_premium_message", () => {
    expect(describe_spotify_playback_error(new SpotifyWebApiError(403, "PREMIUM_REQUIRED", ""))).toBe(
      "Shelf needs Spotify Premium to play the album.",
    );
    expect(describe_spotify_playback_error(new SpotifyWebApiError(403, "PREMIUM_REQUIRED", ""), "pause")).toBe(
      "Shelf needs Spotify Premium to pause.",
    );
    expect(describe_spotify_playback_error(new SpotifyWebApiError(403, "PREMIUM_REQUIRED", ""), "resume")).toBe(
      "Shelf needs Spotify Premium to resume.",
    );
  });

  it("another_403_says_spotify_refused_the_action", () => {
    expect(describe_spotify_playback_error(new SpotifyWebApiError(403, null, "Restriction violated"))).toBe(
      "Spotify refused to play the album.",
    );
    expect(describe_spotify_playback_error(new SpotifyWebApiError(403, "UNKNOWN", ""))).toBe(
      "Spotify refused to play the album.",
    );
  });
});
