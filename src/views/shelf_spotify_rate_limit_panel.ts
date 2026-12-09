import { format_spotify_rate_limit_end_time, type SpotifyRateLimitBlock } from "../spotify/spotify_web_api_client";

/** The three lines of the rate-limit panel. */
export interface ShelfSpotifyRateLimitPanelTexts {
  title_text: string;
  explanation_text: string;
  remaining_text: string;
}

/** The panel computes its remaining time again at this interval. */
export const SHELF_SPOTIFY_RATE_LIMIT_PANEL_COUNTDOWN_INTERVAL_MS = 60_000;

/**
 * The texts of the rate-limit panel at `now_ms`. The end time rounds up to the next minute, in local time.
 * The remaining time also rounds up to whole minutes, so that it agrees with the end time.
 */
export function describe_spotify_rate_limit_block(
  spotify_rate_limit_block: SpotifyRateLimitBlock,
  now_ms: number,
): ShelfSpotifyRateLimitPanelTexts {
  const explanation_text = spotify_rate_limit_block.quota_exceeded
    ? "Your Spotify developer account used up its request quota. Every app on that account shares it. " +
      "Shelf sends nothing until then, and tries again by itself."
    : "Shelf sent Spotify too many requests. Shelf sends nothing until then, and tries again by itself.";
  return {
    title_text: `Spotify has paused Shelf until ${format_spotify_rate_limit_end_time(spotify_rate_limit_block.rate_limited_until_ms)}`,
    explanation_text,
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

/** The clock and the timer of the countdown. Tests give fakes. */
export interface ShelfSpotifyRateLimitPanelClock {
  now_ms: () => number;
  set_interval: (callback: () => void, interval_ms: number) => ReturnType<typeof setInterval>;
  clear_interval: (interval_handle: ReturnType<typeof setInterval>) => void;
}

const DEFAULT_SHELF_SPOTIFY_RATE_LIMIT_PANEL_CLOCK: ShelfSpotifyRateLimitPanelClock = {
  now_ms: () => Date.now(),
  set_interval: (callback, interval_ms) => setInterval(callback, interval_ms),
  clear_interval: (interval_handle) => clearInterval(interval_handle),
};

/**
 * Gives the panel texts of a block at once, and again once a minute, so the remaining time counts down.
 * A null block stops the countdown and gives null.
 */
export class ShelfSpotifyRateLimitPanelCountdown {
  private countdown_interval_handle: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly show_panel_texts: (panel_texts: ShelfSpotifyRateLimitPanelTexts | null) => void,
    private readonly panel_clock: ShelfSpotifyRateLimitPanelClock = DEFAULT_SHELF_SPOTIFY_RATE_LIMIT_PANEL_CLOCK,
  ) {}

  show_rate_limit_block(spotify_rate_limit_block: SpotifyRateLimitBlock | null): void {
    if (this.countdown_interval_handle !== null) {
      this.panel_clock.clear_interval(this.countdown_interval_handle);
      this.countdown_interval_handle = null;
    }
    if (!spotify_rate_limit_block) {
      this.show_panel_texts(null);
      return;
    }
    const show_current_panel_texts = () =>
      this.show_panel_texts(describe_spotify_rate_limit_block(spotify_rate_limit_block, this.panel_clock.now_ms()));
    show_current_panel_texts();
    this.countdown_interval_handle = this.panel_clock.set_interval(
      show_current_panel_texts,
      SHELF_SPOTIFY_RATE_LIMIT_PANEL_COUNTDOWN_INTERVAL_MS,
    );
  }
}

const SHELF_SPOTIFY_RATE_LIMIT_PANEL_HTML = `
  <section class="shelf_spotify_rate_limit_panel" role="alert">
    <div class="shelf_spotify_rate_limit_pause_glyph" aria-hidden="true">
      <span class="shelf_spotify_rate_limit_pause_glyph_bar"></span>
      <span class="shelf_spotify_rate_limit_pause_glyph_bar"></span>
    </div>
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
