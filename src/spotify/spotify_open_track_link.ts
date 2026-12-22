/** A track URI of the Spotify Web API, such as `spotify:track:4uLU6hMCjMI75M1A2tKUQC`. The id is base 62. */
const SPOTIFY_TRACK_URI_PATTERN = /^spotify:track:([0-9A-Za-z]+)$/;

/**
 * The open.spotify.com link of the track with `spotify_track_uri`, such as `https://open.spotify.com/track/<id>`.
 * Null for a URI that is not a Spotify track, such as a local file or an episode, because such a URI has no link.
 */
export function build_spotify_open_track_link(spotify_track_uri: string): string | null {
  const spotify_track_id = SPOTIFY_TRACK_URI_PATTERN.exec(spotify_track_uri)?.[1];
  return spotify_track_id ? `https://open.spotify.com/track/${spotify_track_id}` : null;
}
