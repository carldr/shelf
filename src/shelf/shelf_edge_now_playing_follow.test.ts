import { describe, expect, it } from "vitest";
import { should_edge_shelf_follow_now_playing_album } from "./shelf_edge_now_playing_follow";

describe("should_edge_shelf_follow_now_playing_album", () => {
  it("follows_new_album_without_touch", () => {
    expect(should_edge_shelf_follow_now_playing_album("album_1", "album_2", null, 1_000)).toBe(true);
  });

  it("does_not_follow_same_album", () => {
    expect(should_edge_shelf_follow_now_playing_album("album_1", "album_1", null, 1_000)).toBe(false);
  });

  it("does_not_follow_within_30_seconds_of_a_touch", () => {
    expect(should_edge_shelf_follow_now_playing_album("album_1", "album_2", 0, 29_999)).toBe(false);
  });

  it("follows_30_seconds_after_a_touch", () => {
    expect(should_edge_shelf_follow_now_playing_album("album_1", "album_2", 0, 30_000)).toBe(true);
  });

  it("does_not_follow_null_album", () => {
    expect(should_edge_shelf_follow_now_playing_album("album_1", null, null, 1_000)).toBe(false);
  });
});
