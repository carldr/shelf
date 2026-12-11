import { describe, expect, it } from "vitest";
import type { SavedAlbum } from "../library/saved_album";
import type { SettledOpenAlbum } from "./shelf_renderer";
import {
  is_settled_open_album_change_that_keeps_turned_album,
  shown_albums_hold_turned_album,
} from "./shelf_album_spin_turned_album_keeping";

function settled_open_album(spotify_album_id: string, cover_size = 200): SettledOpenAlbum {
  return {
    saved_album: { spotify_album_id } as SavedAlbum,
    cover_left_x: 100,
    cover_top_y: 10,
    cover_size,
    spine_width: 20,
    spine_label_font_size: 12,
  };
}

describe("is_settled_open_album_change_that_keeps_turned_album", () => {
  it("is_true_for_a_new_record_of_the_same_album_from_a_library_broadcast", () => {
    expect(is_settled_open_album_change_that_keeps_turned_album(settled_open_album("a"), settled_open_album("a"))).toBe(true);
  });

  it("is_false_for_another_album_another_cover_size_or_no_settled_album", () => {
    expect(is_settled_open_album_change_that_keeps_turned_album(settled_open_album("a"), settled_open_album("b"))).toBe(false);
    expect(is_settled_open_album_change_that_keeps_turned_album(settled_open_album("a"), settled_open_album("a", 300))).toBe(
      false,
    );
    expect(is_settled_open_album_change_that_keeps_turned_album(settled_open_album("a"), null)).toBe(false);
    expect(is_settled_open_album_change_that_keeps_turned_album(null, settled_open_album("a"))).toBe(false);
  });
});

describe("shown_albums_hold_turned_album", () => {
  it("is_true_only_when_the_list_holds_the_turned_album", () => {
    const shown_albums = [{ spotify_album_id: "a" }, { spotify_album_id: "b" }] as SavedAlbum[];
    expect(shown_albums_hold_turned_album(shown_albums, { spotify_album_id: "b" } as SavedAlbum)).toBe(true);
    expect(shown_albums_hold_turned_album(shown_albums, { spotify_album_id: "c" } as SavedAlbum)).toBe(false);
  });
});
