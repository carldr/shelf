import { describe, expect, it } from "vitest";
import { SHELF_EDGE_RETURN_TO_NOW_PLAYING_AFTER_MS, ShelfEdgeNowPlayingAlbumFollower } from "./shelf_edge_now_playing_follow";
import type { SpotifyNowPlayingTrack } from "../spotify/spotify_now_playing_poller";

function track(spotify_album_id: string, is_playing = true): SpotifyNowPlayingTrack {
  return { spotify_album_id, spotify_track_id: `${spotify_album_id}_track`, is_playing };
}

describe("ShelfEdgeNowPlayingAlbumFollower while following", () => {
  it("new_playing_album_is_followed", () => {
    const follower = new ShelfEdgeNowPlayingAlbumFollower();
    expect(follower.album_to_follow(track("album_1"))).toBe("album_1");
    expect(follower.album_to_follow(track("album_2"))).toBe("album_2");
  });

  it("another_track_of_the_same_album_is_not_followed", () => {
    const follower = new ShelfEdgeNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"));
    expect(follower.album_to_follow(track("album_1"))).toBeNull();
  });

  it("paused_new_album_is_not_followed", () => {
    const follower = new ShelfEdgeNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"));
    expect(follower.album_to_follow(track("album_2", false))).toBeNull();
  });

  it("resume_of_the_same_album_is_not_followed", () => {
    const follower = new ShelfEdgeNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"));
    follower.album_to_follow(track("album_1", false));
    follower.album_to_follow(null);
    expect(follower.album_to_follow(track("album_1"))).toBeNull();
  });

  it("new_album_playing_after_a_pause_of_another_is_followed", () => {
    const follower = new ShelfEdgeNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"));
    follower.album_to_follow(track("album_1", false));
    expect(follower.album_to_follow(track("album_2"))).toBe("album_2");
  });
});

describe("ShelfEdgeNowPlayingAlbumFollower while browsing", () => {
  it("album_change_while_browsing_is_not_followed", () => {
    const follower = new ShelfEdgeNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"));
    follower.note_interaction(1_000);
    expect(follower.album_to_follow(track("album_2"))).toBeNull();
  });

  it("return_before_30_seconds_does_nothing", () => {
    const follower = new ShelfEdgeNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"));
    follower.note_interaction(1_000);
    expect(follower.album_to_return_to(1_000 + SHELF_EDGE_RETURN_TO_NOW_PLAYING_AFTER_MS - 1)).toBeNull();
  });

  it("return_30_seconds_after_the_last_interaction_goes_to_the_current_album", () => {
    const follower = new ShelfEdgeNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"));
    follower.note_interaction(1_000);
    follower.album_to_follow(track("album_2"));
    expect(follower.album_to_return_to(1_000 + SHELF_EDGE_RETURN_TO_NOW_PLAYING_AFTER_MS)).toBe("album_2");
  });

  it("a_later_interaction_restarts_the_30_seconds", () => {
    const follower = new ShelfEdgeNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"));
    follower.note_interaction(1_000);
    follower.note_interaction(20_000);
    expect(follower.album_to_return_to(1_000 + SHELF_EDGE_RETURN_TO_NOW_PLAYING_AFTER_MS)).toBeNull();
    expect(follower.album_to_return_to(20_000 + SHELF_EDGE_RETURN_TO_NOW_PLAYING_AFTER_MS)).toBe("album_1");
  });

  it("return_goes_to_a_paused_album", () => {
    const follower = new ShelfEdgeNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"));
    follower.note_interaction(1_000);
    follower.album_to_follow(track("album_2", false));
    expect(follower.album_to_return_to(1_000 + SHELF_EDGE_RETURN_TO_NOW_PLAYING_AFTER_MS)).toBe("album_2");
  });

  it("return_without_a_track_stays_and_resumes_following", () => {
    const follower = new ShelfEdgeNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"));
    follower.note_interaction(1_000);
    follower.album_to_follow(null);
    expect(follower.album_to_return_to(1_000 + SHELF_EDGE_RETURN_TO_NOW_PLAYING_AFTER_MS)).toBeNull();
    expect(follower.album_to_follow(track("album_2"))).toBe("album_2");
  });

  it("return_happens_once", () => {
    const follower = new ShelfEdgeNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"));
    follower.note_interaction(1_000);
    expect(follower.album_to_return_to(40_000)).toBe("album_1");
    expect(follower.album_to_return_to(80_000)).toBeNull();
  });

  it("after_the_return_a_resume_of_the_returned_album_is_not_followed_again", () => {
    const follower = new ShelfEdgeNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"));
    follower.note_interaction(1_000);
    follower.album_to_follow(track("album_2", false));
    follower.album_to_return_to(40_000);
    expect(follower.album_to_follow(track("album_2"))).toBeNull();
  });
});
