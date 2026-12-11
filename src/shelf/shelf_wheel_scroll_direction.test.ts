import { describe, expect, it } from "vitest";
import { choose_shelf_wheel_scroll_direction } from "./shelf_wheel_scroll_direction";

describe("choose_shelf_wheel_scroll_direction", () => {
  it("a_wheel_scroll_more_sideways_than_vertical_moves_the_shelf", () => {
    expect(choose_shelf_wheel_scroll_direction(12, 3)).toBe("horizontal");
    expect(choose_shelf_wheel_scroll_direction(-12, 0)).toBe("horizontal");
  });

  it("a_wheel_scroll_at_least_as_vertical_as_sideways_acts_on_the_album", () => {
    expect(choose_shelf_wheel_scroll_direction(3, 12)).toBe("vertical");
    expect(choose_shelf_wheel_scroll_direction(5, -5)).toBe("vertical");
  });

  it("a_wheel_event_without_movement_does_nothing", () => {
    expect(choose_shelf_wheel_scroll_direction(0, 0)).toBeNull();
  });
});
