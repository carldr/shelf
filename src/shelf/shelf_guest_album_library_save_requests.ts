/**
 * The guest albums that a tap on the "+" in this shelf window asked Spotify to add to the library.
 * While the request runs, the "+" shows a spinner and ignores taps. A failed request shows the "+" again.
 * A succeeded request hides the "+" until the shown albums confirm the save. Then the guest record itself hides the "+".
 * A request without an answer after 30 s shows the "+" again, for example when `shelf_app_state` reloaded and lost it.
 */
import { is_guest_album } from "../library/guest_album";
import type { SavedAlbum } from "../library/saved_album";

/** A save without an answer after this long shows the "+" again. */
const GUEST_ALBUM_LIBRARY_SAVE_TIME_LIMIT_MS = 30_000;

export interface ShelfGuestAlbumLibrarySaveRequestsOptions {
  /** Receives each change of `is_save_pending` and each success, so the "+" shows its spinner, its glyph, or hides. */
  on_save_requests_change: () => void;
  set_timeout: (callback: () => void, delay_ms: number) => ReturnType<typeof setTimeout>;
  clear_timeout: (timeout_handle: ReturnType<typeof setTimeout>) => void;
}

export class ShelfGuestAlbumLibrarySaveRequests {
  /** The pending save of each album, with its own number, so that an answer after the time limit does nothing. */
  private readonly pending_saves_by_album_id = new Map<
    string,
    { save_request_number: number; time_limit_handle: ReturnType<typeof setTimeout> }
  >();
  private readonly succeeded_save_album_ids = new Set<string>();
  private last_save_request_number = 0;

  constructor(private readonly save_requests_options: ShelfGuestAlbumLibrarySaveRequestsOptions) {}

  /** Whether this window asked Spotify to add the album, and Spotify did not answer yet. The "+" then shows the spinner. */
  is_save_pending(spotify_album_id: string): boolean {
    return this.pending_saves_by_album_id.has(spotify_album_id);
  }

  /** Whether Spotify added the album after a tap in this window, and the shown albums do not confirm it yet. */
  is_save_succeeded(spotify_album_id: string): boolean {
    return this.succeeded_save_album_ids.has(spotify_album_id);
  }

  /**
   * Sends the save request, unless one for the album is pending or succeeded. `send_save_guest_album_request`
   * resolves to whether Spotify added the album. A false answer, a rejection or no answer within 30 s shows the "+" again.
   */
  request_save(spotify_album_id: string, send_save_guest_album_request: () => Promise<boolean>): void {
    if (this.is_save_pending(spotify_album_id) || this.is_save_succeeded(spotify_album_id)) {
      return;
    }
    const { on_save_requests_change, set_timeout, clear_timeout } = this.save_requests_options;
    this.last_save_request_number += 1;
    const save_request_number = this.last_save_request_number;
    const finish_save = (album_saved: boolean) => {
      const pending_save = this.pending_saves_by_album_id.get(spotify_album_id);
      if (pending_save?.save_request_number !== save_request_number) {
        return;
      }
      clear_timeout(pending_save.time_limit_handle);
      this.pending_saves_by_album_id.delete(spotify_album_id);
      if (album_saved) {
        this.succeeded_save_album_ids.add(spotify_album_id);
      }
      on_save_requests_change();
    };
    this.pending_saves_by_album_id.set(spotify_album_id, {
      save_request_number,
      time_limit_handle: set_timeout(() => finish_save(false), GUEST_ALBUM_LIBRARY_SAVE_TIME_LIMIT_MS),
    });
    on_save_requests_change();
    send_save_guest_album_request().then(finish_save, (request_error: unknown) => {
      console.warn(`Shelf could not send the request to add the album ${spotify_album_id} to the library`, request_error);
      finish_save(false);
    });
  }

  /**
   * Forgets each succeeded save that the shown albums confirm: the album is a library album, a guest marked as saved,
   * or no longer shown. So a later guest of that album that is not saved shows the "+" again. Pending saves stay.
   */
  forget_succeeded_saves_that_shown_albums_confirm(shown_albums: readonly SavedAlbum[]): void {
    for (const succeeded_save_album_id of this.succeeded_save_album_ids) {
      const shown_album = shown_albums.find((saved_album) => saved_album.spotify_album_id === succeeded_save_album_id);
      if (!shown_album || !is_guest_album(shown_album) || shown_album.saved_in_spotify_library_since_sync === true) {
        this.succeeded_save_album_ids.delete(succeeded_save_album_id);
      }
    }
  }
}
