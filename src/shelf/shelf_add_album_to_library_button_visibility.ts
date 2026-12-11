import { shows_not_in_library_mark } from "../library/guest_album";
import type { SavedAlbum } from "../library/saved_album";

/**
 * Whether the "+" button that adds the album to the library shows on the open cover. It shows only on a settled open album
 * that is not in the library, and only while that album shows its cover. A turning or turned album hides it, as it hides
 * the spin button. After a tap on the "+" in this window, it hides when Spotify has added the album.
 */
export function shows_add_album_to_library_button(
  settled_open_album: SavedAlbum | null,
  settled_open_album_is_turned: boolean,
  album_save_succeeded_in_this_window: boolean,
): boolean {
  return (
    settled_open_album !== null &&
    !settled_open_album_is_turned &&
    !album_save_succeeded_in_this_window &&
    shows_not_in_library_mark(settled_open_album)
  );
}
