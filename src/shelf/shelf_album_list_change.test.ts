import { describe, expect, it } from "vitest";
import type { SavedAlbum } from "../library/saved_album";
import { find_album_index_in_next_album_list } from "./shelf_album_list_change";

function albums(...spotify_album_ids: string[]): SavedAlbum[] {
  return spotify_album_ids.map((spotify_album_id) => ({ spotify_album_id }) as SavedAlbum);
}

function album_indexes_by_spotify_album_id(saved_albums: readonly SavedAlbum[]): Map<string, number> {
  return new Map(saved_albums.map((saved_album, album_index) => [saved_album.spotify_album_id, album_index]));
}

describe("find_album_index_in_next_album_list", () => {
  const previous = albums("a", "b", "c", "d");
  const next_indexes = album_indexes_by_spotify_album_id(albums("a", "b", "g", "c", "d"));

  it("album_after_the_guest_index_keeps_its_place_on_screen", () => {
    expect(find_album_index_in_next_album_list(previous, 3, next_indexes)).toBe(4);
  });

  it("album_before_the_guest_index_keeps_its_index", () => {
    expect(find_album_index_in_next_album_list(previous, 0, next_indexes)).toBe(0);
  });

  it("guest_that_left_keeps_the_index_within_the_list", () => {
    expect(
      find_album_index_in_next_album_list(
        albums("a", "g", "b"),
        1,
        new Map([
          ["a", 0],
          ["b", 1],
        ]),
      ),
    ).toBe(1);
    expect(find_album_index_in_next_album_list(albums("a", "b", "g"), 2, new Map([["a", 0], ["b", 1]]))).toBe(1);
  });

  it("empty_next_list_gives_index_zero", () => {
    expect(find_album_index_in_next_album_list(albums("g"), 0, new Map())).toBe(0);
  });
});
