import type { SpotifyNowPlayingTrack } from "../spotify/spotify_now_playing_poller";

/** After the last browse interaction on a shelf, the shelf returns to the current album after this long. */
export const SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS = 30_000;

/**
 * Decides when a shelf moves to the album Spotify plays. The shelf follows that album, or the user browses it.
 * The popup shelf and the Edge shelf use the same rule.
 *
 * While the shelf follows, a new album that starts to play moves the shelf to it. Only a playing track counts:
 * a paused track, or no track, leaves the last playing album as it is, so a pause and a resume do not move the shelf.
 *
 * A browse interaction starts browsing, and album changes then do not move the shelf: a scroll, a drag, a swipe,
 * or a click on a spine. `SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS` after the last one, the shelf returns to the
 * current album, playing or paused, and follows again. Without a current track, the current album is the album of
 * the resumable paused track. Without both, the shelf stays where it is, and follows again.
 */
export class ShelfNowPlayingAlbumFollower {
  private last_playing_album_id: string | null = null;
  /** The album of the current track, playing or paused, or else of the resumable paused track, or null. */
  private current_album_id: string | null = null;
  /** The time of the last browse interaction while the user browses, or null while the shelf follows. */
  private last_interaction_ms: number | null = null;

  /**
   * Returns the album to move to when the now-playing state changes, or null when the shelf stays where it is.
   * `resumable_paused_album_id` is the album of the resumable paused track, or null without one.
   */
  album_to_follow(now_playing_track: SpotifyNowPlayingTrack | null, resumable_paused_album_id: string | null): string | null {
    this.current_album_id = now_playing_track?.spotify_album_id ?? resumable_paused_album_id;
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
   * Ends browsing. The shelf shows `spotify_album_id` now, so that album becomes the current and the last playing album.
   * A later play or resume of it is then no new album. Null means the shelf shows no current album.
   */
  start_following(spotify_album_id: string | null): void {
    this.last_interaction_ms = null;
    this.last_playing_album_id = spotify_album_id;
    this.current_album_id = spotify_album_id;
  }

  /**
   * Forgets the album of a play that failed. The shelf stays where it is. `current_album_id` becomes the current
   * and the last playing album, so the return goes to it, and a later play of it is no new album.
   * `current_album_id` is the album of the current track, else of the resumable paused track, else null.
   */
  forget_failed_play(current_album_id: string | null): void {
    this.last_playing_album_id = current_album_id;
    this.current_album_id = current_album_id;
  }

  is_following(): boolean {
    return this.last_interaction_ms === null;
  }

  /**
   * Ends browsing once `SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS` have passed since the last interaction.
   * Returns the current album to move to, or null when browsing goes on or there is no current track.
   */
  album_to_return_to(now_ms: number): string | null {
    if (this.last_interaction_ms === null || now_ms - this.last_interaction_ms < SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS) {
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

/** What `ShelfNowPlayingFollowController` uses from the clock, the timers and the shelf view. Tests give fakes. */
export interface ShelfNowPlayingFollowControllerDependencies {
  now_ms: () => number;
  set_timeout: (callback: () => void, delay_ms: number) => ReturnType<typeof setTimeout>;
  clear_timeout: (timeout_handle: ReturnType<typeof setTimeout>) => void;
  bring_album_to_middle_and_open: (spotify_album_id: string) => void;
  /** Closes the settings panel of the shelf view. */
  close_shelf_settings_panel: () => void;
}

/**
 * Moves a shelf to the album Spotify plays, by the rule of `ShelfNowPlayingAlbumFollower`.
 * It holds the timer that returns the shelf to the current album after the user stops browsing.
 */
export class ShelfNowPlayingFollowController {
  private readonly follower = new ShelfNowPlayingAlbumFollower();
  private return_to_now_playing_timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly dependencies: ShelfNowPlayingFollowControllerDependencies) {}

  /**
   * When a new album starts to play, the shelf brings it to the middle and opens it, unless the user browses.
   * `resumable_paused_album_id` is the album of the resumable paused track, or null without one.
   */
  apply_now_playing_track(now_playing_track: SpotifyNowPlayingTrack | null, resumable_paused_album_id: string | null): void {
    const album_to_follow = this.follower.album_to_follow(now_playing_track, resumable_paused_album_id);
    if (album_to_follow !== null) {
      this.dependencies.bring_album_to_middle_and_open(album_to_follow);
    }
  }

  /** Starts browsing, and restarts the wait before the shelf returns to the current album. */
  note_browse_interaction(): void {
    this.follower.note_interaction(this.dependencies.now_ms());
    this.clear_return_to_now_playing_timer();
    this.return_to_now_playing_timer = this.dependencies.set_timeout(
      () => this.return_to_now_playing_album(),
      SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS,
    );
  }

  /** Ends browsing at the album the shelf shows now, and cancels a pending return. */
  start_following(spotify_album_id: string | null): void {
    this.clear_return_to_now_playing_timer();
    this.follower.start_following(spotify_album_id);
  }

  /**
   * Forgets the album of a play that failed, and does not move the shelf now. A failed play starts the wait
   * before the return, as a browse interaction does. The shelf then returns to `current_album_id`.
   * See `ShelfNowPlayingAlbumFollower.forget_failed_play`.
   */
  forget_failed_play(current_album_id: string | null): void {
    this.follower.forget_failed_play(current_album_id);
    this.note_browse_interaction();
  }

  is_following(): boolean {
    return this.follower.is_following();
  }

  /** Closes the settings panel and brings the current album to the middle, playing or paused. */
  private return_to_now_playing_album(): void {
    this.return_to_now_playing_timer = undefined;
    const album_to_return_to = this.follower.album_to_return_to(this.dependencies.now_ms());
    if (album_to_return_to !== null) {
      this.dependencies.close_shelf_settings_panel();
      this.dependencies.bring_album_to_middle_and_open(album_to_return_to);
    }
  }

  private clear_return_to_now_playing_timer(): void {
    if (this.return_to_now_playing_timer !== undefined) {
      this.dependencies.clear_timeout(this.return_to_now_playing_timer);
      this.return_to_now_playing_timer = undefined;
    }
  }
}
