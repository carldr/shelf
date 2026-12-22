import { describe, expect, it } from "vitest";
import { shows_copy_track_link_button } from "./shelf_copy_track_link_button_visibility";

const now_playing_track = { spotify_album_id: "a", spotify_track_uri: "spotify:track:t1" };

describe("shows_copy_track_link_button", () => {
  it("shows_on_the_settled_open_album_of_the_now_playing_strip", () => {
    expect(shows_copy_track_link_button(now_playing_track, "a", false)).toBe(true);
  });

  it("hides_on_another_settled_open_album", () => {
    expect(shows_copy_track_link_button(now_playing_track, "b", false)).toBe(false);
  });

  it("hides_without_a_settled_open_album_or_without_a_now_playing_track", () => {
    expect(shows_copy_track_link_button(now_playing_track, null, false)).toBe(false);
    expect(shows_copy_track_link_button(null, "a", false)).toBe(false);
  });

  it("hides_while_the_settled_open_album_is_turning_or_turned", () => {
    expect(shows_copy_track_link_button(now_playing_track, "a", true)).toBe(false);
  });

  it("hides_when_the_track_has_no_open_spotify_link", () => {
    expect(
      shows_copy_track_link_button(
        { spotify_album_id: "a", spotify_track_uri: "spotify:local:Artist:Album:Track:200" },
        "a",
        false,
      ),
    ).toBe(false);
  });
});
