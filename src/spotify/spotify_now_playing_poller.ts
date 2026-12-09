import { SpotifyRateLimitedError, type SpotifyWebApiClient } from "./spotify_web_api_client";

/** Spotify has no push channel for player state, so Shelf asks this often while a shelf window is visible. */
export const NOW_PLAYING_POLL_INTERVAL_MS = 5_000;

/**
 * A read progress that differs by more than this from the progress computed from the last report is a seek.
 * The poller then reports the track again.
 */
export const NOW_PLAYING_PROGRESS_DRIFT_TOLERANCE_MS = 2_000;

/** The album of the current track, as GET /me/player gives it. */
export interface SpotifyPlayerAlbum {
  id: string;
  uri: string;
  name: string;
  release_date: string;
  artists: { name: string }[];
  images: { url: string; width: number | null; height: number | null }[];
  total_tracks: number;
}

/** GET /me/player, reduced to the fields Shelf reads. */
export interface SpotifyPlayerState {
  is_playing: boolean;
  progress_ms: number | null;
  item: {
    type: string;
    id?: string;
    uri?: string;
    name?: string;
    duration_ms?: number;
    artists?: { name: string }[];
    album?: SpotifyPlayerAlbum;
  } | null;
}

/** The current track and its album, whether it plays or is paused, and its progress when Shelf read it. */
export interface SpotifyNowPlayingTrack {
  spotify_album_id: string;
  spotify_track_id: string;
  spotify_track_uri: string;
  track_name: string;
  /** The track's artist names, separated by ", ". */
  track_artist_names: string;
  track_duration_ms: number;
  track_progress_ms: number;
  /** The time of the read that gave `track_progress_ms`, from the poller's `now_ms`. */
  track_progress_read_at_ms: number;
  is_playing: boolean;
  spotify_player_album: SpotifyPlayerAlbum;
}

/** Only the declared fields of the album, so the broadcast does not carry the rest of Spotify's album object. */
function read_spotify_player_album(spotify_player_album: SpotifyPlayerAlbum): SpotifyPlayerAlbum {
  return {
    id: spotify_player_album.id,
    uri: spotify_player_album.uri,
    name: spotify_player_album.name,
    release_date: spotify_player_album.release_date,
    artists: spotify_player_album.artists.map((album_artist) => ({ name: album_artist.name })),
    images: spotify_player_album.images.map((album_image) => ({
      url: album_image.url,
      width: album_image.width,
      height: album_image.height,
    })),
    total_tracks: spotify_player_album.total_tracks,
  };
}

/** The current track, playing or paused, read at `read_at_ms`. Null for no player or a podcast episode. */
export function read_now_playing_spotify_track(
  spotify_player_state: SpotifyPlayerState | null,
  read_at_ms: number,
): SpotifyNowPlayingTrack | null {
  const player_item = spotify_player_state?.item;
  if (!spotify_player_state || player_item?.type !== "track" || !player_item.album?.id || !player_item.id) {
    return null;
  }
  return {
    spotify_album_id: player_item.album.id,
    spotify_track_id: player_item.id,
    spotify_track_uri: player_item.uri ?? `spotify:track:${player_item.id}`,
    track_name: player_item.name ?? "",
    track_artist_names: (player_item.artists ?? []).map((track_artist) => track_artist.name).join(", "),
    track_duration_ms: player_item.duration_ms ?? 0,
    track_progress_ms: spotify_player_state.progress_ms ?? 0,
    track_progress_read_at_ms: read_at_ms,
    is_playing: spotify_player_state.is_playing,
    spotify_player_album: read_spotify_player_album(player_item.album),
  };
}

/** The progress at `now_ms`: the read progress while paused, else the read progress plus the time since the read, at most the duration. */
export function compute_now_playing_track_progress_ms(
  now_playing_track: Pick<
    SpotifyNowPlayingTrack,
    "is_playing" | "track_progress_ms" | "track_progress_read_at_ms" | "track_duration_ms"
  >,
  now_ms: number,
): number {
  if (!now_playing_track.is_playing) {
    return now_playing_track.track_progress_ms;
  }
  return Math.min(
    now_playing_track.track_progress_ms + (now_ms - now_playing_track.track_progress_read_at_ms),
    now_playing_track.track_duration_ms,
  );
}

/** True when `polled_track` differs from `reported_track` in more than the progress that the time since the report explains. */
function is_now_playing_track_change(
  reported_track: SpotifyNowPlayingTrack | null,
  polled_track: SpotifyNowPlayingTrack | null,
): boolean {
  if (!reported_track || !polled_track) {
    return reported_track !== polled_track;
  }
  const expected_progress_ms = compute_now_playing_track_progress_ms(
    reported_track,
    polled_track.track_progress_read_at_ms,
  );
  return (
    polled_track.spotify_album_id !== reported_track.spotify_album_id ||
    polled_track.spotify_track_id !== reported_track.spotify_track_id ||
    polled_track.is_playing !== reported_track.is_playing ||
    Math.abs(polled_track.track_progress_ms - expected_progress_ms) > NOW_PLAYING_PROGRESS_DRIFT_TOLERANCE_MS
  );
}

/**
 * Polls GET /me/player on each `poll_now`. It reports when the track, its album or the play state changes,
 * or when the progress jumps, as after a seek in another app.
 * One poll runs at a time. While the client is rate-limited, a poll sends nothing and keeps the last reading.
 */
export class SpotifyNowPlayingPoller {
  /** The last reported track. Undefined before the first successful poll. */
  private now_playing_track: SpotifyNowPlayingTrack | null | undefined;
  /** The poll that is in flight, or null. A `poll_now` during it gets the same promise. */
  private in_flight_poll: Promise<SpotifyNowPlayingTrack | null> | null = null;

  constructor(
    private readonly spotify_web_api_client: Pick<SpotifyWebApiClient, "get_json_or_null" | "get_rate_limited_until_ms">,
    private readonly on_now_playing_track_change: (now_playing_track: SpotifyNowPlayingTrack | null) => void,
    private readonly now_ms: () => number,
  ) {}

  /** The last reported track, or null before the first successful poll. */
  get last_now_playing_track(): SpotifyNowPlayingTrack | null {
    return this.now_playing_track ?? null;
  }

  /** Returns the current track, or null; reports it if it changed since the last report. */
  poll_now(): Promise<SpotifyNowPlayingTrack | null> {
    if (this.in_flight_poll) {
      return this.in_flight_poll;
    }
    if (this.spotify_web_api_client.get_rate_limited_until_ms() !== null) {
      return Promise.resolve(this.last_now_playing_track);
    }
    const poll = this.read_player_state_and_report_change();
    this.in_flight_poll = poll;
    void poll.finally(() => {
      if (this.in_flight_poll === poll) {
        this.in_flight_poll = null;
      }
    });
    return poll;
  }

  private async read_player_state_and_report_change(): Promise<SpotifyNowPlayingTrack | null> {
    try {
      const spotify_player_state = await this.spotify_web_api_client.get_json_or_null<SpotifyPlayerState>("/me/player");
      const now_playing_track = read_now_playing_spotify_track(spotify_player_state, this.now_ms());
      if (this.now_playing_track === undefined || is_now_playing_track_change(this.now_playing_track, now_playing_track)) {
        this.now_playing_track = now_playing_track;
        this.on_now_playing_track_change(now_playing_track);
      }
      return now_playing_track;
    } catch (poll_error) {
      // The client already logged the 429 that started the block, so a rate-limited poll logs nothing more.
      if (!(poll_error instanceof SpotifyRateLimitedError)) {
        console.warn("Shelf could not read the Spotify player state", poll_error);
      }
      return this.last_now_playing_track;
    }
  }
}
