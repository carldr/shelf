import { describe, expect, it } from "vitest";
import { ShelfNowPlayingTrackLikeToggle } from "./shelf_now_playing_track_like_toggle";

/** A toggle with fake timers. `run_pending_timeouts` runs the time limits that did not clear. */
function create_like_toggle_with_fake_timers() {
  const pending_timeouts = new Map<number, { callback: () => void; delay_ms: number }>();
  let next_timeout_handle = 1;
  let time_limit_reached_count = 0;
  const like_toggle = new ShelfNowPlayingTrackLikeToggle({
    set_timeout: (callback, delay_ms) => {
      const timeout_handle = next_timeout_handle++;
      pending_timeouts.set(timeout_handle, { callback, delay_ms });
      return timeout_handle as unknown as ReturnType<typeof setTimeout>;
    },
    clear_timeout: (timeout_handle) => pending_timeouts.delete(timeout_handle as unknown as number),
    on_change_time_limit_reached: () => (time_limit_reached_count += 1),
  });
  return {
    like_toggle,
    pending_timeouts,
    time_limit_reached_count: () => time_limit_reached_count,
    run_pending_timeouts: () => {
      const timeouts_to_run = [...pending_timeouts.values()];
      pending_timeouts.clear();
      timeouts_to_run.forEach((pending_timeout) => pending_timeout.callback());
    },
  };
}

describe("ShelfNowPlayingTrackLikeToggle", () => {
  it("a_running_change_shows_the_spinner_and_keeps_the_old_state_until_the_answer", () => {
    const { like_toggle } = create_like_toggle_with_fake_timers();
    like_toggle.start_change("spotify:track:t1", true);
    expect(like_toggle.is_change_running("spotify:track:t1")).toBe(true);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(false);
  });

  it("a_tap_while_the_spinner_shows_starts_no_change", () => {
    const { like_toggle } = create_like_toggle_with_fake_timers();
    const first_change = like_toggle.start_change("spotify:track:t1", true);
    expect(like_toggle.start_change("spotify:track:t1", true)).toBeNull();
    like_toggle.finish_change(first_change!, true);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(true);
  });

  it("a_refused_change_shows_the_old_state", () => {
    const { like_toggle } = create_like_toggle_with_fake_timers();
    const change_number = like_toggle.start_change("spotify:track:t1", true)!;
    like_toggle.finish_change(change_number, false);
    expect(like_toggle.is_change_running("spotify:track:t1")).toBe(false);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(false);
  });

  it("a_change_without_an_answer_shows_the_old_state_after_30_seconds_and_ignores_a_late_answer", () => {
    const fakes = create_like_toggle_with_fake_timers();
    const change_number = fakes.like_toggle.start_change("spotify:track:t1", true)!;
    expect([...fakes.pending_timeouts.values()].map((pending_timeout) => pending_timeout.delay_ms)).toEqual([30_000]);
    fakes.run_pending_timeouts();
    expect(fakes.time_limit_reached_count()).toBe(1);
    expect(fakes.like_toggle.is_change_running("spotify:track:t1")).toBe(false);
    fakes.like_toggle.finish_change(change_number, true);
    expect(fakes.like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(false);
  });

  it("an_answer_clears_the_time_limit", () => {
    const fakes = create_like_toggle_with_fake_timers();
    const change_number = fakes.like_toggle.start_change("spotify:track:t1", true)!;
    fakes.like_toggle.finish_change(change_number, true);
    expect(fakes.pending_timeouts.size).toBe(0);
  });

  it("a_running_change_of_another_track_does_not_apply", () => {
    const { like_toggle } = create_like_toggle_with_fake_timers();
    like_toggle.start_change("spotify:track:t1", true);
    expect(like_toggle.is_change_running("spotify:track:t2")).toBe(false);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t2", false)).toBe(false);
  });

  it("a_succeeded_change_gives_way_to_the_broadcast_state", () => {
    const { like_toggle } = create_like_toggle_with_fake_timers();
    const change_number = like_toggle.start_change("spotify:track:t1", true)!;
    like_toggle.finish_change(change_number, true);
    like_toggle.apply_broadcast_track_in_liked_songs("spotify:track:t1", true);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", true)).toBe(true);
  });

  it("a_succeeded_change_stays_until_a_broadcast_shows_it_when_the_reply_comes_first", () => {
    const { like_toggle } = create_like_toggle_with_fake_timers();
    const change_number = like_toggle.start_change("spotify:track:t1", true)!;
    like_toggle.finish_change(change_number, true);
    expect(like_toggle.is_change_running("spotify:track:t1")).toBe(false);
    like_toggle.apply_broadcast_track_in_liked_songs("spotify:track:t1", false);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(true);
    like_toggle.apply_broadcast_track_in_liked_songs("spotify:track:t1", true);
    // The change ended with that broadcast, so an unlike in another app reaches the heart.
    like_toggle.apply_broadcast_track_in_liked_songs("spotify:track:t1", false);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(false);
  });

  it("a_succeeded_change_ends_at_the_reply_when_the_broadcast_comes_first", () => {
    const { like_toggle } = create_like_toggle_with_fake_timers();
    const change_number = like_toggle.start_change("spotify:track:t1", true)!;
    like_toggle.apply_broadcast_track_in_liked_songs("spotify:track:t1", true);
    expect(like_toggle.is_change_running("spotify:track:t1")).toBe(true);
    like_toggle.finish_change(change_number, true);
    expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(false);
  });

  it("a_track_change_ends_the_running_change_so_the_new_track_shows_its_own_state", () => {
    const fakes = create_like_toggle_with_fake_timers();
    fakes.like_toggle.start_change("spotify:track:t1", true);
    fakes.like_toggle.apply_broadcast_track_in_liked_songs("spotify:track:t2", true);
    expect(fakes.like_toggle.is_change_running("spotify:track:t2")).toBe(false);
    expect(fakes.like_toggle.shown_track_in_liked_songs("spotify:track:t2", true)).toBe(true);
    expect(fakes.like_toggle.is_change_running("spotify:track:t1")).toBe(false);
    expect(fakes.pending_timeouts.size).toBe(0);
  });
});
