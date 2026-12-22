import { describe, expect, it } from "vitest";
import { SHELF_ROUND_ICON_COPIED_GLYPH_SVG, SHELF_ROUND_ICON_SHARE_GLYPH_SVG } from "../views/shelf_round_icon";
import { choose_copy_track_link_button_appearance } from "./shelf_copy_track_link_button_appearance";

describe("choose_copy_track_link_button_appearance", () => {
  it("shows_the_share_glyph_and_the_copy_label_without_the_copied_mark", () => {
    expect(choose_copy_track_link_button_appearance(false)).toEqual({
      glyph_svg: SHELF_ROUND_ICON_SHARE_GLYPH_SVG,
      accessible_label: "Copy a link to the track",
    });
  });

  it("shows_the_tick_and_the_copied_label_with_the_copied_mark", () => {
    expect(choose_copy_track_link_button_appearance(true)).toEqual({
      glyph_svg: SHELF_ROUND_ICON_COPIED_GLYPH_SVG,
      accessible_label: "Link copied",
    });
  });
});
