import type { VerticalSwipeDirection } from "./vertical_scroll_gesture_gate";

/** A touch that moves less than this from its Down point is a tap. The first movement past it decides the axis. */
export const TAP_MAXIMUM_MOVEMENT_PX = 10;
/** A touch held longer than this without movement is no tap. */
export const TAP_MAXIMUM_DURATION_MS = 500;
/** A vertical touch must move at least this far between Down and Up to be a swipe. */
export const SWIPE_MINIMUM_DISTANCE_PX = 40;
/** A horizontal drag released at this speed or faster continues with momentum. */
export const MOMENTUM_MINIMUM_VELOCITY_PX_PER_MS = 0.3;
/**
 * The momentum speed falls to 1/e of its value in this time.
 * A momentum that starts at speed v therefore travels v times this time in total.
 */
export const MOMENTUM_DECAY_TIME_CONSTANT_MS = 325;
/**
 * The momentum stops when less than this travel remains. The last step then moves the remainder,
 * so the momentum ends exactly at its total travel.
 */
export const MOMENTUM_STOP_REMAINING_TRAVEL_PX = 0.5;
/** The release speed is the finger's average speed over this last part of the touch. */
export const RELEASE_VELOCITY_SAMPLE_WINDOW_MS = 100;

export type ShelfEdgeTouchPhase = "down" | "move" | "up";

/**
 * What a touch on the Edge shelf does. Coordinates are CSS pixels of the `shelf_edge` page.
 * `touch_x` and `touch_y` of a swipe and a track list scroll are where the touch started.
 */
export type ShelfEdgeTouchGestureAction =
  /** A click on the element under the finger. */
  | { action_kind: "tap"; touch_x: number; touch_y: number }
  /** Moves the shelf content with the finger. A positive `delta_x` moves the content to the right. */
  | { action_kind: "drag_shelf_by"; delta_x: number }
  /**
   * The shelf continues to move after a flick. `advance_momentum` then gives its movement in each frame.
   * Without `aim_momentum_at_drag_travel_x`, the momentum moves the shelf by `free_drag_travel_x` in total.
   */
  | { action_kind: "start_momentum"; velocity_x_px_per_ms: number; free_drag_travel_x: number }
  /** The momentum ends, because it decayed or because a finger touched the shelf. */
  | { action_kind: "stop_momentum" }
  /** The shelf is free of the finger and of momentum, so it settles with the nearest album in the middle. */
  | { action_kind: "settle_shelf" }
  /** A vertical swipe, as one scroll down or up over the element where the touch started. */
  | { action_kind: "swipe_vertical"; direction: VerticalSwipeDirection; touch_x: number; touch_y: number }
  /** Scrolls a track list where the touch started. A positive `delta_y` scrolls the list down: the finger moved up. */
  | { action_kind: "scroll_track_list_by"; delta_y: number; touch_x: number; touch_y: number };

type TouchAxis = "undecided" | "horizontal" | "vertical";

interface ActiveTouch {
  down_x: number;
  down_y: number;
  down_ms: number;
  /** The point of the last action. It stays at the Down point until the axis is decided. */
  last_x: number;
  last_y: number;
  axis: TouchAxis;
  /** True when this touch stopped momentum. Such a touch is no tap. */
  stopped_momentum: boolean;
  /** The finger's positions in the last `RELEASE_VELOCITY_SAMPLE_WINDOW_MS`, oldest first. */
  recent_positions: { touch_x: number; touch_ms: number }[];
}

interface ShelfMomentum {
  /** The drag travel that the momentum has still to move. It is the speed times `MOMENTUM_DECAY_TIME_CONSTANT_MS`. */
  remaining_drag_travel_x: number;
  last_advance_ms: number;
}

/**
 * Turns the Edge's touch Down, Move and Up into shelf actions. It is pure: the caller gives each touch with
 * the time, and calls `advance_momentum` once per frame while momentum runs.
 */
export class ShelfEdgeTouchGestureRecogniser {
  private active_touch: ActiveTouch | null = null;
  private shelf_momentum: ShelfMomentum | null = null;

  handle_touch(
    touch_phase: ShelfEdgeTouchPhase,
    touch_x: number,
    touch_y: number,
    now_ms: number,
  ): ShelfEdgeTouchGestureAction[] {
    if (touch_phase === "down") {
      return this.handle_touch_down(touch_x, touch_y, now_ms);
    }
    if (!this.active_touch) {
      return [];
    }
    const move_actions = this.handle_touch_move(this.active_touch, touch_x, touch_y, now_ms);
    if (touch_phase === "move") {
      return move_actions;
    }
    const active_touch = this.active_touch;
    this.active_touch = null;
    return [...move_actions, ...this.handle_touch_up(active_touch, touch_x, touch_y, now_ms)];
  }

  /** Gives the shelf's momentum movement since the last call, and ends the momentum when it has decayed. */
  advance_momentum(now_ms: number): ShelfEdgeTouchGestureAction[] {
    const shelf_momentum = this.shelf_momentum;
    if (!shelf_momentum) {
      return [];
    }
    const elapsed_ms = Math.max(0, now_ms - shelf_momentum.last_advance_ms);
    const decay_factor = Math.exp(-elapsed_ms / MOMENTUM_DECAY_TIME_CONSTANT_MS);
    // The speed and the remaining travel decay together, so the step moves the decayed part of the remaining travel.
    const next_remaining_drag_travel_x = shelf_momentum.remaining_drag_travel_x * decay_factor;
    const momentum_stops = Math.abs(next_remaining_drag_travel_x) < MOMENTUM_STOP_REMAINING_TRAVEL_PX;
    // The last step moves all the remaining travel, so the momentum ends exactly at its total travel.
    const delta_x = momentum_stops
      ? shelf_momentum.remaining_drag_travel_x
      : shelf_momentum.remaining_drag_travel_x - next_remaining_drag_travel_x;
    shelf_momentum.remaining_drag_travel_x = next_remaining_drag_travel_x;
    shelf_momentum.last_advance_ms = now_ms;
    const momentum_actions: ShelfEdgeTouchGestureAction[] =
      delta_x === 0 ? [] : [{ action_kind: "drag_shelf_by", delta_x }];
    if (momentum_stops) {
      this.shelf_momentum = null;
      momentum_actions.push({ action_kind: "stop_momentum" }, { action_kind: "settle_shelf" });
    }
    return momentum_actions;
  }

  /**
   * Sets the total travel of the running momentum to `total_drag_travel_x`, and keeps its decay time.
   * The caller gives the travel that stops the shelf on an album, so no snap follows the momentum.
   * The start speed changes by the ratio of the new travel to the free travel. Without momentum, this does nothing.
   */
  aim_momentum_at_drag_travel_x(total_drag_travel_x: number): void {
    if (this.shelf_momentum) {
      this.shelf_momentum.remaining_drag_travel_x = total_drag_travel_x;
    }
  }

  /**
   * Stops the momentum when the shelf has reached its end and a momentum step did not move it.
   * Returns the stop and settle actions, or nothing when no momentum runs.
   */
  stop_momentum_at_shelf_end(): ShelfEdgeTouchGestureAction[] {
    if (!this.shelf_momentum) {
      return [];
    }
    this.shelf_momentum = null;
    return [{ action_kind: "stop_momentum" }, { action_kind: "settle_shelf" }];
  }

  /** A Down during momentum stops the shelf under the finger. A Down without an Up before it starts a new touch. */
  private handle_touch_down(touch_x: number, touch_y: number, now_ms: number): ShelfEdgeTouchGestureAction[] {
    const stopped_momentum = this.shelf_momentum !== null;
    this.shelf_momentum = null;
    this.active_touch = {
      down_x: touch_x,
      down_y: touch_y,
      down_ms: now_ms,
      last_x: touch_x,
      last_y: touch_y,
      axis: "undecided",
      stopped_momentum,
      recent_positions: [{ touch_x, touch_ms: now_ms }],
    };
    return stopped_momentum ? [{ action_kind: "stop_momentum" }] : [];
  }

  private handle_touch_move(
    active_touch: ActiveTouch,
    touch_x: number,
    touch_y: number,
    now_ms: number,
  ): ShelfEdgeTouchGestureAction[] {
    active_touch.recent_positions.push({ touch_x, touch_ms: now_ms });
    while (active_touch.recent_positions[0].touch_ms < now_ms - RELEASE_VELOCITY_SAMPLE_WINDOW_MS) {
      active_touch.recent_positions.shift();
    }
    if (active_touch.axis === "undecided") {
      const distance_x = touch_x - active_touch.down_x;
      const distance_y = touch_y - active_touch.down_y;
      if (Math.hypot(distance_x, distance_y) <= TAP_MAXIMUM_MOVEMENT_PX) {
        return [];
      }
      active_touch.axis = Math.abs(distance_x) >= Math.abs(distance_y) ? "horizontal" : "vertical";
    }
    const delta_x = touch_x - active_touch.last_x;
    const delta_y = touch_y - active_touch.last_y;
    active_touch.last_x = touch_x;
    active_touch.last_y = touch_y;
    if (active_touch.axis === "horizontal") {
      return delta_x === 0 ? [] : [{ action_kind: "drag_shelf_by", delta_x }];
    }
    return delta_y === 0
      ? []
      : [
          {
            action_kind: "scroll_track_list_by",
            delta_y: -delta_y,
            touch_x: active_touch.down_x,
            touch_y: active_touch.down_y,
          },
        ];
  }

  private handle_touch_up(
    active_touch: ActiveTouch,
    touch_x: number,
    touch_y: number,
    now_ms: number,
  ): ShelfEdgeTouchGestureAction[] {
    if (active_touch.axis === "horizontal") {
      const velocity_x_px_per_ms = this.compute_release_velocity_x(active_touch, touch_x, now_ms);
      if (Math.abs(velocity_x_px_per_ms) < MOMENTUM_MINIMUM_VELOCITY_PX_PER_MS) {
        return [{ action_kind: "settle_shelf" }];
      }
      const free_drag_travel_x = velocity_x_px_per_ms * MOMENTUM_DECAY_TIME_CONSTANT_MS;
      this.shelf_momentum = { remaining_drag_travel_x: free_drag_travel_x, last_advance_ms: now_ms };
      return [{ action_kind: "start_momentum", velocity_x_px_per_ms, free_drag_travel_x }];
    }
    if (active_touch.axis === "vertical") {
      // A touch that stopped momentum left the shelf between albums, so the shelf settles also after a vertical touch.
      const settle_actions: ShelfEdgeTouchGestureAction[] = active_touch.stopped_momentum
        ? [{ action_kind: "settle_shelf" }]
        : [];
      const distance_y = touch_y - active_touch.down_y;
      if (Math.abs(distance_y) < SWIPE_MINIMUM_DISTANCE_PX) {
        return settle_actions;
      }
      return [
        ...settle_actions,
        {
          action_kind: "swipe_vertical",
          direction: distance_y > 0 ? "down" : "up",
          touch_x: active_touch.down_x,
          touch_y: active_touch.down_y,
        },
      ];
    }
    if (active_touch.stopped_momentum) {
      return [{ action_kind: "settle_shelf" }];
    }
    if (now_ms - active_touch.down_ms > TAP_MAXIMUM_DURATION_MS) {
      return [];
    }
    return [{ action_kind: "tap", touch_x: active_touch.down_x, touch_y: active_touch.down_y }];
  }

  /**
   * The finger's average speed over the last `RELEASE_VELOCITY_SAMPLE_WINDOW_MS`. The controller sends no Move
   * while the finger rests, so a finger that rested before the Up has no older position in the window, and speed 0.
   */
  private compute_release_velocity_x(active_touch: ActiveTouch, touch_x: number, now_ms: number): number {
    const oldest_recent_position = active_touch.recent_positions[0];
    const elapsed_ms = now_ms - oldest_recent_position.touch_ms;
    return elapsed_ms > 0 ? (touch_x - oldest_recent_position.touch_x) / elapsed_ms : 0;
  }
}
