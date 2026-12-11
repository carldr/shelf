import { describe, expect, it } from "vitest";
import type { SavedAlbum } from "../library/saved_album";
import {
  carry_album_index_values_into_next_album_list,
  compute_scroll_x_after_album_list_change,
  find_album_index_in_next_album_list,
} from "./shelf_album_list_change";
import { compute_scroll_x_centring_album, type ShelfGeometry } from "./shelf_layout";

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

  it("album_that_left_gives_its_place_to_the_album_after_it_when_albums_before_it_also_left", () => {
    const previous_albums = albums("a", "b", "c", "d", "e");
    expect(find_album_index_in_next_album_list(previous_albums, 2, album_indexes_by_spotify_album_id(albums("b", "d", "e")))).toBe(1);
  });

  it("album_that_left_gives_its_place_to_the_album_after_it_when_albums_before_it_joined", () => {
    const previous_albums = albums("a", "b", "c", "d");
    expect(
      find_album_index_in_next_album_list(previous_albums, 2, album_indexes_by_spotify_album_id(albums("x", "y", "a", "b", "d"))),
    ).toBe(4);
  });

  it("empty_next_list_gives_index_zero", () => {
    expect(find_album_index_in_next_album_list(albums("g"), 0, new Map())).toBe(0);
  });
});

describe("carry_album_index_values_into_next_album_list", () => {
  it("album_still_in_the_list_keeps_its_value_at_its_new_index", () => {
    const next_values = carry_album_index_values_into_next_album_list(
      albums("a", "b", "c", "d"),
      new Map([[3, 1]]),
      album_indexes_by_spotify_album_id(albums("a", "b", "g", "c", "d")),
    );
    expect([...next_values]).toEqual([[4, 1]]);
  });

  it("new_guest_takes_the_open_amount_of_the_guest_it_replaces", () => {
    const next_values = carry_album_index_values_into_next_album_list(
      albums("a", "g", "b"),
      new Map([[1, 1]]),
      album_indexes_by_spotify_album_id(albums("a", "h", "b")),
    );
    expect([...next_values]).toEqual([[1, 1]]);
  });

  it("album_with_its_own_value_keeps_it_over_one_that_left", () => {
    const next_values = carry_album_index_values_into_next_album_list(
      albums("a", "g", "b"),
      new Map([
        [1, 0.4],
        [2, 0.9],
      ]),
      album_indexes_by_spotify_album_id(albums("a", "b")),
    );
    expect([...next_values]).toEqual([[1, 0.9]]);
  });

  it("empty_next_list_holds_no_values", () => {
    const next_values = carry_album_index_values_into_next_album_list(albums("g"), new Map([[0, 1]]), new Map());
    expect(next_values.size).toBe(0);
  });
});

describe("compute_scroll_x_after_album_list_change", () => {
  const shelf_geometry: ShelfGeometry = { spine_width: 10, cover_size: 120, edge_padding: 12 };
  const view_width = 400;
  const previous = albums("a", "b", "c", "d");
  const next_indexes = album_indexes_by_spotify_album_id(albums("a", "b", "g", "c", "d"));

  it("album_after_the_guest_index_moves_one_spine", () => {
    expect(
      compute_scroll_x_after_album_list_change(
        compute_scroll_x_centring_album(3, view_width, shelf_geometry),
        previous,
        next_indexes,
        view_width,
        shelf_geometry,
      ),
    ).toBe(compute_scroll_x_centring_album(4, view_width, shelf_geometry));
  });

  it("album_before_the_guest_index_does_not_move", () => {
    const scroll_x = compute_scroll_x_centring_album(1, view_width, shelf_geometry) + 3;
    expect(compute_scroll_x_after_album_list_change(scroll_x, previous, next_indexes, view_width, shelf_geometry)).toBe(
      scroll_x,
    );
  });

  it("scroll_position_and_target_each_shift_by_their_own_album", () => {
    // The shelf eases from "b" towards "d": the eased position does not move, the target moves one spine.
    const eased_scroll_x = compute_scroll_x_centring_album(1, view_width, shelf_geometry);
    const scroll_target_x = compute_scroll_x_centring_album(3, view_width, shelf_geometry);
    expect(
      compute_scroll_x_after_album_list_change(eased_scroll_x, previous, next_indexes, view_width, shelf_geometry),
    ).toBe(eased_scroll_x);
    expect(
      compute_scroll_x_after_album_list_change(scroll_target_x, previous, next_indexes, view_width, shelf_geometry),
    ).toBe(scroll_target_x + shelf_geometry.spine_width);
  });
});
