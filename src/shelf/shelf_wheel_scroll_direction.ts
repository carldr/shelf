/**
 * Which way a wheel event over the shelf scrolls. A sideways scroll moves the shelf. A vertical scroll acts on the album
 * under the pointer. The shelf canvas and the buttons on the open cover use this one rule.
 * A wheel event without movement gives null.
 */
export function choose_shelf_wheel_scroll_direction(delta_x: number, delta_y: number): "horizontal" | "vertical" | null {
  if (delta_x === 0 && delta_y === 0) {
    return null;
  }
  return Math.abs(delta_x) > Math.abs(delta_y) ? "horizontal" : "vertical";
}
