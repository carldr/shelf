import { ease_toward } from "./shelf_layout";

/**
 * A scroll to a target, such as a wheel event or a click on a spine, covers 63 % of the remaining distance in this time.
 * It is short, so the shelf stays close to the fingers on a trackpad.
 */
export const SCROLL_EASING_TIME_CONSTANT_MS = 45;
/**
 * The time constant of the critically damped spring that moves the shelf onto an album after a scroll stops.
 * With 90 ms, a snap of half a spine takes about as long as an exponential easing of 140 ms.
 * The spring starts at the shelf's own speed, so it does not jump as the 45 ms catch-up did.
 */
export const SNAP_EASING_TIME_CONSTANT_MS = 90;
/** A snap comes to rest on its target when it is nearer than this and slower than `SNAP_REST_VELOCITY_PX_PER_MS`. */
const SCROLL_REST_DISTANCE_PX = 0.1;
const SNAP_REST_VELOCITY_PX_PER_MS = 0.01;

/**
 * What moves the scroll position toward its target in each frame.
 * - `follow_scroll_target`: the scroll eases toward a target that wheel events or clicks set.
 * - `follow_drag`: a finger or a flick's momentum sets the scroll position itself, so the scroll is never still.
 * - `snap_to_album`: the scroll moves onto the album in the middle with the slower spring.
 */
export type ShelfScrollEasingKind = "follow_scroll_target" | "follow_drag" | "snap_to_album";

/** The scroll position and its speed. A positive speed raises the scroll position. */
export interface ShelfScrollMotion {
  scroll_x: number;
  scroll_velocity_x_px_per_ms: number;
}

/**
 * Moves the scroll toward `scroll_target_x` by one frame of `elapsed_ms`.
 * `laid_out_scroll_x` is the scroll position of the last frame. A drag can have moved `shelf_scroll_motion.scroll_x`
 * since then, so the speed of a followed scroll is measured from `laid_out_scroll_x`.
 * A snap starts from the measured speed, so the shelf continues its movement into the snap.
 */
export function advance_shelf_scroll_motion(
  laid_out_scroll_x: number,
  shelf_scroll_motion: ShelfScrollMotion,
  scroll_target_x: number,
  elapsed_ms: number,
  scroll_easing_kind: ShelfScrollEasingKind,
): ShelfScrollMotion {
  if (elapsed_ms <= 0) {
    return shelf_scroll_motion;
  }
  if (scroll_easing_kind === "snap_to_album") {
    return advance_critically_damped_spring(shelf_scroll_motion, scroll_target_x, elapsed_ms);
  }
  let next_scroll_x = ease_toward(shelf_scroll_motion.scroll_x, scroll_target_x, elapsed_ms, SCROLL_EASING_TIME_CONSTANT_MS);
  if (Math.abs(next_scroll_x - scroll_target_x) < SCROLL_REST_DISTANCE_PX) {
    next_scroll_x = scroll_target_x;
  }
  return { scroll_x: next_scroll_x, scroll_velocity_x_px_per_ms: (next_scroll_x - laid_out_scroll_x) / elapsed_ms };
}

/** Solves the critically damped spring exactly over `elapsed_ms`, so the snap is the same at any frame rate. */
function advance_critically_damped_spring(
  shelf_scroll_motion: ShelfScrollMotion,
  scroll_target_x: number,
  elapsed_ms: number,
): ShelfScrollMotion {
  const angular_frequency_per_ms = 1 / SNAP_EASING_TIME_CONSTANT_MS;
  const start_offset_x = shelf_scroll_motion.scroll_x - scroll_target_x;
  const offset_change_x_per_ms = shelf_scroll_motion.scroll_velocity_x_px_per_ms + angular_frequency_per_ms * start_offset_x;
  const decay_factor = Math.exp(-angular_frequency_per_ms * elapsed_ms);
  const next_offset_x = (start_offset_x + offset_change_x_per_ms * elapsed_ms) * decay_factor;
  const next_velocity_x_px_per_ms =
    (offset_change_x_per_ms - angular_frequency_per_ms * (start_offset_x + offset_change_x_per_ms * elapsed_ms)) *
    decay_factor;
  if (Math.abs(next_offset_x) < SCROLL_REST_DISTANCE_PX && Math.abs(next_velocity_x_px_per_ms) < SNAP_REST_VELOCITY_PX_PER_MS) {
    return { scroll_x: scroll_target_x, scroll_velocity_x_px_per_ms: 0 };
  }
  return { scroll_x: scroll_target_x + next_offset_x, scroll_velocity_x_px_per_ms: next_velocity_x_px_per_ms };
}
