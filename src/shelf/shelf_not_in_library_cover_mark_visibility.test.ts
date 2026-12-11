import { describe, expect, it } from "vitest";
import type { GuestAlbum } from "../library/guest_album";
import type { SavedAlbum } from "../library/saved_album";
import { shows_not_in_library_cover_mark } from "./shelf_not_in_library_cover_mark_visibility";

const library_album: SavedAlbum = {
  spotify_album_id: "a",
  spotify_album_uri: "spotify:album:a",
  album_name: "Album a",
  artist_names: "Artist",
  release_year: 2000,
  added_at: "2024-01-01T00:00:00Z",
  cover_image_url: null,
  cover_dominant_colour: null,
  album_tracks: null,
  album_track_count: null,
};

function guest_album(saved_in_spotify_library_since_sync: boolean | null): GuestAlbum {
  return {
    ...library_album,
    spotify_album_id: "g",
    is_guest_album: true,
    guest_cover_cached: true,
    saved_in_spotify_library_since_sync,
  };
}

describe("shows_not_in_library_cover_mark", () => {
  it("shows_on_the_cover_of_a_settled_guest_that_is_not_in_the_library", () => {
    expect(shows_not_in_library_cover_mark(guest_album(null), false)).toBe(true);
    expect(shows_not_in_library_cover_mark(guest_album(false), false)).toBe(true);
  });

  it("hides_while_the_settled_guest_is_turning_or_turned", () => {
    expect(shows_not_in_library_cover_mark(guest_album(null), true)).toBe(false);
  });

  it("hides_without_a_settled_open_album", () => {
    expect(shows_not_in_library_cover_mark(null, false)).toBe(false);
  });

  it("hides_on_a_library_album_and_on_a_guest_the_user_saved", () => {
    expect(shows_not_in_library_cover_mark(library_album, false)).toBe(false);
    expect(shows_not_in_library_cover_mark(guest_album(true), false)).toBe(false);
  });
});
