import type { SpotifyNowPlayingTrack } from "../spotify/spotify_now_playing_poller";

/** After a touch on the Edge shelf, the Edge shelf does not follow the now-playing album for this long. */
export const SHELF_EDGE_TOUCH_HOLD_MS = 30_000;

/**
 * Returns true when the Edge shelf must move to the now-playing album.
 * That is when the album changed to an album, and the last touch is null or at least `SHELF_EDGE_TOUCH_HOLD_MS` ago.
 */
export function should_shelf_edge_follow_now_playing_album(
  previous_now_playing_album_id: string | null,
  now_playing_album_id: string | null,
  last_touch_ms: number | null,
  now_ms: number,
): boolean {
  if (now_playing_album_id === null || now_playing_album_id === previous_now_playing_album_id) {
    return false;
  }
  return last_touch_ms === null || now_ms - last_touch_ms >= SHELF_EDGE_TOUCH_HOLD_MS;
}

/**
 * Finds the album that the Edge shelf must move to when the now-playing state changes.
 * Only a playing track counts: a paused track, or no track, leaves the last playing album as it is.
 * So a pause and a resume of the same album do not move the shelf.
 */
export class ShelfEdgeNowPlayingAlbumFollower {
  private last_playing_album_id: string | null = null;

  /** Returns the album to move to, or null when the shelf stays where it is. */
  album_to_follow(
    now_playing_track: SpotifyNowPlayingTrack | null,
    last_touch_ms: number | null,
    now_ms: number,
  ): string | null {
    if (!now_playing_track?.is_playing) {
      return null;
    }
    const previous_playing_album_id = this.last_playing_album_id;
    this.last_playing_album_id = now_playing_track.spotify_album_id;
    return should_shelf_edge_follow_now_playing_album(
      previous_playing_album_id,
      now_playing_track.spotify_album_id,
      last_touch_ms,
      now_ms,
    )
      ? now_playing_track.spotify_album_id
      : null;
  }
}
