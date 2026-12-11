import { shows_not_in_library_mark } from "../library/guest_album";
import type { SavedAlbum } from "../library/saved_album";

/**
 * Whether the "not in library" mark shows on the open cover. It shows only on a settled open album that is not
 * in the library, and only while that album shows its cover. A turning or turned album hides it, as it hides the spin button.
 */
export function shows_not_in_library_cover_mark(
  settled_open_album: SavedAlbum | null,
  settled_open_album_is_turned: boolean,
): boolean {
  return settled_open_album !== null && !settled_open_album_is_turned && shows_not_in_library_mark(settled_open_album);
}
