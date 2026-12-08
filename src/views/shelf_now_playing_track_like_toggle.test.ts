import { describe, expect, it } from "vitest";
import { ShelfNowPlayingTrackLikeToggle } from "./shelf_now_playing_track_like_toggle";

describe("ShelfNowPlayingTrackLikeToggle", () => {
  it("pending_change_shows_at_once", () => {
    const like_toggle = new ShelfNowPlayingTrackLikeToggle();
    like_toggle.start_change("spotify:track:t1", true);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(true);
  });
  it("broadcast_during_a_pending_change_does_not_move_the_heart", () => {
    const like_toggle = new ShelfNowPlayingTrackLikeToggle();
    like_toggle.start_change("spotify:track:t1", true);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(true);
  });
  it("refused_change_shows_the_broadcast_state_again", () => {
    const like_toggle = new ShelfNowPlayingTrackLikeToggle();
    const change_number = like_toggle.start_change("spotify:track:t1", true);
    like_toggle.finish_change(change_number, false);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(false);
  });
  it("second_tap_before_the_answer_wins", () => {
    const like_toggle = new ShelfNowPlayingTrackLikeToggle();
    const first_change = like_toggle.start_change("spotify:track:t1", true);
    like_toggle.start_change("spotify:track:t1", false);
    like_toggle.finish_change(first_change, false);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", true)).toBe(false);
  });
  it("pending_change_of_another_track_does_not_apply", () => {
    const like_toggle = new ShelfNowPlayingTrackLikeToggle();
    like_toggle.start_change("spotify:track:t1", true);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t2", false)).toBe(false);
  });
  it("succeeded_change_gives_way_to_the_broadcast_state", () => {
    const like_toggle = new ShelfNowPlayingTrackLikeToggle();
    const change_number = like_toggle.start_change("spotify:track:t1", true);
    like_toggle.finish_change(change_number, true);
    like_toggle.apply_broadcast_track_in_liked_songs("spotify:track:t1", true);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", true)).toBe(true);
  });
  it("succeeded_change_stays_until_a_broadcast_shows_it_when_the_reply_comes_first", () => {
    const like_toggle = new ShelfNowPlayingTrackLikeToggle();
    const change_number = like_toggle.start_change("spotify:track:t1", true);
    like_toggle.finish_change(change_number, true);
    like_toggle.apply_broadcast_track_in_liked_songs("spotify:track:t1", false);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(true);
    like_toggle.apply_broadcast_track_in_liked_songs("spotify:track:t1", true);
    // The change ended with that broadcast, so an unlike in another app reaches the heart.
    like_toggle.apply_broadcast_track_in_liked_songs("spotify:track:t1", false);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(false);
  });
  it("succeeded_change_ends_at_the_reply_when_the_broadcast_comes_first", () => {
    const like_toggle = new ShelfNowPlayingTrackLikeToggle();
    const change_number = like_toggle.start_change("spotify:track:t1", true);
    like_toggle.apply_broadcast_track_in_liked_songs("spotify:track:t1", true);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", true)).toBe(true);
    like_toggle.finish_change(change_number, true);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(false);
  });
  it("shown_state_does_not_end_the_pending_change", () => {
    const like_toggle = new ShelfNowPlayingTrackLikeToggle();
    like_toggle.start_change("spotify:track:t1", true);
    like_toggle.shown_track_in_liked_songs("spotify:track:t2", false);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(true);
  });
  it("track_change_ends_the_pending_change", () => {
    const like_toggle = new ShelfNowPlayingTrackLikeToggle();
    like_toggle.start_change("spotify:track:t1", true);
    like_toggle.apply_broadcast_track_in_liked_songs("spotify:track:t2", false);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t2", false)).toBe(false);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(false);
  });
});
