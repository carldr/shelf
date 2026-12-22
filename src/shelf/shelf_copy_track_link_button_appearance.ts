import { SHELF_ROUND_ICON_COPIED_GLYPH_SVG, SHELF_ROUND_ICON_SHARE_GLYPH_SVG } from "../views/shelf_round_icon";

/** The glyph of the share icon, and the text of its aria-label and title. */
export interface ShelfCopyTrackLinkButtonAppearance {
  glyph_svg: string;
  accessible_label: string;
}

/**
 * The appearance of the share icon. With the copied mark, it shows the tick and the label "Link copied".
 * Else it shows the share glyph and the label "Copy a link to the track".
 */
export function choose_copy_track_link_button_appearance(shows_copied_mark: boolean): ShelfCopyTrackLinkButtonAppearance {
  return shows_copied_mark
    ? { glyph_svg: SHELF_ROUND_ICON_COPIED_GLYPH_SVG, accessible_label: "Link copied" }
    : { glyph_svg: SHELF_ROUND_ICON_SHARE_GLYPH_SVG, accessible_label: "Copy a link to the track" };
}
