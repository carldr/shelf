import { describe, expect, it } from "vitest";
import type { GuestAlbum } from "../library/guest_album";
import type { SavedAlbum } from "../library/saved_album";
import { shows_add_album_to_library_button } from "./shelf_add_album_to_library_button_visibility";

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

describe("shows_add_album_to_library_button", () => {
  it("shows_on_the_cover_of_a_settled_guest_that_is_not_in_the_library", () => {
    expect(shows_add_album_to_library_button(guest_album(null), false, false)).toBe(true);
    expect(shows_add_album_to_library_button(guest_album(false), false, false)).toBe(true);
  });

  it("hides_while_the_settled_guest_is_turning_or_turned", () => {
    expect(shows_add_album_to_library_button(guest_album(null), true, false)).toBe(false);
  });

  it("hides_without_a_settled_open_album", () => {
    expect(shows_add_album_to_library_button(null, false, false)).toBe(false);
  });

  it("hides_on_a_library_album_and_on_a_guest_the_user_saved", () => {
    expect(shows_add_album_to_library_button(library_album, false, false)).toBe(false);
    expect(shows_add_album_to_library_button(guest_album(true), false, false)).toBe(false);
  });

  it("hides_on_a_guest_whose_save_from_this_window_succeeded", () => {
    expect(shows_add_album_to_library_button(guest_album(null), false, true)).toBe(false);
  });
});
