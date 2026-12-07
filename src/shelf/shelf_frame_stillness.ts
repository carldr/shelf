/** What can still change in the next shelf frame, as the renderer measures it after laying out a frame. */
export interface ShelfFrameMotion {
  scroll_x: number;
  scroll_target_x: number;
  /** One entry for each album that is open, opening or closing. */
  opening_album_open_amounts: readonly { open_amount: number; target_open_amount: number }[];
  /** The number of drawn full covers that have not faded in completely. */
  full_cover_opacities_fading: number;
  /** The number of textures that the shelf waits for before it can draw its final frame. */
  pending_texture_count: number;
}

/**
 * True when the next frame would draw the same picture as this one, so the renderer can stop drawing.
 * The renderer snaps eased values to their targets, so this function compares them exactly.
 */
export function is_shelf_frame_still(shelf_frame_motion: ShelfFrameMotion): boolean {
  return (
    shelf_frame_motion.scroll_x === shelf_frame_motion.scroll_target_x &&
    shelf_frame_motion.opening_album_open_amounts.every(
      (opening_album_open_amount) =>
        opening_album_open_amount.open_amount === opening_album_open_amount.target_open_amount,
    ) &&
    shelf_frame_motion.full_cover_opacities_fading === 0 &&
    shelf_frame_motion.pending_texture_count === 0
  );
}
