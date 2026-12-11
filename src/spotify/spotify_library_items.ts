import { SpotifyRateLimitedError, SpotifyWebApiError, type SpotifyWebApiClient } from "./spotify_web_api_client";

/** The `/me/library` endpoints take at most this many URIs in one request. */
const SPOTIFY_LIBRARY_URIS_PER_REQUEST_LIMIT = 40;

export const SPOTIFY_RECONNECT_TO_LIKE_TRACKS_MESSAGE = "Reconnect Spotify in Settings to like tracks.";
export const SPOTIFY_ALBUM_SAVE_FAILED_MESSAGE = "Spotify could not add the album to your library.";

/** The `uris` query of a `/me/library` request: the Spotify URIs, separated by commas. */
function spotify_library_uris_query(spotify_uris: readonly string[]): string {
  if (spotify_uris.length > SPOTIFY_LIBRARY_URIS_PER_REQUEST_LIMIT) {
    throw new Error(`A Spotify library request takes at most ${SPOTIFY_LIBRARY_URIS_PER_REQUEST_LIMIT} URIs.`);
  }
  return `uris=${encodeURIComponent(spotify_uris.join(","))}`;
}

/** Whether the user's library holds each URI, in the same order. A track URI asks about Liked Songs. */
export async function check_spotify_library_contains_uris(
  spotify_web_api_client: Pick<SpotifyWebApiClient, "get_json">,
  spotify_uris: readonly string[],
): Promise<boolean[]> {
  return spotify_web_api_client.get_json<boolean[]>(`/me/library/contains?${spotify_library_uris_query(spotify_uris)}`);
}

/** Saves the URIs in the user's library. A track URI goes to Liked Songs. */
export async function save_spotify_library_uris(
  spotify_web_api_client: Pick<SpotifyWebApiClient, "send_request">,
  spotify_uris: readonly string[],
): Promise<void> {
  await spotify_web_api_client.send_request(`/me/library?${spotify_library_uris_query(spotify_uris)}`, { method: "PUT" });
}

/** Removes the URIs from the user's library. */
export async function remove_spotify_library_uris(
  spotify_web_api_client: Pick<SpotifyWebApiClient, "send_request">,
  spotify_uris: readonly string[],
): Promise<void> {
  await spotify_web_api_client.send_request(`/me/library?${spotify_library_uris_query(spotify_uris)}`, {
    method: "DELETE",
  });
}

/**
 * A short message for the shelf when a like or an unlike fails.
 * Spotify answers 403 to a sign-in without the `user-library-modify` scope, so the user must connect again.
 */
export function describe_spotify_library_change_error(library_change_error: unknown): string {
  if (library_change_error instanceof SpotifyWebApiError && library_change_error.http_status === 403) {
    return SPOTIFY_RECONNECT_TO_LIKE_TRACKS_MESSAGE;
  }
  return `Spotify could not change Liked Songs: ${
    library_change_error instanceof Error ? library_change_error.message : String(library_change_error)
  }`;
}

/** A short message for the shelf when Shelf cannot add an album to the library. A rate-limit block gives its end time. */
export function describe_spotify_album_save_error(album_save_error: unknown): string {
  return album_save_error instanceof SpotifyRateLimitedError ? album_save_error.message : SPOTIFY_ALBUM_SAVE_FAILED_MESSAGE;
}
