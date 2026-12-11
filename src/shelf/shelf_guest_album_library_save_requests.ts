/**
 * The guest albums that a tap on the "+" in this shelf window asked Spotify to add to the library.
 * The "+" of such an album hides at once, before Spotify answers. A failed request shows it again.
 * A succeeded request keeps it hidden until the shelf settles on another album. By then a broadcast marks the guest as saved.
 */
export class ShelfGuestAlbumLibrarySaveRequests {
  private readonly pending_save_album_ids = new Set<string>();
  private readonly succeeded_save_album_ids = new Set<string>();

  /** `on_save_requests_change` receives each change of `is_save_requested`. */
  constructor(private readonly on_save_requests_change: () => void) {}

  /** Whether this window asked Spotify to add the album, and Spotify did not refuse it. */
  is_save_requested(spotify_album_id: string): boolean {
    return this.pending_save_album_ids.has(spotify_album_id) || this.succeeded_save_album_ids.has(spotify_album_id);
  }

  /**
   * Sends the save request, unless one for the album is pending or succeeded. `send_save_guest_album_request`
   * resolves to whether Spotify added the album. A false answer or a rejection shows the "+" again.
   */
  request_save(spotify_album_id: string, send_save_guest_album_request: () => Promise<boolean>): void {
    if (this.is_save_requested(spotify_album_id)) {
      return;
    }
    this.pending_save_album_ids.add(spotify_album_id);
    this.on_save_requests_change();
    const finish_save = (album_saved: boolean) => {
      this.pending_save_album_ids.delete(spotify_album_id);
      if (album_saved) {
        this.succeeded_save_album_ids.add(spotify_album_id);
      } else {
        this.on_save_requests_change();
      }
    };
    send_save_guest_album_request().then(finish_save, (request_error: unknown) => {
      console.warn(`Shelf could not send the request to add the album ${spotify_album_id} to the library`, request_error);
      finish_save(false);
    });
  }

  /** Forgets the succeeded saves of every album other than the settled open album. Pending saves stay. */
  forget_succeeded_saves_of_other_albums(settled_open_album_id: string | null): void {
    for (const succeeded_save_album_id of this.succeeded_save_album_ids) {
      if (succeeded_save_album_id !== settled_open_album_id) {
        this.succeeded_save_album_ids.delete(succeeded_save_album_id);
      }
    }
  }
}
