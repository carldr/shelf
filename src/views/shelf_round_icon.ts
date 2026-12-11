/**
 * The round icons of the shelf: the settings icon, the spin and turn buttons, and the "+" that adds an album to the library.
 * The `.shelf_round_icon` class in styles.css gives each one its size, shape, colours and pressed state.
 * Each glyph is a 24-unit SVG with a stroke of 1.8 units and round ends.
 */

/** The plus on an album that is not in the user's library. A tap on it adds the album to the library. */
export const SHELF_ROUND_ICON_PLUS_GLYPH_SVG = `
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor"
       stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path d="M5 12h14M12 5v14"/>
  </svg>`;

/**
 * The spinner that a button shows in place of its glyph while its request to Spotify runs.
 * Three quarters of a circle. The `.shelf_spinner_glyph` class in styles.css turns it, or pulses it for reduced motion.
 */
export const SHELF_SPINNER_GLYPH_SVG = `
  <svg class="shelf_spinner_glyph" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none"
       stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 4a8 8 0 1 1-8 8"/>
  </svg>`;

/** A round icon button. The caller adds a class that places it, and its click listener. */
export function create_shelf_round_icon_button(glyph_svg: string, accessible_label: string): HTMLButtonElement {
  const round_icon_button = document.createElement("button");
  round_icon_button.type = "button";
  round_icon_button.className = "shelf_round_icon";
  round_icon_button.title = accessible_label;
  round_icon_button.setAttribute("aria-label", accessible_label);
  round_icon_button.innerHTML = glyph_svg;
  return round_icon_button;
}
