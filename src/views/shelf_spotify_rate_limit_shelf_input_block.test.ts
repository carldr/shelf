import { describe, expect, it } from "vitest";
import {
  block_shelf_touch_gestures_while_spotify_rate_limited,
  is_shelf_dom_event_dropped_while_spotify_rate_limited,
  type ShelfViewTouchGestureMethods,
} from "./shelf_spotify_rate_limit_shelf_input_block";

/** Two stand-in elements. The fake page has the settings icon at x < 100, and the shelf everywhere else. */
const FAKE_SETTINGS_ICON_ELEMENT = { fake_element_name: "settings_icon" } as unknown as Element;
const FAKE_SHELF_ELEMENT = { fake_element_name: "shelf" } as unknown as Element;

/**
 * The guarded gesture methods over fakes. The inner methods record each call and count a browse interaction
 * where the real shelf view does: a drag and a swipe. `set_blocked` starts or ends the rate-limit block.
 */
function create_guarded_touch_gesture_methods_with_fakes() {
  const inner_calls: string[] = [];
  let browse_interaction_count = 0;
  let shelf_input_blocked = false;
  const inner_touch_gesture_methods: ShelfViewTouchGestureMethods = {
    tap_at: (touch_x) => inner_calls.push(`tap_at ${touch_x}`),
    drag_shelf_by: (delta_x) => {
      browse_interaction_count += 1;
      inner_calls.push(`drag_shelf_by ${delta_x}`);
      return true;
    },
    find_horizontal_drag_target_at: (touch_x) => (touch_x < 100 ? "nothing" : touch_x > 900 ? "shelf_settings_panel" : "shelf"),
    settle_shelf: () => inner_calls.push("settle_shelf"),
    compute_momentum_drag_travel_x_landing_on_nearest_album: (free_drag_travel_x) => free_drag_travel_x - 5,
    swipe_vertically_at: (swipe_direction) => {
      browse_interaction_count += 1;
      inner_calls.push(`swipe_vertically_at ${swipe_direction}`);
    },
    find_scrolling_track_list_at: () => ({ fake_element_name: "track_list" }) as unknown as HTMLElement,
    scroll_track_list_by: (_scrolling_track_list, delta_y) => {
      inner_calls.push(`scroll_track_list_by ${delta_y}`);
      return true;
    },
  };
  const guarded_touch_gesture_methods = block_shelf_touch_gestures_while_spotify_rate_limited(inner_touch_gesture_methods, {
    is_shelf_input_blocked: () => shelf_input_blocked,
    find_element_at: (touch_x) => (touch_x < 100 ? FAKE_SETTINGS_ICON_ELEMENT : FAKE_SHELF_ELEMENT),
    is_shelf_settings_element: (element) => element === FAKE_SETTINGS_ICON_ELEMENT,
  });
  return {
    guarded_touch_gesture_methods,
    inner_calls,
    read_browse_interaction_count: () => browse_interaction_count,
    set_blocked: (blocked: boolean) => (shelf_input_blocked = blocked),
  };
}

describe("block_shelf_touch_gestures_while_spotify_rate_limited", () => {
  it("passes_every_gesture_through_while_no_block_lasts", () => {
    const { guarded_touch_gesture_methods, inner_calls, read_browse_interaction_count } =
      create_guarded_touch_gesture_methods_with_fakes();
    guarded_touch_gesture_methods.tap_at(500, 10);
    expect(guarded_touch_gesture_methods.drag_shelf_by(20)).toBe(true);
    guarded_touch_gesture_methods.swipe_vertically_at("down", 500, 10);
    expect(guarded_touch_gesture_methods.find_horizontal_drag_target_at(500, 10)).toBe("shelf");
    expect(guarded_touch_gesture_methods.find_scrolling_track_list_at(500, 10)).not.toBeNull();
    expect(inner_calls).toEqual(["tap_at 500", "drag_shelf_by 20", "swipe_vertically_at down"]);
    expect(read_browse_interaction_count()).toBe(2);
  });

  it("during_a_block_ignores_taps_drags_swipes_and_track_list_scrolls_on_the_shelf_and_counts_no_browse_interaction", () => {
    const { guarded_touch_gesture_methods, inner_calls, read_browse_interaction_count, set_blocked } =
      create_guarded_touch_gesture_methods_with_fakes();
    set_blocked(true);
    guarded_touch_gesture_methods.tap_at(500, 10);
    expect(guarded_touch_gesture_methods.find_horizontal_drag_target_at(500, 10)).toBe("nothing");
    expect(guarded_touch_gesture_methods.drag_shelf_by(20)).toBe(false);
    guarded_touch_gesture_methods.swipe_vertically_at("down", 500, 10);
    guarded_touch_gesture_methods.swipe_vertically_at("up", 50, 10);
    expect(guarded_touch_gesture_methods.find_scrolling_track_list_at(500, 10)).toBeNull();
    expect(inner_calls).toEqual([]);
    expect(read_browse_interaction_count()).toBe(0);
  });

  it("during_a_block_a_tap_reaches_the_settings_and_a_drag_on_the_open_settings_panel_still_counts", () => {
    const { guarded_touch_gesture_methods, inner_calls, set_blocked } = create_guarded_touch_gesture_methods_with_fakes();
    set_blocked(true);
    guarded_touch_gesture_methods.tap_at(50, 10);
    expect(guarded_touch_gesture_methods.find_horizontal_drag_target_at(950, 10)).toBe("shelf_settings_panel");
    expect(guarded_touch_gesture_methods.find_horizontal_drag_target_at(50, 10)).toBe("nothing");
    guarded_touch_gesture_methods.settle_shelf();
    expect(inner_calls).toEqual(["tap_at 50", "settle_shelf"]);
    expect(guarded_touch_gesture_methods.compute_momentum_drag_travel_x_landing_on_nearest_album(300)).toBe(295);
  });

  it("a_block_that_starts_while_a_finger_scrolls_a_track_list_stops_the_scroll_at_the_next_move", () => {
    const { guarded_touch_gesture_methods, inner_calls, set_blocked } = create_guarded_touch_gesture_methods_with_fakes();
    const scrolling_track_list = guarded_touch_gesture_methods.find_scrolling_track_list_at(500, 10)!;
    expect(guarded_touch_gesture_methods.scroll_track_list_by(scrolling_track_list, 12)).toBe(true);
    set_blocked(true);
    expect(guarded_touch_gesture_methods.scroll_track_list_by(scrolling_track_list, 12)).toBe(false);
    expect(inner_calls).toEqual(["scroll_track_list_by 12"]);
  });

  it("acts_again_on_the_shelf_once_the_block_ends", () => {
    const { guarded_touch_gesture_methods, inner_calls, set_blocked } = create_guarded_touch_gesture_methods_with_fakes();
    set_blocked(true);
    guarded_touch_gesture_methods.tap_at(500, 10);
    set_blocked(false);
    guarded_touch_gesture_methods.tap_at(500, 10);
    expect(inner_calls).toEqual(["tap_at 500"]);
  });
});

describe("is_shelf_dom_event_dropped_while_spotify_rate_limited", () => {
  it("drops_clicks_wheel_events_and_keys_outside_the_settings_during_a_block_but_never_Escape_or_Tab", () => {
    const is_dropped = (
      shelf_input_blocked: boolean,
      event_target_is_shelf_settings_element: boolean,
      pressed_key: string | null,
    ) => is_shelf_dom_event_dropped_while_spotify_rate_limited({ shelf_input_blocked, event_target_is_shelf_settings_element, pressed_key });
    expect(is_dropped(true, false, null)).toBe(true);
    expect(is_dropped(true, false, "Enter")).toBe(true);
    expect(is_dropped(true, false, " ")).toBe(true);
    expect(is_dropped(true, false, "ArrowLeft")).toBe(true);
    expect(is_dropped(true, false, "Escape")).toBe(false);
    // Tab and Shift+Tab both have the key "Tab". They move the focus, for example to the settings icon.
    expect(is_dropped(true, false, "Tab")).toBe(false);
    expect(is_dropped(true, true, null)).toBe(false);
    expect(is_dropped(true, true, "Enter")).toBe(false);
    expect(is_dropped(false, false, null)).toBe(false);
    expect(is_dropped(false, false, "Enter")).toBe(false);
  });
});
