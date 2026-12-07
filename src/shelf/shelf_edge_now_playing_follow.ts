import type { SpotifyNowPlayingTrack } from "../spotify/spotify_now_playing_poller";

/** After the last touch, click or scroll on the Edge shelf, the shelf returns to the current album after this long. */
export const SHELF_EDGE_RETURN_TO_NOW_PLAYING_AFTER_MS = 30_000;

/**
 * Decides when the Edge shelf moves to the album Spotify plays. The shelf follows that album, or the user browses it.
 *
 * While the shelf follows, a new album that starts to play moves the shelf to it. Only a playing track counts:
 * a paused track, or no track, leaves the last playing album as it is, so a pause and a resume do not move the shelf.
 *
 * A touch, click or scroll starts browsing, and album changes then do not move the shelf.
 * `SHELF_EDGE_RETURN_TO_NOW_PLAYING_AFTER_MS` after the last one, the shelf returns to the current album,
 * playing or paused, and follows again. Without a current track it stays where it is, and follows again.
 */
export class ShelfEdgeNowPlayingAlbumFollower {
  private last_playing_album_id: string | null = null;
  /** The album of the current track, playing or paused, or null without a track. */
  private current_album_id: string | null = null;
  /** The time of the last touch, click or scroll while the user browses, or null while the shelf follows. */
  private last_interaction_ms: number | null = null;

  /** Returns the album to move to when the now-playing state changes, or null when the shelf stays where it is. */
  album_to_follow(now_playing_track: SpotifyNowPlayingTrack | null): string | null {
    this.current_album_id = now_playing_track?.spotify_album_id ?? null;
    if (!now_playing_track?.is_playing) {
      return null;
    }
    const previous_playing_album_id = this.last_playing_album_id;
    this.last_playing_album_id = now_playing_track.spotify_album_id;
    const album_changed = now_playing_track.spotify_album_id !== previous_playing_album_id;
    return album_changed && this.last_interaction_ms === null ? now_playing_track.spotify_album_id : null;
  }

  /** Starts browsing, or restarts its wait. */
  note_interaction(now_ms: number): void {
    this.last_interaction_ms = now_ms;
  }

  /**
   * Ends browsing once `SHELF_EDGE_RETURN_TO_NOW_PLAYING_AFTER_MS` have passed since the last interaction.
   * Returns the current album to move to, or null when browsing goes on or there is no current track.
   */
  album_to_return_to(now_ms: number): string | null {
    if (this.last_interaction_ms === null || now_ms - this.last_interaction_ms < SHELF_EDGE_RETURN_TO_NOW_PLAYING_AFTER_MS) {
      return null;
    }
    this.last_interaction_ms = null;
    if (this.current_album_id !== null) {
      // The shelf shows this album now, so a later resume of it is no new album.
      this.last_playing_album_id = this.current_album_id;
    }
    return this.current_album_id;
  }
}
