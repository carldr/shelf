import type { VerticalSwipeDirection } from "./vertical_scroll_gesture_gate";

/** What one vertical swipe or scroll over an album on the shelf does. */
export type ShelfVerticalSwipeAction = "turn_album_to_back" | "put_cd_away" | "open_album" | "hide_shelf_popup_window";

export interface ShelfVerticalSwipeSituation {
  swipe_direction: VerticalSwipeDirection;
  /** The swiped album is the open centre album. */
  swiped_album_is_open: boolean;
  /** An album is open in the middle of the shelf, under the swipe or not. */
  centre_album_is_open: boolean;
  /** The open album can turn to show its track list. */
  album_can_turn_to_back: boolean;
  /** The shelf view is in the popup, which has a window to hide. The Edge shelf has none. */
  shelf_popup_window_can_hide: boolean;
}

/**
 * A swipe down goes spine → open cover → back, and a swipe up goes back → cover → put away.
 * In the popup, a swipe up with no album open hides the popup. Returns null for a swipe that does nothing.
 * The back of a turned album handles its own swipes, so this does not see them.
 */
export function choose_shelf_vertical_swipe_action(situation: ShelfVerticalSwipeSituation): ShelfVerticalSwipeAction | null {
  const { swipe_direction, swiped_album_is_open } = situation;
  if (swiped_album_is_open && swipe_direction === "down") {
    return situation.album_can_turn_to_back ? "turn_album_to_back" : null;
  }
  if (swiped_album_is_open && swipe_direction === "up") {
    return "put_cd_away";
  }
  if (swipe_direction === "down") {
    return "open_album";
  }
  return !situation.centre_album_is_open && situation.shelf_popup_window_can_hide ? "hide_shelf_popup_window" : null;
}
