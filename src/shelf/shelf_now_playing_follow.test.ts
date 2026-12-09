import { describe, expect, it } from "vitest";
import {
  SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS,
  ShelfNowPlayingAlbumFollower,
  ShelfNowPlayingFollowController,
} from "./shelf_now_playing_follow";
import type { SpotifyNowPlayingTrack } from "../spotify/spotify_now_playing_poller";

function track(spotify_album_id: string, is_playing = true): SpotifyNowPlayingTrack {
  return {
    spotify_album_id,
    spotify_track_id: `${spotify_album_id}_track`,
    spotify_track_uri: `spotify:track:${spotify_album_id}_track`,
    track_name: `Track of ${spotify_album_id}`,
    track_artist_names: "Artist",
    track_duration_ms: 200_000,
    track_progress_ms: 0,
    track_progress_read_at_ms: 0,
    is_playing,
    spotify_player_album: {
      id: spotify_album_id,
      uri: `spotify:album:${spotify_album_id}`,
      name: `Album ${spotify_album_id}`,
      release_date: "2001",
      artists: [{ name: "Artist" }],
      images: [],
      total_tracks: 10,
    },
  };
}

describe("ShelfNowPlayingAlbumFollower while following", () => {
  it("new_playing_album_is_followed", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    expect(follower.album_to_follow(track("album_1"), null)).toBe("album_1");
    expect(follower.album_to_follow(track("album_2"), null)).toBe("album_2");
  });

  it("another_track_of_the_same_album_is_not_followed", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"), null);
    expect(follower.album_to_follow(track("album_1"), null)).toBeNull();
  });

  it("paused_new_album_is_not_followed", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"), null);
    expect(follower.album_to_follow(track("album_2", false), null)).toBeNull();
  });

  it("resume_of_the_same_album_is_not_followed", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"), null);
    follower.album_to_follow(track("album_1", false), null);
    follower.album_to_follow(null, null);
    expect(follower.album_to_follow(track("album_1"), null)).toBeNull();
  });

  it("new_album_playing_after_a_pause_of_another_is_followed", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"), null);
    follower.album_to_follow(track("album_1", false), null);
    expect(follower.album_to_follow(track("album_2"), null)).toBe("album_2");
  });
});

describe("ShelfNowPlayingAlbumFollower while browsing", () => {
  it("album_change_while_browsing_is_not_followed", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"), null);
    follower.note_interaction(1_000);
    expect(follower.album_to_follow(track("album_2"), null)).toBeNull();
  });

  it("return_before_30_seconds_does_nothing", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"), null);
    follower.note_interaction(1_000);
    expect(follower.album_to_return_to(1_000 + SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS - 1)).toBeNull();
  });

  it("return_30_seconds_after_the_last_interaction_goes_to_the_current_album", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"), null);
    follower.note_interaction(1_000);
    follower.album_to_follow(track("album_2"), null);
    expect(follower.album_to_return_to(1_000 + SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS)).toBe("album_2");
  });

  it("a_later_interaction_restarts_the_30_seconds", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"), null);
    follower.note_interaction(1_000);
    follower.note_interaction(20_000);
    expect(follower.album_to_return_to(1_000 + SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS)).toBeNull();
    expect(follower.album_to_return_to(20_000 + SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS)).toBe("album_1");
  });

  it("return_goes_to_a_paused_album", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"), null);
    follower.note_interaction(1_000);
    follower.album_to_follow(track("album_2", false), null);
    expect(follower.album_to_return_to(1_000 + SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS)).toBe("album_2");
  });

  it("return_without_a_track_stays_and_resumes_following", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"), null);
    follower.note_interaction(1_000);
    follower.album_to_follow(null, null);
    expect(follower.album_to_return_to(1_000 + SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS)).toBeNull();
    expect(follower.album_to_follow(track("album_2"), null)).toBe("album_2");
  });

  it("return_without_a_track_goes_to_the_album_of_the_resumable_paused_track", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"), null);
    follower.note_interaction(1_000);
    follower.album_to_follow(null, "album_2");
    expect(follower.album_to_return_to(1_000 + SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS)).toBe("album_2");
  });

  it("current_track_wins_over_the_resumable_paused_track_for_the_return", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.note_interaction(1_000);
    follower.album_to_follow(track("album_1", false), "album_2");
    expect(follower.album_to_return_to(1_000 + SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS)).toBe("album_1");
  });

  it("return_happens_once", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"), null);
    follower.note_interaction(1_000);
    expect(follower.album_to_return_to(40_000)).toBe("album_1");
    expect(follower.album_to_return_to(80_000)).toBeNull();
  });

  it("after_the_return_a_resume_of_the_returned_album_is_not_followed_again", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"), null);
    follower.note_interaction(1_000);
    follower.album_to_follow(track("album_2", false), null);
    follower.album_to_return_to(40_000);
    expect(follower.album_to_follow(track("album_2"), null)).toBeNull();
  });
});

describe("ShelfNowPlayingAlbumFollower start_following", () => {
  it("start_following_ends_browsing_and_does_not_follow_a_resume_of_that_album", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.note_interaction(1_000);
    follower.start_following("album_1");
    expect(follower.is_following()).toBe(true);
    expect(follower.album_to_follow(track("album_1"), null)).toBeNull();
    expect(follower.album_to_follow(track("album_2"), null)).toBe("album_2");
  });

  it("start_following_without_an_album_follows_the_next_playing_album", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.album_to_follow(track("album_1"), null);
    follower.start_following(null);
    expect(follower.album_to_follow(track("album_1"), null)).toBe("album_1");
  });

  it("forget_failed_play_makes_the_real_current_album_current_again", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    expect(follower.album_to_follow(track("album_y"), null)).toBe("album_y");
    follower.start_following("failed_album_x");
    follower.forget_failed_play("album_y");
    expect(follower.is_following()).toBe(true);
    // A later poll of the album that plays all along is no new album.
    expect(follower.album_to_follow(track("album_y"), null)).toBeNull();
    follower.note_interaction(1_000);
    expect(follower.album_to_return_to(1_000 + SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS)).toBe("album_y");
  });

  it("forget_failed_play_without_a_current_album_returns_nowhere", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.start_following("failed_album_x");
    follower.forget_failed_play(null);
    follower.note_interaction(1_000);
    expect(follower.album_to_return_to(1_000 + SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS)).toBeNull();
  });

  it("browsing_after_start_following_returns_to_that_album", () => {
    const follower = new ShelfNowPlayingAlbumFollower();
    follower.start_following("album_1");
    follower.note_interaction(1_000);
    expect(follower.is_following()).toBe(false);
    expect(follower.album_to_return_to(1_000 + SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS)).toBe("album_1");
  });
});

/** A controller with a fake clock and fake timers. `timers` records each timer that the controller starts. */
function create_follow_controller_with_fakes() {
  const fake_clock = { now_ms: 0 };
  const timers: { callback: () => void; delay_ms: number; cleared: boolean }[] = [];
  const brought_album_ids: string[] = [];
  let close_shelf_settings_panel_count = 0;
  const controller = new ShelfNowPlayingFollowController({
    now_ms: () => fake_clock.now_ms,
    set_timeout: (callback, delay_ms) => {
      timers.push({ callback, delay_ms, cleared: false });
      return (timers.length - 1) as unknown as ReturnType<typeof setTimeout>;
    },
    clear_timeout: (timeout_handle) => {
      const timer = timers[timeout_handle as unknown as number];
      if (timer) {
        timer.cleared = true;
      }
    },
    bring_album_to_middle_and_open: (spotify_album_id) => brought_album_ids.push(spotify_album_id),
    close_shelf_settings_panel: () => (close_shelf_settings_panel_count += 1),
  });
  return {
    controller,
    fake_clock,
    timers,
    brought_album_ids,
    get_close_shelf_settings_panel_count: () => close_shelf_settings_panel_count,
  };
}

describe("ShelfNowPlayingFollowController", () => {
  it("browse_interaction_returns_to_the_current_album_after_30_seconds", () => {
    const { controller, fake_clock, timers, brought_album_ids, get_close_shelf_settings_panel_count } =
      create_follow_controller_with_fakes();
    controller.apply_now_playing_track(track("album_1"), null);
    fake_clock.now_ms = 1_000;
    controller.note_browse_interaction();
    controller.apply_now_playing_track(track("album_2"), null);
    fake_clock.now_ms = 31_000;
    timers.at(-1)!.callback();
    expect(brought_album_ids).toEqual(["album_1", "album_2"]);
    expect(get_close_shelf_settings_panel_count()).toBe(1);
    expect(timers.at(-1)!.delay_ms).toBe(SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS);
  });

  it("forget_failed_play_keeps_the_shelf_on_the_failed_album_and_returns_to_the_playing_album_30_seconds_later", () => {
    const { controller, fake_clock, timers, brought_album_ids } = create_follow_controller_with_fakes();
    controller.apply_now_playing_track(track("album_y"), null);
    fake_clock.now_ms = 1_000;
    controller.start_following("failed_album_x");
    controller.forget_failed_play("album_y");
    controller.apply_now_playing_track(track("album_y"), null);
    expect(brought_album_ids).toEqual(["album_y"]);
    expect(controller.is_following()).toBe(false);
    expect(timers.at(-1)!.delay_ms).toBe(SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS);
    fake_clock.now_ms = 31_000;
    timers.at(-1)!.callback();
    expect(brought_album_ids).toEqual(["album_y", "album_y"]);
    expect(controller.is_following()).toBe(true);
    controller.apply_now_playing_track(track("album_y"), null);
    expect(brought_album_ids).toEqual(["album_y", "album_y"]);
  });

  it("forget_failed_play_without_a_current_album_stays_and_follows_again_30_seconds_later", () => {
    const { controller, fake_clock, timers, brought_album_ids, get_close_shelf_settings_panel_count } =
      create_follow_controller_with_fakes();
    fake_clock.now_ms = 1_000;
    controller.start_following("failed_album_x");
    controller.forget_failed_play(null);
    fake_clock.now_ms = 31_000;
    timers.at(-1)!.callback();
    expect(brought_album_ids).toEqual([]);
    expect(get_close_shelf_settings_panel_count()).toBe(0);
    expect(controller.is_following()).toBe(true);
    controller.apply_now_playing_track(track("album_z"), null);
    expect(brought_album_ids).toEqual(["album_z"]);
  });

  it("each_browse_interaction_clears_the_previous_return_timer", () => {
    const { controller, timers } = create_follow_controller_with_fakes();
    controller.note_browse_interaction();
    controller.note_browse_interaction();
    expect(timers[0].cleared).toBe(true);
    expect(timers[1].cleared).toBe(false);
  });

  it("return_without_a_current_track_closes_nothing_and_brings_nothing", () => {
    const { controller, fake_clock, timers, brought_album_ids, get_close_shelf_settings_panel_count } =
      create_follow_controller_with_fakes();
    fake_clock.now_ms = 1_000;
    controller.note_browse_interaction();
    fake_clock.now_ms = 31_000;
    timers.at(-1)!.callback();
    expect(brought_album_ids).toEqual([]);
    expect(get_close_shelf_settings_panel_count()).toBe(0);
  });

  it("return_without_a_current_track_brings_the_album_of_the_resumable_paused_track", () => {
    const { controller, fake_clock, timers, brought_album_ids, get_close_shelf_settings_panel_count } =
      create_follow_controller_with_fakes();
    controller.apply_now_playing_track(null, "album_1");
    fake_clock.now_ms = 1_000;
    controller.note_browse_interaction();
    fake_clock.now_ms = 31_000;
    timers.at(-1)!.callback();
    expect(brought_album_ids).toEqual(["album_1"]);
    expect(get_close_shelf_settings_panel_count()).toBe(1);
  });

  it("new_album_while_browsing_brings_nothing", () => {
    const { controller, brought_album_ids } = create_follow_controller_with_fakes();
    controller.apply_now_playing_track(track("album_1"), null);
    controller.note_browse_interaction();
    controller.apply_now_playing_track(track("album_2"), null);
    expect(brought_album_ids).toEqual(["album_1"]);
  });

  it("start_following_clears_a_pending_return", () => {
    const { controller, timers } = create_follow_controller_with_fakes();
    controller.note_browse_interaction();
    controller.start_following("album_1");
    expect(timers[0].cleared).toBe(true);
    expect(controller.is_following()).toBe(true);
  });
});
