import { describe, expect, it } from "vitest";
import {
  ShelfEdgeTouchGestureRecogniser,
  type ShelfEdgeTouchGestureAction,
} from "./shelf_edge_touch_gesture_recogniser";

/** Moves the finger from its last point in equal steps, one step each 10 ms, and returns every action. */
function move_in_steps(
  shelf_edge_touch_gesture_recogniser: ShelfEdgeTouchGestureRecogniser,
  from: { touch_x: number; touch_y: number; now_ms: number },
  to: { touch_x: number; touch_y: number },
  step_count: number,
): ShelfEdgeTouchGestureAction[] {
  const actions: ShelfEdgeTouchGestureAction[] = [];
  for (let step_index = 1; step_index <= step_count; step_index += 1) {
    const step_share = step_index / step_count;
    actions.push(
      ...shelf_edge_touch_gesture_recogniser.handle_touch(
        "move",
        from.touch_x + (to.touch_x - from.touch_x) * step_share,
        from.touch_y + (to.touch_y - from.touch_y) * step_share,
        from.now_ms + step_index * 10,
      ),
    );
  }
  return actions;
}

function action_kinds(actions: ShelfEdgeTouchGestureAction[]): string[] {
  return actions.map((action) => action.action_kind);
}

function sum_of_drag_deltas(actions: ShelfEdgeTouchGestureAction[]): number {
  return actions.reduce(
    (delta_sum, action) => delta_sum + (action.action_kind === "drag_shelf_by" ? action.delta_x : 0),
    0,
  );
}

/** A flick of 200 px to the right in 100 ms, released at 100 ms. */
function flick_right(shelf_edge_touch_gesture_recogniser: ShelfEdgeTouchGestureRecogniser): ShelfEdgeTouchGestureAction[] {
  shelf_edge_touch_gesture_recogniser.handle_touch("down", 100, 300, 0);
  move_in_steps(shelf_edge_touch_gesture_recogniser, { touch_x: 100, touch_y: 300, now_ms: 0 }, { touch_x: 300, touch_y: 300 }, 10);
  return shelf_edge_touch_gesture_recogniser.handle_touch("up", 300, 300, 100);
}

describe("ShelfEdgeTouchGestureRecogniser", () => {
  it("short_still_touch_is_a_tap", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    expect(recogniser.handle_touch("down", 400, 200, 0)).toEqual([]);
    expect(recogniser.handle_touch("move", 404, 203, 50)).toEqual([]);
    expect(recogniser.handle_touch("up", 404, 203, 120)).toEqual([{ action_kind: "tap", touch_x: 400, touch_y: 200 }]);
  });

  it("long_press_without_movement_is_not_a_tap", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    recogniser.handle_touch("down", 400, 200, 0);
    expect(recogniser.handle_touch("up", 400, 200, 600)).toEqual([]);
  });

  it("horizontal_drag_emits_drag_shelf_by", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    recogniser.handle_touch("down", 100, 300, 0);
    // The first movement past 10 px decides the axis, and the shelf catches up with the finger at once.
    expect(recogniser.handle_touch("move", 106, 300, 10)).toEqual([]);
    expect(recogniser.handle_touch("move", 115, 302, 20)).toEqual([{ action_kind: "drag_shelf_by", delta_x: 15 }]);
    expect(recogniser.handle_touch("move", 105, 302, 30)).toEqual([{ action_kind: "drag_shelf_by", delta_x: -10 }]);
  });

  it("slow_release_does_not_start_momentum", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    recogniser.handle_touch("down", 100, 300, 0);
    // 100 px in 1 second is 0.1 px per ms.
    move_in_steps(recogniser, { touch_x: 100, touch_y: 300, now_ms: 0 }, { touch_x: 200, touch_y: 300 }, 100);
    const release_actions = recogniser.handle_touch("up", 200, 300, 1_000);
    expect(action_kinds(release_actions)).toEqual(["settle_shelf"]);
    expect(recogniser.advance_momentum(1_016)).toEqual([]);
  });

  it("release_after_the_finger_rests_does_not_start_momentum", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    recogniser.handle_touch("down", 100, 300, 0);
    move_in_steps(recogniser, { touch_x: 100, touch_y: 300, now_ms: 0 }, { touch_x: 300, touch_y: 300 }, 10);
    // The controller sends no Move while the finger rests, so the last Move is 200 ms before the Up.
    expect(action_kinds(recogniser.handle_touch("up", 300, 300, 300))).toEqual(["settle_shelf"]);
  });

  it("fast_release_starts_momentum", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    const release_actions = flick_right(recogniser);
    expect(release_actions).toEqual([{ action_kind: "start_momentum", velocity_x_px_per_ms: 2 }]);
    const momentum_actions = recogniser.advance_momentum(116);
    expect(action_kinds(momentum_actions)).toEqual(["drag_shelf_by"]);
    // The shelf moves on in the direction of the flick, slower than the finger moved.
    expect(sum_of_drag_deltas(momentum_actions)).toBeGreaterThan(0);
    expect(sum_of_drag_deltas(momentum_actions)).toBeLessThan(2 * 16);
  });

  it("momentum_decays_then_stops_and_settles_the_shelf", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    flick_right(recogniser);
    const momentum_actions: ShelfEdgeTouchGestureAction[] = [];
    for (let now_ms = 116; now_ms < 10_000 && !momentum_actions.some((action) => action.action_kind === "stop_momentum"); now_ms += 16) {
      momentum_actions.push(...recogniser.advance_momentum(now_ms));
    }
    expect(action_kinds(momentum_actions).slice(-2)).toEqual(["stop_momentum", "settle_shelf"]);
    expect(recogniser.advance_momentum(20_000)).toEqual([]);
  });

  it("down_during_momentum_stops_momentum", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    flick_right(recogniser);
    recogniser.advance_momentum(116);
    expect(recogniser.handle_touch("down", 500, 300, 130)).toEqual([{ action_kind: "stop_momentum" }]);
    expect(recogniser.advance_momentum(146)).toEqual([]);
  });

  it("touch_that_stops_momentum_settles_the_shelf_instead_of_a_tap", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    flick_right(recogniser);
    recogniser.handle_touch("down", 500, 300, 130);
    expect(recogniser.handle_touch("up", 500, 300, 200)).toEqual([{ action_kind: "settle_shelf" }]);
  });

  it("vertical_touch_that_stops_momentum_settles_the_shelf", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    flick_right(recogniser);
    recogniser.handle_touch("down", 500, 300, 130);
    move_in_steps(recogniser, { touch_x: 500, touch_y: 300, now_ms: 130 }, { touch_x: 500, touch_y: 320 }, 2);
    expect(recogniser.handle_touch("up", 500, 320, 200)).toEqual([{ action_kind: "settle_shelf" }]);
  });

  it("vertical_swipe_that_stops_momentum_settles_the_shelf_and_swipes", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    flick_right(recogniser);
    recogniser.handle_touch("down", 500, 300, 130);
    move_in_steps(recogniser, { touch_x: 500, touch_y: 300, now_ms: 130 }, { touch_x: 500, touch_y: 400 }, 10);
    expect(recogniser.handle_touch("up", 500, 400, 240)).toEqual([
      { action_kind: "settle_shelf" },
      { action_kind: "swipe_vertical", direction: "down", touch_x: 500, touch_y: 300 },
    ]);
  });

  it("momentum_stops_at_shelf_end", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    flick_right(recogniser);
    recogniser.advance_momentum(116);
    expect(recogniser.stop_momentum_at_shelf_end()).toEqual([
      { action_kind: "stop_momentum" },
      { action_kind: "settle_shelf" },
    ]);
    expect(recogniser.advance_momentum(132)).toEqual([]);
  });

  it("stop_momentum_at_shelf_end_without_momentum_emits_nothing", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    expect(recogniser.stop_momentum_at_shelf_end()).toEqual([]);
  });

  it("vertical_swipe_down_emits_swipe_vertical_down", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    recogniser.handle_touch("down", 400, 100, 0);
    move_in_steps(recogniser, { touch_x: 400, touch_y: 100, now_ms: 0 }, { touch_x: 405, touch_y: 200 }, 10);
    expect(recogniser.handle_touch("up", 405, 200, 100)).toEqual([
      { action_kind: "swipe_vertical", direction: "down", touch_x: 400, touch_y: 100 },
    ]);
  });

  it("vertical_swipe_up_emits_swipe_vertical_up", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    recogniser.handle_touch("down", 400, 300, 0);
    move_in_steps(recogniser, { touch_x: 400, touch_y: 300, now_ms: 0 }, { touch_x: 395, touch_y: 250 }, 10);
    expect(recogniser.handle_touch("up", 395, 250, 100)).toEqual([
      { action_kind: "swipe_vertical", direction: "up", touch_x: 400, touch_y: 300 },
    ]);
  });

  it("vertical_drag_emits_scroll_track_list_by_where_the_touch_started", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    recogniser.handle_touch("down", 400, 300, 0);
    // A finger moving up scrolls the list down, as on any touch list.
    expect(recogniser.handle_touch("move", 400, 288, 10)).toEqual([
      { action_kind: "scroll_track_list_by", delta_y: 12, touch_x: 400, touch_y: 300 },
    ]);
    expect(recogniser.handle_touch("move", 400, 293, 20)).toEqual([
      { action_kind: "scroll_track_list_by", delta_y: -5, touch_x: 400, touch_y: 300 },
    ]);
  });

  it("short_vertical_movement_below_swipe_distance_is_no_swipe", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    recogniser.handle_touch("down", 400, 100, 0);
    const move_actions = move_in_steps(recogniser, { touch_x: 400, touch_y: 100, now_ms: 0 }, { touch_x: 400, touch_y: 130 }, 3);
    // The movement scrolls a track list under the finger, but it is no swipe and no tap.
    expect(new Set(action_kinds(move_actions))).toEqual(new Set(["scroll_track_list_by"]));
    expect(recogniser.handle_touch("up", 400, 130, 30)).toEqual([]);
  });

  it("axis_is_locked_after_first_movement", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    recogniser.handle_touch("down", 100, 300, 0);
    const horizontal_actions = recogniser.handle_touch("move", 120, 300, 10);
    const later_vertical_actions = move_in_steps(
      recogniser,
      { touch_x: 120, touch_y: 300, now_ms: 10 },
      { touch_x: 122, touch_y: 500 },
      20,
    );
    const release_actions = recogniser.handle_touch("up", 122, 500, 1_000);
    const all_actions = [...horizontal_actions, ...later_vertical_actions, ...release_actions];
    expect(new Set(action_kinds(all_actions))).toEqual(new Set(["drag_shelf_by", "settle_shelf"]));
    expect(sum_of_drag_deltas(all_actions)).toBe(22);
  });

  it("move_and_up_without_down_emit_nothing", () => {
    const recogniser = new ShelfEdgeTouchGestureRecogniser();
    expect(recogniser.handle_touch("move", 300, 300, 0)).toEqual([]);
    expect(recogniser.handle_touch("up", 300, 300, 10)).toEqual([]);
  });
});
