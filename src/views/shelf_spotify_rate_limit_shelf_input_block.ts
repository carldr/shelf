import type { ShelfView } from "./shelf_view";

/** The `ShelfView` methods that `shelf_edge_main.ts` calls for the touch gestures on the Edge. */
export type ShelfViewTouchGestureMethods = Pick<
  ShelfView,
  | "tap_at"
  | "drag_shelf_by"
  | "find_horizontal_drag_target_at"
  | "settle_shelf"
  | "compute_momentum_drag_travel_x_landing_on_nearest_album"
  | "swipe_vertically_at"
  | "find_scrolling_track_list_at"
  | "scroll_track_list_by"
>;

export interface ShelfSpotifyRateLimitShelfInputBlockOptions {
  /** True while Spotify's rate-limit block lasts. */
  is_shelf_input_blocked: () => boolean;
  /** The element under a touch at a page point, or null. */
  find_element_at: (touch_x: number, touch_y: number) => Element | null;
  /** True for the settings icon, the settings panel and the layer that closes the panel. They work during a block. */
  is_shelf_settings_element: (element: Element) => boolean;
}

/**
 * Wraps the touch gesture methods of a shelf view. While the rate-limit block lasts, a gesture on the shelf does nothing,
 * and it calls no inner method, so it is no browse interaction. A tap on the settings icon or panel still acts.
 * A drag on the open settings panel still closes it. Settling the shelf is no user input, so it always acts.
 */
export function block_shelf_touch_gestures_while_spotify_rate_limited(
  shelf_touch_gesture_methods: ShelfViewTouchGestureMethods,
  input_block_options: ShelfSpotifyRateLimitShelfInputBlockOptions,
): ShelfViewTouchGestureMethods {
  const { is_shelf_input_blocked, find_element_at, is_shelf_settings_element } = input_block_options;
  return {
    tap_at(touch_x, touch_y) {
      const tapped_element = find_element_at(touch_x, touch_y);
      if (!is_shelf_input_blocked() || (tapped_element && is_shelf_settings_element(tapped_element))) {
        shelf_touch_gesture_methods.tap_at(touch_x, touch_y);
      }
    },
    drag_shelf_by(delta_x) {
      return is_shelf_input_blocked() ? false : shelf_touch_gesture_methods.drag_shelf_by(delta_x);
    },
    find_horizontal_drag_target_at(touch_x, touch_y) {
      const horizontal_drag_target = shelf_touch_gesture_methods.find_horizontal_drag_target_at(touch_x, touch_y);
      return is_shelf_input_blocked() && horizontal_drag_target === "shelf" ? "nothing" : horizontal_drag_target;
    },
    settle_shelf: () => shelf_touch_gesture_methods.settle_shelf(),
    // The landing of a flick moves nothing by itself, so it always acts, as settling does.
    compute_momentum_drag_travel_x_landing_on_nearest_album: (free_drag_travel_x) =>
      shelf_touch_gesture_methods.compute_momentum_drag_travel_x_landing_on_nearest_album(free_drag_travel_x),
    swipe_vertically_at(swipe_direction, touch_x, touch_y) {
      if (!is_shelf_input_blocked()) {
        shelf_touch_gesture_methods.swipe_vertically_at(swipe_direction, touch_x, touch_y);
      }
    },
    find_scrolling_track_list_at(touch_x, touch_y) {
      return is_shelf_input_blocked() ? null : shelf_touch_gesture_methods.find_scrolling_track_list_at(touch_x, touch_y);
    },
    // The Edge finds the track list once per touch, so a block that starts during the touch stops it here, at each move.
    scroll_track_list_by(scrolling_track_list, delta_y) {
      return is_shelf_input_blocked() ? false : shelf_touch_gesture_methods.scroll_track_list_by(scrolling_track_list, delta_y);
    },
  };
}

/**
 * Whether the shelf view drops a DOM click, key press or wheel event during the rate-limit block.
 * It drops each one outside the settings icon and panel. Escape always passes, so Esc still hides the popup.
 * Tab and Shift+Tab always pass, so the focus can move to the settings icon.
 * A dropped click or wheel event is no browse interaction.
 */
export function is_shelf_dom_event_dropped_while_spotify_rate_limited(shelf_dom_event: {
  shelf_input_blocked: boolean;
  event_target_is_shelf_settings_element: boolean;
  /** The key of a key press, or null for a click or a wheel event. */
  pressed_key: string | null;
}): boolean {
  return (
    shelf_dom_event.shelf_input_blocked &&
    !shelf_dom_event.event_target_is_shelf_settings_element &&
    shelf_dom_event.pressed_key !== "Escape" &&
    shelf_dom_event.pressed_key !== "Tab"
  );
}
