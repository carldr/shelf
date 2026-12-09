import { describe, expect, it } from "vitest";
import {
  describe_spotify_rate_limit_block,
  ShelfSpotifyRateLimitPanelCountdown,
  type ShelfSpotifyRateLimitPanelTexts,
} from "./shelf_spotify_rate_limit_panel";

const RATE_LIMIT_EXPLANATION_TEXT =
  "Spotify asked Shelf to wait, because Shelf sent it too many requests. You can still play music in the Spotify app.";
/** The user chose one explanation for both kinds of block. */
const QUOTA_EXCEEDED_EXPLANATION_TEXT = RATE_LIMIT_EXPLANATION_TEXT;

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
      title_text: "Shelf can't use Spotify until 14:05",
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
      title_text: "Shelf can't use Spotify until 14:05",
      explanation_text: QUOTA_EXCEEDED_EXPLANATION_TEXT,
      remaining_text: "2 h 32 min left",
    });
  });

  it("an_end_on_the_minute_does_not_round_up", () => {
    const rate_limited_until_ms = new Date(2026, 11, 9, 9, 5, 0).getTime();
    expect(
      describe_spotify_rate_limit_block({ rate_limited_until_ms, quota_exceeded: false }, rate_limited_until_ms - 600_000)
        .title_text,
    ).toBe("Shelf can't use Spotify until 09:05");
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

/**
 * A countdown with a fake clock and fake timeouts. `advance_clock_to` moves the clock on,
 * and runs each timeout that is due on the way, at its due time.
 */
function create_countdown_with_fake_clock(start_ms: number) {
  let fake_now_ms = start_ms;
  const shown_panel_texts: (ShelfSpotifyRateLimitPanelTexts | null)[] = [];
  let pending_timeouts: { due_at_ms: number; callback: () => void; timeout_handle: number }[] = [];
  let next_timeout_handle = 1;
  const countdown = new ShelfSpotifyRateLimitPanelCountdown((panel_texts) => shown_panel_texts.push(panel_texts), {
    now_ms: () => fake_now_ms,
    set_timeout: (callback, delay_ms) => {
      const timeout_handle = next_timeout_handle++;
      pending_timeouts.push({ due_at_ms: fake_now_ms + delay_ms, callback, timeout_handle });
      return timeout_handle as unknown as ReturnType<typeof setTimeout>;
    },
    clear_timeout: (timeout_handle) => {
      pending_timeouts = pending_timeouts.filter(
        (pending_timeout) => pending_timeout.timeout_handle !== (timeout_handle as unknown as number),
      );
    },
  });
  const advance_clock_to = (target_ms: number) => {
    for (;;) {
      const next_timeout = pending_timeouts
        .filter((pending_timeout) => pending_timeout.due_at_ms <= target_ms)
        .sort((first_timeout, second_timeout) => first_timeout.due_at_ms - second_timeout.due_at_ms)[0];
      if (!next_timeout) {
        break;
      }
      pending_timeouts = pending_timeouts.filter((pending_timeout) => pending_timeout !== next_timeout);
      fake_now_ms = next_timeout.due_at_ms;
      next_timeout.callback();
    }
    fake_now_ms = target_ms;
  };
  const read_shown_remaining_text = () => shown_panel_texts.at(-1)?.remaining_text ?? null;
  return { countdown, shown_panel_texts, advance_clock_to, read_shown_remaining_text, read_pending_timeout_count: () => pending_timeouts.length };
}

describe("ShelfSpotifyRateLimitPanelCountdown", () => {
  it("changes_the_remaining_text_as_soon_as_the_rounded_minutes_change_not_a_minute_after_the_show", () => {
    const rate_limited_until_ms = new Date(2026, 11, 9, 12, 0, 0).getTime();
    const { countdown, advance_clock_to, read_shown_remaining_text, read_pending_timeout_count } =
      create_countdown_with_fake_clock(new Date(2026, 11, 9, 11, 57, 59, 900).getTime());
    countdown.show_rate_limit_block({ rate_limited_until_ms, quota_exceeded: false });
    expect(read_shown_remaining_text()).toBe("3 min left");
    advance_clock_to(new Date(2026, 11, 9, 11, 58, 0, 100).getTime());
    expect(read_shown_remaining_text()).toBe("2 min left");
    // The review asked for "1 min left" here. Below 60 s, the approved copy says "Less than a minute left".
    advance_clock_to(new Date(2026, 11, 9, 11, 59, 0, 100).getTime());
    expect(read_shown_remaining_text()).toBe("Less than a minute left");
    // The text does not change again before the end, so no timeout waits.
    expect(read_pending_timeout_count()).toBe(0);
  });

  it("a_null_block_stops_the_countdown_and_hides_the_texts", () => {
    const { countdown, shown_panel_texts, read_pending_timeout_count } = create_countdown_with_fake_clock(
      RATE_LIMITED_UNTIL_MS - 2 * 60_000,
    );
    countdown.show_rate_limit_block({ rate_limited_until_ms: RATE_LIMITED_UNTIL_MS, quota_exceeded: false });
    expect(read_pending_timeout_count()).toBe(1);
    countdown.show_rate_limit_block(null);
    expect(shown_panel_texts.at(-1)).toBeNull();
    expect(read_pending_timeout_count()).toBe(0);
  });

  it("a_new_block_replaces_the_countdown_of_the_old_one", () => {
    const { countdown, shown_panel_texts, advance_clock_to, read_pending_timeout_count } = create_countdown_with_fake_clock(
      RATE_LIMITED_UNTIL_MS - 2 * 60_000,
    );
    countdown.show_rate_limit_block({ rate_limited_until_ms: RATE_LIMITED_UNTIL_MS, quota_exceeded: false });
    countdown.show_rate_limit_block({ rate_limited_until_ms: RATE_LIMITED_UNTIL_MS + 3_600_000, quota_exceeded: true });
    expect(read_pending_timeout_count()).toBe(1);
    advance_clock_to(RATE_LIMITED_UNTIL_MS - 60_000 + 1);
    expect(shown_panel_texts.at(-1)).toEqual({
      title_text: "Shelf can't use Spotify until 15:05",
      explanation_text: QUOTA_EXCEEDED_EXPLANATION_TEXT,
      remaining_text: "1 h 1 min left",
    });
  });
});
