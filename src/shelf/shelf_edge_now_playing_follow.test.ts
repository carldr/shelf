import { describe, expect, it } from "vitest";
import type { SpotifyNowPlayingTrack } from "../spotify/spotify_now_playing_poller";
import { ShelfEdgeNowPlayingAlbumFollower, should_shelf_edge_follow_now_playing_album } from "./shelf_edge_now_playing_follow";

describe("should_shelf_edge_follow_now_playing_album", () => {
  it("follows_new_album_without_touch", () => {
    expect(should_shelf_edge_follow_now_playing_album("album_1", "album_2", null, 1_000)).toBe(true);
  });

  it("does_not_follow_same_album", () => {
    expect(should_shelf_edge_follow_now_playing_album("album_1", "album_1", null, 1_000)).toBe(false);
  });

  it("does_not_follow_within_30_seconds_of_a_touch", () => {
    expect(should_shelf_edge_follow_now_playing_album("album_1", "album_2", 0, 29_999)).toBe(false);
  });

  it("follows_30_seconds_after_a_touch", () => {
    expect(should_shelf_edge_follow_now_playing_album("album_1", "album_2", 0, 30_000)).toBe(true);
  });

  it("does_not_follow_null_album", () => {
    expect(should_shelf_edge_follow_now_playing_album("album_1", null, null, 1_000)).toBe(false);
  });
});

function create_now_playing_track(spotify_album_id: string, is_playing: boolean): SpotifyNowPlayingTrack {
  return { spotify_album_id, spotify_track_id: `${spotify_album_id}_track_1`, is_playing };
}

describe("ShelfEdgeNowPlayingAlbumFollower", () => {
  it("paused_new_album_does_not_follow", () => {
    const shelf_edge_now_playing_album_follower = new ShelfEdgeNowPlayingAlbumFollower();
    expect(shelf_edge_now_playing_album_follower.album_to_follow(create_now_playing_track("album_1", true), null, 1_000)).toBe(
      "album_1",
    );
    expect(
      shelf_edge_now_playing_album_follower.album_to_follow(create_now_playing_track("album_2", false), null, 2_000),
    ).toBeNull();
  });

  it("resume_of_the_same_album_does_not_follow", () => {
    const shelf_edge_now_playing_album_follower = new ShelfEdgeNowPlayingAlbumFollower();
    shelf_edge_now_playing_album_follower.album_to_follow(create_now_playing_track("album_1", true), null, 1_000);
    expect(
      shelf_edge_now_playing_album_follower.album_to_follow(create_now_playing_track("album_1", false), null, 2_000),
    ).toBeNull();
    expect(shelf_edge_now_playing_album_follower.album_to_follow(null, null, 3_000)).toBeNull();
    expect(
      shelf_edge_now_playing_album_follower.album_to_follow(create_now_playing_track("album_1", true), null, 4_000),
    ).toBeNull();
  });

  it("new_album_playing_after_a_pause_of_another_follows", () => {
    const shelf_edge_now_playing_album_follower = new ShelfEdgeNowPlayingAlbumFollower();
    shelf_edge_now_playing_album_follower.album_to_follow(create_now_playing_track("album_1", true), null, 1_000);
    shelf_edge_now_playing_album_follower.album_to_follow(create_now_playing_track("album_1", false), null, 2_000);
    expect(shelf_edge_now_playing_album_follower.album_to_follow(create_now_playing_track("album_2", true), null, 3_000)).toBe(
      "album_2",
    );
  });
});
