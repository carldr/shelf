import { describe, expect, it } from "vitest";
import {
  advance_shelf_scroll_motion,
  SCROLL_EASING_TIME_CONSTANT_MS,
  SNAP_EASING_TIME_CONSTANT_MS,
  type ShelfScrollEasingKind,
  type ShelfScrollMotion,
} from "./shelf_scroll_easing";

/** Advances the motion in steps of `step_ms` until `total_ms` has passed, with a scroll target that does not move. */
function advance_in_steps(
  shelf_scroll_motion: ShelfScrollMotion,
  scroll_target_x: number,
  scroll_easing_kind: ShelfScrollEasingKind,
  step_ms: number,
  total_ms: number,
): ShelfScrollMotion {
  let next_shelf_scroll_motion = shelf_scroll_motion;
  for (let elapsed_ms = 0; elapsed_ms < total_ms; elapsed_ms += step_ms) {
    next_shelf_scroll_motion = advance_shelf_scroll_motion(
      next_shelf_scroll_motion.scroll_x,
      next_shelf_scroll_motion,
      scroll_target_x,
      step_ms,
      scroll_easing_kind,
    );
  }
  return next_shelf_scroll_motion;
}

describe("shelf scroll easing", () => {
  it("follows a wheel scroll target with the short scroll easing", () => {
    const shelf_scroll_motion = advance_shelf_scroll_motion(
      0,
      { scroll_x: 0, scroll_velocity_x_px_per_ms: 0 },
      100,
      SCROLL_EASING_TIME_CONSTANT_MS,
      "follow_scroll_target",
    );
    expect(shelf_scroll_motion.scroll_x).toBeCloseTo(100 * (1 - Math.exp(-1)), 9);
    expect(shelf_scroll_motion.scroll_velocity_x_px_per_ms).toBeCloseTo(shelf_scroll_motion.scroll_x / SCROLL_EASING_TIME_CONSTANT_MS, 9);
  });

  it("leaves a drag where the finger put it, and measures its speed since the last frame", () => {
    const shelf_scroll_motion = advance_shelf_scroll_motion(
      40,
      { scroll_x: 52, scroll_velocity_x_px_per_ms: 0 },
      52,
      16,
      "follow_drag",
    );
    expect(shelf_scroll_motion).toEqual({ scroll_x: 52, scroll_velocity_x_px_per_ms: 0.75 });
  });

  it("snaps from rest with no jump in speed, and more slowly than the wheel easing", () => {
    const after_one_millisecond = advance_shelf_scroll_motion(
      0,
      { scroll_x: 0, scroll_velocity_x_px_per_ms: 0 },
      30,
      1,
      "snap_to_album",
    );
    expect(after_one_millisecond.scroll_velocity_x_px_per_ms).toBeLessThan(0.01);
    const after_one_time_constant = advance_in_steps(
      { scroll_x: 0, scroll_velocity_x_px_per_ms: 0 },
      30,
      "snap_to_album",
      16,
      SNAP_EASING_TIME_CONSTANT_MS - (SNAP_EASING_TIME_CONSTANT_MS % 16),
    );
    expect(after_one_time_constant.scroll_x).toBeLessThan(30 * (1 - Math.exp(-SNAP_EASING_TIME_CONSTANT_MS / SCROLL_EASING_TIME_CONSTANT_MS)));
  });

  it("continues the speed that the shelf had when the snap starts", () => {
    for (const scroll_velocity_x_px_per_ms of [0.2, -0.2]) {
      const shelf_scroll_motion = advance_shelf_scroll_motion(
        0,
        { scroll_x: 0, scroll_velocity_x_px_per_ms },
        20,
        0.01,
        "snap_to_album",
      );
      expect(shelf_scroll_motion.scroll_velocity_x_px_per_ms).toBeCloseTo(scroll_velocity_x_px_per_ms, 3);
    }
  });

  it("turns a snap that goes against the shelf's movement back without a jump, and comes to rest on the album", () => {
    let shelf_scroll_motion: ShelfScrollMotion = { scroll_x: 0, scroll_velocity_x_px_per_ms: -0.2 };
    let largest_speed_change_px_per_ms = 0;
    // Steps of 1 ms show a jump as a large change in one step, at any frame rate.
    for (let elapsed_ms = 0; elapsed_ms < 3_000; elapsed_ms += 1) {
      const next_shelf_scroll_motion = advance_shelf_scroll_motion(
        shelf_scroll_motion.scroll_x,
        shelf_scroll_motion,
        20,
        1,
        "snap_to_album",
      );
      largest_speed_change_px_per_ms = Math.max(
        largest_speed_change_px_per_ms,
        Math.abs(next_shelf_scroll_motion.scroll_velocity_x_px_per_ms - shelf_scroll_motion.scroll_velocity_x_px_per_ms),
      );
      shelf_scroll_motion = next_shelf_scroll_motion;
    }
    expect(largest_speed_change_px_per_ms).toBeLessThan(0.01);
    expect(shelf_scroll_motion).toEqual({ scroll_x: 20, scroll_velocity_x_px_per_ms: 0 });
  });

  it("snaps the same distance at any frame rate", () => {
    const start: ShelfScrollMotion = { scroll_x: 0, scroll_velocity_x_px_per_ms: 0.1 };
    const in_one_step = advance_in_steps(start, 25, "snap_to_album", 64, 64);
    const in_four_steps = advance_in_steps(start, 25, "snap_to_album", 16, 64);
    expect(in_four_steps.scroll_x).toBeCloseTo(in_one_step.scroll_x, 9);
    expect(in_four_steps.scroll_velocity_x_px_per_ms).toBeCloseTo(in_one_step.scroll_velocity_x_px_per_ms, 9);
  });

  it("keeps the motion of a frame with no elapsed time", () => {
    const shelf_scroll_motion = advance_shelf_scroll_motion(
      3,
      { scroll_x: 5, scroll_velocity_x_px_per_ms: 0.3 },
      50,
      0,
      "follow_scroll_target",
    );
    expect(shelf_scroll_motion).toEqual({ scroll_x: 5, scroll_velocity_x_px_per_ms: 0.3 });
  });
});
