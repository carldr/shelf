import type { SavedAlbum } from "../library/saved_album";
import { find_closed_album_index_at, type ShelfGeometry } from "./shelf_layout";

/**
 * The index of an album after the album list changes, for example when the guest joins or leaves or a sync ends.
 * An album still in the list gets its new index. An album that left gets the index after the nearest album before it
 * that is still in the list, so the album after it takes its place. An empty next list gives 0.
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
  let index_after_nearest_album_before = 0;
  for (let earlier_album_index = previous_album_index - 1; earlier_album_index >= 0; earlier_album_index -= 1) {
    const earlier_next_album_index = next_album_indexes_by_spotify_album_id.get(
      previous_saved_albums[earlier_album_index].spotify_album_id,
    );
    if (earlier_next_album_index !== undefined) {
      index_after_nearest_album_before = earlier_next_album_index + 1;
      break;
    }
  }
  return Math.max(0, Math.min(index_after_nearest_album_before, next_album_indexes_by_spotify_album_id.size - 1));
}

/**
 * Moves per-album values, such as open amounts, from the indexes of the previous list to those of the next list.
 * An album still in the list keeps its value. The value of an album that left goes to the album that takes its index,
 * unless that album has a value of its own. So when one guest replaces another, the new guest is open as the old one was.
 */
export function carry_album_index_values_into_next_album_list<AlbumIndexValue>(
  previous_saved_albums: readonly SavedAlbum[],
  previous_values_by_album_index: ReadonlyMap<number, AlbumIndexValue>,
  next_album_indexes_by_spotify_album_id: ReadonlyMap<string, number>,
): Map<number, AlbumIndexValue> {
  const next_values_by_album_index = new Map<number, AlbumIndexValue>();
  const values_of_albums_that_left: [number, AlbumIndexValue][] = [];
  for (const [previous_album_index, album_index_value] of previous_values_by_album_index) {
    const previous_album = previous_saved_albums[previous_album_index];
    const next_album_index = previous_album
      ? next_album_indexes_by_spotify_album_id.get(previous_album.spotify_album_id)
      : undefined;
    if (next_album_index === undefined) {
      values_of_albums_that_left.push([previous_album_index, album_index_value]);
    } else {
      next_values_by_album_index.set(next_album_index, album_index_value);
    }
  }
  if (next_album_indexes_by_spotify_album_id.size === 0) {
    return next_values_by_album_index;
  }
  for (const [previous_album_index, album_index_value] of values_of_albums_that_left) {
    const next_album_index = find_album_index_in_next_album_list(
      previous_saved_albums,
      previous_album_index,
      next_album_indexes_by_spotify_album_id,
    );
    if (!next_values_by_album_index.has(next_album_index)) {
      next_values_by_album_index.set(next_album_index, album_index_value);
    }
  }
  return next_values_by_album_index;
}

/**
 * The scroll position after the album list changes, so that the album in the middle of the view stays there.
 * It moves by one spine for each place that album moves. The renderer calls it for the eased scroll position
 * and for the scroll target separately, because each can have another album in the middle.
 */
export function compute_scroll_x_after_album_list_change(
  scroll_x: number,
  previous_saved_albums: readonly SavedAlbum[],
  next_album_indexes_by_spotify_album_id: ReadonlyMap<string, number>,
  view_width: number,
  shelf_geometry: ShelfGeometry,
): number {
  const previous_centre_album_index = find_closed_album_index_at(
    scroll_x + view_width / 2,
    previous_saved_albums.length,
    shelf_geometry,
  );
  const next_centre_album_index = find_album_index_in_next_album_list(
    previous_saved_albums,
    previous_centre_album_index,
    next_album_indexes_by_spotify_album_id,
  );
  return scroll_x + (next_centre_album_index - previous_centre_album_index) * shelf_geometry.spine_width;
}
