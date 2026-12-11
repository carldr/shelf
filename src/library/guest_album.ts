import type { SpotifyPlayerAlbum } from "../spotify/spotify_now_playing_poller";
import { convert_spotify_saved_album_item, type SavedAlbum } from "./saved_album";

/**
 * The album of the current track, playing or paused, when the library does not hold it.
 * The shelf shows it as a guest CD in the middle of the album list. It is never written to albums.json.
 */
export interface GuestAlbum extends SavedAlbum {
  is_guest_album: true;
  /**
   * True once the cover cache holds the guest's cover. Until then the guest shows a neutral insert and spine.
   * When the cover cache fails, it is also true, and `cover_image_url` is null, so the shelves read no cover file.
   */
  guest_cover_cached: boolean;
  /** Whether the user saved the album in Spotify after the last sync. Null until Shelf checks. */
  saved_in_spotify_library_since_sync: boolean | null;
}

export function is_guest_album(saved_album: SavedAlbum): saved_album is GuestAlbum {
  return (saved_album as Partial<GuestAlbum>).is_guest_album === true;
}

/** A guest album whose cover the cache does not hold yet. It shows a neutral insert, so Shelf reads no cover file for it. */
export function is_uncached_guest_album(saved_album: SavedAlbum): boolean {
  return is_guest_album(saved_album) && !saved_album.guest_cover_cached;
}

/**
 * The guest record of the player's album. The player gives no tracks, so the back of the guest reads them from Spotify.
 * The guest has no save date, so `added_at` is empty.
 */
export function convert_spotify_player_album_to_guest_album(spotify_player_album: SpotifyPlayerAlbum): GuestAlbum {
  return {
    ...convert_spotify_saved_album_item({ added_at: "", album: spotify_player_album }),
    album_tracks: null,
    album_track_count: spotify_player_album.total_tracks,
    cover_dominant_colour: null,
    is_guest_album: true,
    guest_cover_cached: false,
    saved_in_spotify_library_since_sync: null,
  };
}

/**
 * The sorted library with the guest at index `floor(album_count / 2)`. Without a guest, or when the list already holds
 * the guest's album, it returns the same list. That happens for a moment when a sync removes the playing album:
 * the guest broadcast arrives before the library broadcast without that album.
 */
export function insert_guest_album_into_sorted_albums(
  sorted_saved_albums: readonly SavedAlbum[],
  guest_album: GuestAlbum | null,
): readonly SavedAlbum[] {
  if (
    !guest_album ||
    sorted_saved_albums.some((saved_album) => saved_album.spotify_album_id === guest_album.spotify_album_id)
  ) {
    return sorted_saved_albums;
  }
  const guest_album_index = Math.floor(sorted_saved_albums.length / 2);
  return [
    ...sorted_saved_albums.slice(0, guest_album_index),
    guest_album,
    ...sorted_saved_albums.slice(guest_album_index),
  ];
}

/**
 * Whether the next sorted library differs from the previous one only by the guest's album, which it now holds.
 * That happens when Shelf adds the album after a tap on the "+" or after the check finds it saved.
 * The shelf then keeps its place, because the guest's album only moves from the middle to its sorted place.
 */
export function is_library_change_that_takes_in_guest_album(
  previous_sorted_saved_albums: readonly SavedAlbum[],
  next_sorted_saved_albums: readonly SavedAlbum[],
  guest_album: GuestAlbum | null,
): boolean {
  if (!guest_album || next_sorted_saved_albums.length !== previous_sorted_saved_albums.length + 1) {
    return false;
  }
  const previous_album_ids = new Set(previous_sorted_saved_albums.map((saved_album) => saved_album.spotify_album_id));
  return (
    !previous_album_ids.has(guest_album.spotify_album_id) &&
    next_sorted_saved_albums.every(
      (saved_album) =>
        saved_album.spotify_album_id === guest_album.spotify_album_id || previous_album_ids.has(saved_album.spotify_album_id),
    )
  );
}

/**
 * Whether two guests are equal in every field. Each broadcast arrives in a shelf window as a new object,
 * so the window compares the fields and not the objects.
 */
export function is_same_guest_album(first_guest_album: GuestAlbum | null, second_guest_album: GuestAlbum | null): boolean {
  return JSON.stringify(first_guest_album) === JSON.stringify(second_guest_album);
}

/** Whether the shelf marks the album as not in the library: true for a guest, unless the user saved it after the last sync. */
export function shows_not_in_library_mark(saved_album: SavedAlbum): boolean {
  return is_guest_album(saved_album) && saved_album.saved_in_spotify_library_since_sync !== true;
}
