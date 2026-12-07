/** After a touch on the Edge shelf, the Edge shelf does not follow the now-playing album for this long. */
export const EDGE_SHELF_TOUCH_HOLD_MS = 30_000;

/**
 * Returns true when the Edge shelf must move to the now-playing album.
 * That is when the album changed to an album, and the last touch is null or at least `EDGE_SHELF_TOUCH_HOLD_MS` ago.
 */
export function should_edge_shelf_follow_now_playing_album(
  previous_now_playing_album_id: string | null,
  now_playing_album_id: string | null,
  last_touch_ms: number | null,
  now_ms: number,
): boolean {
  if (now_playing_album_id === null || now_playing_album_id === previous_now_playing_album_id) {
    return false;
  }
  return last_touch_ms === null || now_ms - last_touch_ms >= EDGE_SHELF_TOUCH_HOLD_MS;
}
