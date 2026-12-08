import type { SavedAlbum } from "../library/saved_album";

/**
 * The index of an album after the album list changes, for example when the guest joins or leaves.
 * An album still in the list gets its new index. For an album that left, the index stays where it was,
 * within the next list, so the shelf stays near the same place. An empty next list gives 0.
 */
export function find_album_index_in_next_album_list(
  previous_saved_albums: readonly SavedAlbum[],
  previous_album_index: number,
  next_album_indexes_by_spotify_album_id: ReadonlyMap<string, number>,
): number {
  const previous_album = previous_saved_albums[previous_album_index];
  const next_album_index = previous_album
    ? next_album_indexes_by_spotify_album_id.get(previous_album.spotify_album_id)
    : undefined;
  if (next_album_index !== undefined) {
    return next_album_index;
  }
  return Math.max(0, Math.min(previous_album_index, next_album_indexes_by_spotify_album_id.size - 1));
}
