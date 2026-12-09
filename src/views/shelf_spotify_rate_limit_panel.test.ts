import { describe, expect, it } from "vitest";
import {
  describe_spotify_rate_limit_block,
  SHELF_SPOTIFY_RATE_LIMIT_PANEL_COUNTDOWN_INTERVAL_MS,
  ShelfSpotifyRateLimitPanelCountdown,
  type ShelfSpotifyRateLimitPanelTexts,
} from "./shelf_spotify_rate_limit_panel";

const RATE_LIMIT_EXPLANATION_TEXT =
  "Shelf sent Spotify too many requests. Shelf sends nothing until then, and tries again by itself.";
const QUOTA_EXCEEDED_EXPLANATION_TEXT =
  "Your Spotify developer account used up its request quota. Every app on that account shares it. " +
  "Shelf sends nothing until then, and tries again by itself.";

/** 14:04:20 local time. The panel shows it as 14:05. */
const RATE_LIMITED_UNTIL_MS = new Date(2026, 11, 9, 14, 4, 20).getTime();

describe("describe_spotify_rate_limit_block", () => {
  it("a_rate_limit_block_names_the_end_rounded_up_to_the_next_minute_and_the_minutes_left", () => {
    expect(
      describe_spotify_rate_limit_block(
        { rate_limited_until_ms: RATE_LIMITED_UNTIL_MS, quota_exceeded: false },
        RATE_LIMITED_UNTIL_MS - 32 * 60_000,
      ),
    ).toEqual({
      title_text: "Spotify has paused Shelf until 14:05",
      explanation_text: RATE_LIMIT_EXPLANATION_TEXT,
      remaining_text: "32 min left",
    });
  });

  it("a_quota_exceeded_block_explains_the_shared_quota_and_counts_hours_and_minutes", () => {
    expect(
      describe_spotify_rate_limit_block(
        { rate_limited_until_ms: RATE_LIMITED_UNTIL_MS, quota_exceeded: true },
        RATE_LIMITED_UNTIL_MS - (2 * 60 + 32) * 60_000,
      ),
    ).toEqual({
      title_text: "Spotify has paused Shelf until 14:05",
      explanation_text: QUOTA_EXCEEDED_EXPLANATION_TEXT,
      remaining_text: "2 h 32 min left",
    });
  });

  it("an_end_on_the_minute_does_not_round_up", () => {
    const rate_limited_until_ms = new Date(2026, 11, 9, 9, 5, 0).getTime();
    expect(
      describe_spotify_rate_limit_block({ rate_limited_until_ms, quota_exceeded: false }, rate_limited_until_ms - 600_000)
        .title_text,
    ).toBe("Spotify has paused Shelf until 09:05");
  });

  it("the_remaining_time_rounds_up_to_whole_minutes_and_says_less_than_a_minute_below_one", () => {
    const describe_remaining_time = (remaining_ms: number) =>
      describe_spotify_rate_limit_block(
        { rate_limited_until_ms: RATE_LIMITED_UNTIL_MS, quota_exceeded: false },
        RATE_LIMITED_UNTIL_MS - remaining_ms,
      ).remaining_text;
    expect(describe_remaining_time(31 * 60_000 + 1)).toBe("32 min left");
    expect(describe_remaining_time(60_000)).toBe("1 min left");
    expect(describe_remaining_time(59_999)).toBe("Less than a minute left");
    expect(describe_remaining_time(0)).toBe("Less than a minute left");
    expect(describe_remaining_time(120 * 60_000)).toBe("2 h left");
  });
});

/** A countdown with a fake clock and a fake interval. `run_interval` moves the clock on and runs the interval callback. */
function create_countdown_with_fake_clock(start_ms: number) {
  let fake_now_ms = start_ms;
  const shown_panel_texts: (ShelfSpotifyRateLimitPanelTexts | null)[] = [];
  let interval_callback: (() => void) | null = null;
  const interval_lengths_ms: number[] = [];
  const countdown = new ShelfSpotifyRateLimitPanelCountdown((panel_texts) => shown_panel_texts.push(panel_texts), {
    now_ms: () => fake_now_ms,
    set_interval: (callback, interval_ms) => {
      interval_callback = callback;
      interval_lengths_ms.push(interval_ms);
      return 1 as unknown as ReturnType<typeof setInterval>;
    },
    clear_interval: () => (interval_callback = null),
  });
  const run_interval = (elapsed_ms: number) => {
    fake_now_ms += elapsed_ms;
    interval_callback?.();
  };
  return { countdown, shown_panel_texts, interval_lengths_ms, run_interval, has_interval: () => interval_callback !== null };
}

describe("ShelfSpotifyRateLimitPanelCountdown", () => {
  it("shows_the_texts_at_once_then_counts_down_once_a_minute_and_stops_for_a_null_block", () => {
    const { countdown, shown_panel_texts, interval_lengths_ms, run_interval, has_interval } =
      create_countdown_with_fake_clock(RATE_LIMITED_UNTIL_MS - 2 * 60_000);
    countdown.show_rate_limit_block({ rate_limited_until_ms: RATE_LIMITED_UNTIL_MS, quota_exceeded: false });
    expect(interval_lengths_ms).toEqual([SHELF_SPOTIFY_RATE_LIMIT_PANEL_COUNTDOWN_INTERVAL_MS]);
    run_interval(60_000);
    run_interval(60_000);
    expect(shown_panel_texts.map((panel_texts) => panel_texts?.remaining_text)).toEqual([
      "2 min left",
      "1 min left",
      "Less than a minute left",
    ]);
    countdown.show_rate_limit_block(null);
    expect(shown_panel_texts.at(-1)).toBeNull();
    expect(has_interval()).toBe(false);
  });

  it("a_new_block_replaces_the_countdown_of_the_old_one", () => {
    const { countdown, shown_panel_texts, interval_lengths_ms, run_interval } = create_countdown_with_fake_clock(
      RATE_LIMITED_UNTIL_MS - 2 * 60_000,
    );
    countdown.show_rate_limit_block({ rate_limited_until_ms: RATE_LIMITED_UNTIL_MS, quota_exceeded: false });
    countdown.show_rate_limit_block({ rate_limited_until_ms: RATE_LIMITED_UNTIL_MS + 3_600_000, quota_exceeded: true });
    run_interval(60_000);
    expect(interval_lengths_ms).toHaveLength(2);
    expect(shown_panel_texts.at(-1)).toEqual({
      title_text: "Spotify has paused Shelf until 15:05",
      explanation_text: QUOTA_EXCEEDED_EXPLANATION_TEXT,
      remaining_text: "1 h 1 min left",
    });
  });
});
