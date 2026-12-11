import { describe, expect, it } from "vitest";
import type { SpotifyPlayerAlbum } from "../spotify/spotify_now_playing_poller";
import {
  convert_spotify_player_album_to_guest_album,
  insert_guest_album_into_sorted_albums,
  is_guest_album,
  is_library_change_that_takes_in_guest_album,
  is_same_guest_album,
  shows_not_in_library_mark,
  type GuestAlbum,
} from "./guest_album";
import type { SavedAlbum } from "./saved_album";

function create_spotify_player_album(spotify_album_id: string): SpotifyPlayerAlbum {
  return {
    id: spotify_album_id,
    uri: `spotify:album:${spotify_album_id}`,
    name: "Album",
    release_date: "1997-03-10",
    artists: [{ name: "Artist A" }, { name: "Artist B" }],
    images: [],
    total_tracks: 12,
  };
}

const player_album = create_spotify_player_album("a1");

function albums(...spotify_album_ids: string[]): SavedAlbum[] {
  return spotify_album_ids.map((spotify_album_id) => ({
    spotify_album_id,
    spotify_album_uri: `spotify:album:${spotify_album_id}`,
    album_name: `Album ${spotify_album_id}`,
    artist_names: "Artist",
    release_year: 2000,
    added_at: "2024-01-01T00:00:00Z",
    cover_image_url: null,
    cover_dominant_colour: null,
    album_tracks: null,
    album_track_count: null,
  }));
}

function guest(spotify_album_id: string, guest_album_overrides: Partial<GuestAlbum> = {}): GuestAlbum {
  return {
    ...convert_spotify_player_album_to_guest_album(create_spotify_player_album(spotify_album_id)),
    ...guest_album_overrides,
  };
}

function library_album(spotify_album_id: string): SavedAlbum {
  return albums(spotify_album_id)[0];
}

function ids(saved_albums: readonly SavedAlbum[]): string[] {
  return saved_albums.map((saved_album) => saved_album.spotify_album_id);
}

describe("guest_album", () => {
  it("guest_goes_to_the_middle_index", () => {
    expect(ids(insert_guest_album_into_sorted_albums(albums("a", "b", "c", "d", "e"), guest("g")))).toEqual([
      "a",
      "b",
      "g",
      "c",
      "d",
      "e",
    ]);
    expect(ids(insert_guest_album_into_sorted_albums(albums("a", "b", "c", "d"), guest("g")))).toEqual([
      "a",
      "b",
      "g",
      "c",
      "d",
    ]);
    expect(ids(insert_guest_album_into_sorted_albums([], guest("g")))).toEqual(["g"]);
  });

  it("no_guest_returns_the_same_list", () => {
    const sorted_saved_albums = albums("a", "b");
    expect(insert_guest_album_into_sorted_albums(sorted_saved_albums, null)).toBe(sorted_saved_albums);
  });

  it("list_that_holds_the_guest_album_returns_the_same_list", () => {
    const sorted_saved_albums = albums("a", "g", "b");
    expect(insert_guest_album_into_sorted_albums(sorted_saved_albums, guest("g"))).toBe(sorted_saved_albums);
  });

  it("player_album_becomes_a_guest_with_its_track_count", () => {
    expect(convert_spotify_player_album_to_guest_album(player_album)).toMatchObject({
      spotify_album_id: "a1",
      album_name: "Album",
      artist_names: "Artist A, Artist B",
      release_year: 1997,
      album_tracks: null,
      album_track_count: 12,
      cover_dominant_colour: null,
      is_guest_album: true,
      guest_cover_cached: false,
    });
  });

  it("only_a_guest_is_a_guest_album", () => {
    expect(is_guest_album(guest("g"))).toBe(true);
    expect(is_guest_album(albums("a")[0])).toBe(false);
  });

  it("guests_with_equal_fields_are_the_same_guest", () => {
    expect(is_same_guest_album(guest("g"), guest("g"))).toBe(true);
    expect(is_same_guest_album(null, null)).toBe(true);
    expect(is_same_guest_album(guest("g"), guest("h"))).toBe(false);
    expect(is_same_guest_album(guest("g"), null)).toBe(false);
    expect(is_same_guest_album(guest("g"), { ...guest("g"), guest_cover_cached: true })).toBe(false);
  });

  it("mark_shows_for_a_guest_unless_the_user_saved_it", () => {
    expect(shows_not_in_library_mark(guest("g", { saved_in_spotify_library_since_sync: null }))).toBe(true);
    expect(shows_not_in_library_mark(guest("g", { saved_in_spotify_library_since_sync: false }))).toBe(true);
    expect(shows_not_in_library_mark(guest("g", { saved_in_spotify_library_since_sync: true }))).toBe(false);
    expect(shows_not_in_library_mark(library_album("a"))).toBe(false);
  });
});

describe("is_library_change_that_takes_in_guest_album", () => {
  const guest_album = convert_spotify_player_album_to_guest_album(create_spotify_player_album("g"));

  it("is_true_when_the_next_library_adds_only_the_guest_album", () => {
    expect(is_library_change_that_takes_in_guest_album(albums("a", "b"), albums("g", "a", "b"), guest_album)).toBe(true);
  });

  it("is_false_when_the_next_library_also_adds_or_removes_another_album", () => {
    expect(is_library_change_that_takes_in_guest_album(albums("a", "b"), albums("g", "c", "a", "b"), guest_album)).toBe(false);
    expect(is_library_change_that_takes_in_guest_album(albums("a", "b"), albums("g", "a"), guest_album)).toBe(false);
  });

  it("is_false_without_a_guest_or_when_the_previous_library_held_the_guest_album", () => {
    expect(is_library_change_that_takes_in_guest_album(albums("a"), albums("g", "a"), null)).toBe(false);
    expect(is_library_change_that_takes_in_guest_album(albums("g", "a"), albums("g", "a"), guest_album)).toBe(false);
  });
});
