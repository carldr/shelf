/**
 * The round icons of the shelf: the settings icon, the spin and turn buttons, and the "not in library" mark.
 * The `.shelf_round_icon` class in styles.css gives each one its size, shape, colours and pressed state.
 * Each glyph is a 24-unit SVG with a stroke of 1.8 units and round ends.
 */

/** The plus that marks an album that is not in the user's library. */
export const SHELF_ROUND_ICON_PLUS_GLYPH_SVG = `
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor"
       stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path d="M5 12h14M12 5v14"/>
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

/**
 * A round icon that only shows a state. It takes no pointer events, so a click or a tap goes to the element under it.
 * The caller adds a class that places it.
 */
export function create_shelf_round_icon_mark(glyph_svg: string, accessible_label: string): HTMLElement {
  const round_icon_mark = document.createElement("div");
  round_icon_mark.className = "shelf_round_icon shelf_round_icon_mark";
  round_icon_mark.setAttribute("role", "img");
  round_icon_mark.setAttribute("aria-label", accessible_label);
  round_icon_mark.innerHTML = glyph_svg;
  return round_icon_mark;
}
