/** Text too wide for its clip scrolls at this speed to show its end, and back. */
const OVERFLOWING_TEXT_SCROLL_SPEED_PX_PER_S = 30;
/** The text rests at its start this long between scrolls, and this long before the first one. */
const OVERFLOWING_TEXT_REST_AT_START_MS = 3_000;
const OVERFLOWING_TEXT_FIRST_SCROLL_DELAY_MS = 1_000;
/** The text rests at its end this long before it scrolls back. */
const OVERFLOWING_TEXT_REST_AT_END_MS = 1_000;
/** An end of the clip with text hidden past it fades out over this width. */
const OVERFLOWING_TEXT_FADE_WIDTH = "1.25em";
/** styles.css gives the clip its fade mask with this class, and makes the text an inline block. */
const OVERFLOWING_TEXT_SCROLLING_CLASS = "overflowing_text_scrolling";

/**
 * Scrolls `text_element` to show its end when it is wider than `clip_element`, rests, and scrolls back, then repeats.
 * Each end of the clip fades out while text is hidden past it. `text_element` is an inline child of `clip_element`,
 * and the clip has `overflow: hidden`. Returns the scroll animation, or null when the text fits.
 * Call `stop_overflowing_text_scroll_animation` before the text changes.
 */
export function start_overflowing_text_scroll_animation(
  text_element: HTMLElement,
  clip_element: HTMLElement,
): Animation | null {
  const overflow_width = clip_element.scrollWidth - clip_element.clientWidth;
  if (overflow_width <= 0) {
    return null;
  }
  clip_element.classList.add(OVERFLOWING_TEXT_SCROLLING_CLASS);
  const scroll_duration_ms = (overflow_width / OVERFLOWING_TEXT_SCROLL_SPEED_PX_PER_S) * 1000;
  const cycle_duration_ms =
    OVERFLOWING_TEXT_REST_AT_START_MS + 2 * scroll_duration_ms + OVERFLOWING_TEXT_REST_AT_END_MS;
  const scroll_start_offset = OVERFLOWING_TEXT_REST_AT_START_MS / cycle_duration_ms;
  const scroll_end_offset = (OVERFLOWING_TEXT_REST_AT_START_MS + scroll_duration_ms) / cycle_duration_ms;
  const scroll_back_offset =
    (OVERFLOWING_TEXT_REST_AT_START_MS + scroll_duration_ms + OVERFLOWING_TEXT_REST_AT_END_MS) / cycle_duration_ms;
  const timing: KeyframeAnimationOptions = {
    duration: cycle_duration_ms,
    iterations: Infinity,
    // A negative delay shortens the first rest at the start.
    delay: OVERFLOWING_TEXT_FIRST_SCROLL_DELAY_MS - OVERFLOWING_TEXT_REST_AT_START_MS,
  };
  const at_start = "translateX(0)";
  const at_end = `translateX(${-overflow_width}px)`;
  const text_scroll_animation = text_element.animate(
    [
      { transform: at_start, offset: 0 },
      { transform: at_start, offset: scroll_start_offset, easing: "ease-in-out" },
      { transform: at_end, offset: scroll_end_offset },
      { transform: at_end, offset: scroll_back_offset, easing: "ease-in-out" },
      { transform: at_start, offset: 1 },
    ],
    timing,
  );
  // At the start only the right end fades; at the end only the left end fades.
  const fades_at_start = {
    "--overflowing_text_left_fade": "0px",
    "--overflowing_text_right_fade": OVERFLOWING_TEXT_FADE_WIDTH,
  };
  const fades_at_end = {
    "--overflowing_text_left_fade": OVERFLOWING_TEXT_FADE_WIDTH,
    "--overflowing_text_right_fade": "0px",
  };
  clip_element.animate(
    [
      { ...fades_at_start, offset: 0 },
      { ...fades_at_start, offset: scroll_start_offset, easing: "ease-in-out" },
      { ...fades_at_end, offset: scroll_end_offset },
      { ...fades_at_end, offset: scroll_back_offset, easing: "ease-in-out" },
      { ...fades_at_start, offset: 1 },
    ],
    timing,
  );
  return text_scroll_animation;
}

/** Ends the scroll and the fades that `start_overflowing_text_scroll_animation` started on `clip_element`. */
export function stop_overflowing_text_scroll_animation(clip_element: HTMLElement): void {
  for (const animation of clip_element.getAnimations({ subtree: true })) {
    animation.cancel();
  }
  clip_element.classList.remove(OVERFLOWING_TEXT_SCROLLING_CLASS);
}
