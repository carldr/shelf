import { describe, expect, it } from "vitest";
import { build_spotify_open_track_link } from "./spotify_open_track_link";

describe("build_spotify_open_track_link", () => {
  it("builds_the_open_spotify_link_from_a_track_uri", () => {
    expect(build_spotify_open_track_link("spotify:track:4uLU6hMCjMI75M1A2tKUQC")).toBe(
      "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC",
    );
  });

  it("gives_null_for_a_uri_that_is_not_a_spotify_track", () => {
    expect(build_spotify_open_track_link("spotify:local:Artist:Album:Track:200")).toBeNull();
    expect(build_spotify_open_track_link("spotify:episode:0Q86acNRm6V9GYx55SXKwf")).toBeNull();
    expect(build_spotify_open_track_link("spotify:track:")).toBeNull();
    expect(build_spotify_open_track_link("spotify:track:abc/def")).toBeNull();
  });
});
