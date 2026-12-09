import { format_spotify_rate_limit_end_time, type SpotifyRateLimitBlock } from "../spotify/spotify_web_api_client";

/** The three lines of the rate-limit panel. */
export interface ShelfSpotifyRateLimitPanelTexts {
  title_text: string;
  explanation_text: string;
  remaining_text: string;
}

/**
 * The texts of the rate-limit panel at `now_ms`. The end time rounds up to the next minute, in local time.
 * The remaining time also rounds up to whole minutes, so that it agrees with the end time.
 */
export function describe_spotify_rate_limit_block(
  spotify_rate_limit_block: SpotifyRateLimitBlock,
  now_ms: number,
): ShelfSpotifyRateLimitPanelTexts {
  return {
    title_text: `Shelf can't use Spotify until ${format_spotify_rate_limit_end_time(spotify_rate_limit_block.rate_limited_until_ms)}`,
    // A quota block and a rate-limit block show the same explanation. The user decided this on 2026-12-09.
    explanation_text: "Spotify asked Shelf to wait, because Shelf sent it too many requests. You can still play music in the Spotify app.",
    remaining_text: describe_spotify_rate_limit_remaining_time(spotify_rate_limit_block.rate_limited_until_ms - now_ms),
  };
}

/** "2 h 32 min left", "2 h left", "32 min left", or "Less than a minute left". */
function describe_spotify_rate_limit_remaining_time(remaining_ms: number): string {
  if (remaining_ms < 60_000) {
    return "Less than a minute left";
  }
  const remaining_minutes = Math.ceil(remaining_ms / 60_000);
  const remaining_hours = Math.floor(remaining_minutes / 60);
  const minutes_past_hours = remaining_minutes % 60;
  if (remaining_hours === 0) {
    return `${minutes_past_hours} min left`;
  }
  return minutes_past_hours === 0 ? `${remaining_hours} h left` : `${remaining_hours} h ${minutes_past_hours} min left`;
}

/**
 * The time until the remaining text of a block changes next, or null when it does not change again.
 * The rounded minutes change when the remaining time passes a whole minute. The extra millisecond puts the
 * update past that minute, so "1 min left" also changes to "Less than a minute left" at once.
 */
function compute_delay_until_remaining_text_changes(remaining_ms: number): number | null {
  if (remaining_ms < 60_000) {
    return null;
  }
  const next_whole_minute_of_remaining_ms = (Math.ceil(remaining_ms / 60_000) - 1) * 60_000;
  return remaining_ms - next_whole_minute_of_remaining_ms + 1;
}

/** The clock and the timer of the countdown. Tests give fakes. */
export interface ShelfSpotifyRateLimitPanelClock {
  now_ms: () => number;
  set_timeout: (callback: () => void, delay_ms: number) => ReturnType<typeof setTimeout>;
  clear_timeout: (timeout_handle: ReturnType<typeof setTimeout>) => void;
}

const DEFAULT_SHELF_SPOTIFY_RATE_LIMIT_PANEL_CLOCK: ShelfSpotifyRateLimitPanelClock = {
  now_ms: () => Date.now(),
  set_timeout: (callback, delay_ms) => setTimeout(callback, delay_ms),
  clear_timeout: (timeout_handle) => clearTimeout(timeout_handle),
};

/**
 * Gives the panel texts of a block at once, and again each time the rounded remaining time changes.
 * A null block stops the countdown and gives null.
 */
export class ShelfSpotifyRateLimitPanelCountdown {
  private countdown_timeout_handle: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly show_panel_texts: (panel_texts: ShelfSpotifyRateLimitPanelTexts | null) => void,
    private readonly panel_clock: ShelfSpotifyRateLimitPanelClock = DEFAULT_SHELF_SPOTIFY_RATE_LIMIT_PANEL_CLOCK,
  ) {}

  show_rate_limit_block(spotify_rate_limit_block: SpotifyRateLimitBlock | null): void {
    if (this.countdown_timeout_handle !== null) {
      this.panel_clock.clear_timeout(this.countdown_timeout_handle);
      this.countdown_timeout_handle = null;
    }
    if (!spotify_rate_limit_block) {
      this.show_panel_texts(null);
      return;
    }
    const show_current_panel_texts_and_wait_for_next_change = () => {
      const now_ms = this.panel_clock.now_ms();
      this.show_panel_texts(describe_spotify_rate_limit_block(spotify_rate_limit_block, now_ms));
      const delay_until_next_change_ms = compute_delay_until_remaining_text_changes(
        spotify_rate_limit_block.rate_limited_until_ms - now_ms,
      );
      this.countdown_timeout_handle =
        delay_until_next_change_ms === null
          ? null
          : this.panel_clock.set_timeout(show_current_panel_texts_and_wait_for_next_change, delay_until_next_change_ms);
    };
    show_current_panel_texts_and_wait_for_next_change();
  }
}

const SHELF_SPOTIFY_RATE_LIMIT_PANEL_HTML = `
  <section class="shelf_spotify_rate_limit_panel" role="alert">
    <div class="shelf_spotify_rate_limit_panel_text_block">
      <h2 class="shelf_spotify_rate_limit_panel_title"></h2>
      <p class="shelf_spotify_rate_limit_panel_explanation"></p>
      <p class="shelf_spotify_rate_limit_panel_remaining"></p>
    </div>
  </section>`;

/**
 * While Spotify's rate limit blocks requests, a dim layer covers the shelf area with this panel in the middle.
 * The dim layer takes the pointer and wheel events over the shelf. The settings icon and panel stay above it.
 */
export class ShelfSpotifyRateLimitPanel {
  /** The dim layer that holds the panel. It is hidden while no block lasts. */
  readonly dim_layer_element: HTMLElement;
  private readonly countdown: ShelfSpotifyRateLimitPanelCountdown;

  constructor(host_element: HTMLElement, panel_clock?: ShelfSpotifyRateLimitPanelClock) {
    this.dim_layer_element = document.createElement("div");
    this.dim_layer_element.className = "shelf_spotify_rate_limit_dim_layer";
    this.dim_layer_element.hidden = true;
    this.dim_layer_element.innerHTML = SHELF_SPOTIFY_RATE_LIMIT_PANEL_HTML;
    host_element.append(this.dim_layer_element);
    const title_element = this.dim_layer_element.querySelector<HTMLElement>(".shelf_spotify_rate_limit_panel_title")!;
    const explanation_element = this.dim_layer_element.querySelector<HTMLElement>(
      ".shelf_spotify_rate_limit_panel_explanation",
    )!;
    const remaining_element = this.dim_layer_element.querySelector<HTMLElement>(
      ".shelf_spotify_rate_limit_panel_remaining",
    )!;
    this.countdown = new ShelfSpotifyRateLimitPanelCountdown((panel_texts) => {
      // A hidden layer that shows again starts its fade-in again. An update of a shown layer does not.
      this.dim_layer_element.hidden = panel_texts === null;
      title_element.textContent = panel_texts?.title_text ?? "";
      explanation_element.textContent = panel_texts?.explanation_text ?? "";
      remaining_element.textContent = panel_texts?.remaining_text ?? "";
    }, panel_clock);
  }

  /** Shows the panel for the block and counts down its remaining time. Null hides the panel and the dim layer at once. */
  show_rate_limit_block(spotify_rate_limit_block: SpotifyRateLimitBlock | null): void {
    this.countdown.show_rate_limit_block(spotify_rate_limit_block);
  }
}
