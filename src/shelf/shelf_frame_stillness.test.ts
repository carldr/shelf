import { describe, expect, it } from "vitest";
import { is_shelf_frame_still, type ShelfFrameMotion } from "./shelf_frame_stillness";

const still_shelf_frame_motion: ShelfFrameMotion = {
  scroll_x: 120,
  scroll_target_x: 120,
  opening_album_open_amounts: [{ open_amount: 1, target_open_amount: 1 }],
  full_cover_opacities_fading: 0,
  pending_texture_count: 0,
};

describe("is_shelf_frame_still", () => {
  it("still_when_scroll_reached_target_and_nothing_opens", () => {
    expect(is_shelf_frame_still(still_shelf_frame_motion)).toBe(true);
    expect(is_shelf_frame_still({ ...still_shelf_frame_motion, opening_album_open_amounts: [] })).toBe(true);
  });

  it("not_still_while_scroll_eases", () => {
    expect(is_shelf_frame_still({ ...still_shelf_frame_motion, scroll_x: 118.5 })).toBe(false);
  });

  it("not_still_while_an_album_opens", () => {
    expect(
      is_shelf_frame_still({
        ...still_shelf_frame_motion,
        opening_album_open_amounts: [{ open_amount: 0.5, target_open_amount: 1 }],
      }),
    ).toBe(false);
  });

  it("not_still_while_a_full_cover_fades", () => {
    expect(is_shelf_frame_still({ ...still_shelf_frame_motion, full_cover_opacities_fading: 1 })).toBe(false);
  });

  it("not_still_while_a_texture_is_pending", () => {
    expect(is_shelf_frame_still({ ...still_shelf_frame_motion, pending_texture_count: 1 })).toBe(false);
  });
});
