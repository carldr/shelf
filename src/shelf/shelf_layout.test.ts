import { describe, expect, it } from "vitest";
import {
  compute_album_rect_x,
  compute_closed_album_left_x,
  compute_drag_travel_x_landing_on_nearest_album,
  compute_drawn_scroll_x,
  compute_scroll_x_centring_album,
  compute_scroll_x_centring_nearest_album,
  compute_scroll_x_range_with_centre_album_closed,
  compute_scroll_x_range_with_centre_album_open,
  ease_toward,
  find_closed_album_index_at,
  find_drawn_album_index_at,
  is_now_playing_marker_shown,
  type ShelfGeometry,
} from "./shelf_layout";

// Extra width of a fully open album: 200 - 20 = 180. Content starts at 10 + 90 = 100.
const shelf_geometry: ShelfGeometry = { spine_width: 20, cover_size: 200, edge_padding: 10 };

describe("shelf layout", () => {
  it("leaves room at both ends for a cover to open", () => {
    expect(compute_closed_album_left_x(0, shelf_geometry)).toBe(100);
  });

  it("finds the closed album under a point and clamps to the ends", () => {
    expect(find_closed_album_index_at(100, 5, shelf_geometry)).toBe(0);
    expect(find_closed_album_index_at(139, 5, shelf_geometry)).toBe(1);
    expect(find_closed_album_index_at(0, 5, shelf_geometry)).toBe(0);
    expect(find_closed_album_index_at(10_000, 5, shelf_geometry)).toBe(4);
  });

  it("opens an album centred on its spine and moves each side aside by half the extra width", () => {
    const opening_albums = [{ album_index: 2, open_amount: 1 }];
    // Album 2 closed: left 140, centre 150. Open: width 200, so left 50.
    expect(compute_album_rect_x(2, opening_albums, shelf_geometry)).toEqual({ left_x: 50, width: 200 });
    expect(compute_album_rect_x(1, opening_albums, shelf_geometry)).toEqual({ left_x: 30, width: 20 });
    expect(compute_album_rect_x(3, opening_albums, shelf_geometry)).toEqual({ left_x: 250, width: 20 });
  });

  it("keeps albums touching while two albums are part open", () => {
    const opening_albums = [
      { album_index: 2, open_amount: 0.25 },
      { album_index: 3, open_amount: 0.75 },
    ];
    const rects = [1, 2, 3, 4].map((album_index) => compute_album_rect_x(album_index, opening_albums, shelf_geometry));
    for (let rect_index = 1; rect_index < rects.length; rect_index += 1) {
      const previous_rect = rects[rect_index - 1];
      expect(rects[rect_index].left_x).toBeCloseTo(previous_rect.left_x + previous_rect.width);
    }
  });
});

describe("centring and hit testing", () => {
  it("scrolls so that an album's closed centre is in the middle of the view", () => {
    // Album 2 closed centre: 100 + 2 * 20 + 10 = 150. View 400 wide, so scroll 150 - 200 = -50.
    expect(compute_scroll_x_centring_album(2, 400, shelf_geometry)).toBe(-50);
  });

  it("with the centre album open, limits scrolling to the first and last album in the middle", () => {
    expect(compute_scroll_x_range_with_centre_album_open(5, 400, shelf_geometry)).toEqual({
      minimum_scroll_x: compute_scroll_x_centring_album(0, 400, shelf_geometry),
      maximum_scroll_x: compute_scroll_x_centring_album(4, 400, shelf_geometry),
    });
  });

  it("with the centre album closed, limits scrolling to the spines filling the view", () => {
    // 50 spines run from 100 to 1100. The first spine sits 10 from the left edge, the last 10 from the right edge.
    expect(compute_scroll_x_range_with_centre_album_closed(50, 400, shelf_geometry)).toEqual({
      minimum_scroll_x: 90,
      maximum_scroll_x: 710,
    });
  });

  it("with the centre album closed, keeps a shelf narrower than the view in its middle", () => {
    // 5 spines run from 100 to 200, so their middle, 150, sits at the middle of the view, 200.
    expect(compute_scroll_x_range_with_centre_album_closed(5, 400, shelf_geometry)).toEqual({
      minimum_scroll_x: -50,
      maximum_scroll_x: -50,
    });
  });

  it("draws the shelf with its ends at the edges of the view, open covers included", () => {
    // 50 closed spines run from 100 to 1100, so the drawn shelf runs from 90 to 1110.
    expect(compute_drawn_scroll_x(500, 50, [], 400, shelf_geometry)).toBe(500);
    expect(compute_drawn_scroll_x(-200, 50, [], 400, shelf_geometry)).toBe(90);
    expect(compute_drawn_scroll_x(2_000, 50, [], 400, shelf_geometry)).toBe(710);
    // An open first album grows 90 to the left, so the drawn shelf starts at 0.
    expect(compute_drawn_scroll_x(-200, 50, [{ album_index: 0, open_amount: 1 }], 400, shelf_geometry)).toBe(0);
  });

  it("draws a shelf narrower than the view in its middle", () => {
    // 5 closed spines run from 100 to 200; with padding, 90 to 210, whose middle is 150.
    expect(compute_drawn_scroll_x(-500, 5, [], 400, shelf_geometry)).toBe(-50);
  });

  it("finds the drawn album under a point, including the wide open cover", () => {
    const opening_albums = [{ album_index: 2, open_amount: 1 }];
    // Drawn: album 1 at 30–50, album 2 at 50–250, album 3 at 250–270.
    expect(find_drawn_album_index_at(40, 0, 4, opening_albums, shelf_geometry)).toBe(1);
    expect(find_drawn_album_index_at(60, 0, 4, opening_albums, shelf_geometry)).toBe(2);
    expect(find_drawn_album_index_at(249, 0, 4, opening_albums, shelf_geometry)).toBe(2);
    expect(find_drawn_album_index_at(255, 0, 4, opening_albums, shelf_geometry)).toBe(3);
    expect(find_drawn_album_index_at(5_000, 0, 4, opening_albums, shelf_geometry)).toBe(-1);
  });
});

describe("ease_toward", () => {
  it("covers 63 % of the distance in one time constant, in one step or many", () => {
    expect(ease_toward(0, 1, 100, 100)).toBeCloseTo(1 - Math.exp(-1));
    let value = 0;
    for (let frame = 0; frame < 10; frame += 1) value = ease_toward(value, 1, 10, 100);
    expect(value).toBeCloseTo(1 - Math.exp(-1));
  });

  it("shows the now-playing bar under the closed spine of the playing album", () => {
    expect(is_now_playing_marker_shown(4, true, [{ album_index: 7, open_amount: 1 }])).toBe(true);
    expect(is_now_playing_marker_shown(4, true, [{ album_index: 4, open_amount: 0 }])).toBe(true);
  });

  it("hides the now-playing bar while the playing album opens, is open, or closes", () => {
    expect(is_now_playing_marker_shown(4, true, [{ album_index: 4, open_amount: 0.3 }])).toBe(false);
    expect(is_now_playing_marker_shown(4, true, [{ album_index: 4, open_amount: 1 }])).toBe(false);
  });

  it("hides the now-playing bar while the playing album is off screen", () => {
    expect(is_now_playing_marker_shown(4, false, [])).toBe(false);
  });

  // With a view 300 wide, album i is centred at scroll_x 20 * i - 40.
  it("centres the album nearest the middle of the view", () => {
    const scroll_x_range = compute_scroll_x_range_with_centre_album_open(50, 300, shelf_geometry);
    expect(compute_scroll_x_centring_nearest_album(0, 50, 300, scroll_x_range, shelf_geometry)).toBe(0);
    expect(compute_scroll_x_centring_nearest_album(9, 50, 300, scroll_x_range, shelf_geometry)).toBe(0);
    expect(compute_scroll_x_centring_nearest_album(11, 50, 300, scroll_x_range, shelf_geometry)).toBe(20);
    expect(compute_scroll_x_centring_nearest_album(-11, 50, 300, scroll_x_range, shelf_geometry)).toBe(-20);
  });

  it("centres the end album when the scroll position is past an end of the shelf", () => {
    const scroll_x_range = compute_scroll_x_range_with_centre_album_open(50, 300, shelf_geometry);
    expect(compute_scroll_x_centring_nearest_album(-500, 50, 300, scroll_x_range, shelf_geometry)).toBe(-40);
    expect(compute_scroll_x_centring_nearest_album(5_000, 50, 300, scroll_x_range, shelf_geometry)).toBe(940);
  });

  it("keeps the centring scroll position in the scroll range of a closed shelf", () => {
    // With the centre album closed, the scroll range is 90 to 810.
    const scroll_x_range = compute_scroll_x_range_with_centre_album_closed(50, 300, shelf_geometry);
    expect(compute_scroll_x_centring_nearest_album(0, 50, 300, scroll_x_range, shelf_geometry)).toBe(90);
    expect(compute_scroll_x_centring_nearest_album(400, 50, 300, scroll_x_range, shelf_geometry)).toBe(400);
    expect(compute_scroll_x_centring_nearest_album(5_000, 50, 300, scroll_x_range, shelf_geometry)).toBe(810);
  });

  it("gives the drag travel that lands on the album nearest the free end of a flick, in both directions", () => {
    const scroll_x_range = compute_scroll_x_range_with_centre_album_open(50, 300, shelf_geometry);
    // A positive drag travel moves the content to the right, so it lowers the scroll position.
    for (const { free_drag_travel_x, landing_drag_travel_x } of [
      { free_drag_travel_x: 105, landing_drag_travel_x: 100 },
      { free_drag_travel_x: 95, landing_drag_travel_x: 100 },
      { free_drag_travel_x: 250, landing_drag_travel_x: 240 },
      { free_drag_travel_x: -107, landing_drag_travel_x: -100 },
      { free_drag_travel_x: -238, landing_drag_travel_x: -240 },
    ]) {
      const drag_travel_x = compute_drag_travel_x_landing_on_nearest_album(
        400,
        free_drag_travel_x,
        50,
        300,
        scroll_x_range,
        shelf_geometry,
      );
      expect(drag_travel_x).toBe(landing_drag_travel_x);
      expect(compute_scroll_x_centring_nearest_album(400 - drag_travel_x, 50, 300, scroll_x_range, shelf_geometry)).toBe(
        400 - drag_travel_x,
      );
    }
  });

  it("gives the drag travel that lands on the end album when a flick would pass an end of the shelf", () => {
    const scroll_x_range = compute_scroll_x_range_with_centre_album_open(50, 300, shelf_geometry);
    expect(compute_drag_travel_x_landing_on_nearest_album(400, 1_000, 50, 300, scroll_x_range, shelf_geometry)).toBe(440);
    expect(compute_drag_travel_x_landing_on_nearest_album(400, -2_000, 50, 300, scroll_x_range, shelf_geometry)).toBe(-540);
    expect(compute_drag_travel_x_landing_on_nearest_album(-40, 300, 50, 300, scroll_x_range, shelf_geometry)).toBe(0);
  });
});
