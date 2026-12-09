import { describe, expect, it } from "vitest";
import { choose_shelf_vertical_swipe_action, type ShelfVerticalSwipeSituation } from "./shelf_vertical_swipe_action";

const closed_shelf_in_popup: ShelfVerticalSwipeSituation = {
  swipe_direction: "up",
  swiped_album_is_open: false,
  centre_album_is_open: false,
  album_can_turn_to_back: false,
  shelf_popup_window_can_hide: true,
};
const open_album_in_popup: ShelfVerticalSwipeSituation = {
  ...closed_shelf_in_popup,
  swiped_album_is_open: true,
  centre_album_is_open: true,
  album_can_turn_to_back: true,
};

describe("choose_shelf_vertical_swipe_action", () => {
  it("opens a spine on a swipe down", () => {
    expect(choose_shelf_vertical_swipe_action({ ...closed_shelf_in_popup, swipe_direction: "down" })).toBe("open_album");
  });

  it("turns the open album to its back on a swipe down, when it can turn", () => {
    expect(choose_shelf_vertical_swipe_action({ ...open_album_in_popup, swipe_direction: "down" })).toBe(
      "turn_album_to_back",
    );
    expect(
      choose_shelf_vertical_swipe_action({ ...open_album_in_popup, swipe_direction: "down", album_can_turn_to_back: false }),
    ).toBeNull();
  });

  it("puts the open album away on a swipe up", () => {
    expect(choose_shelf_vertical_swipe_action(open_album_in_popup)).toBe("put_cd_away");
  });

  it("hides the popup on a swipe up with no album open", () => {
    expect(choose_shelf_vertical_swipe_action(closed_shelf_in_popup)).toBe("hide_shelf_popup_window");
  });

  it("does not hide the popup on a swipe up over a spine while another album is open", () => {
    expect(choose_shelf_vertical_swipe_action({ ...closed_shelf_in_popup, centre_album_is_open: true })).toBeNull();
  });

  it("does nothing on the Edge on a swipe up with no album open", () => {
    expect(
      choose_shelf_vertical_swipe_action({ ...closed_shelf_in_popup, shelf_popup_window_can_hide: false }),
    ).toBeNull();
  });
});
