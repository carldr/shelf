import { describe, expect, it } from "vitest";
import {
  compute_now_playing_track_progress_ms,
  read_now_playing_spotify_track,
  SpotifyNowPlayingPoller,
  type SpotifyPlayerState,
  type SpotifyNowPlayingTrack,
} from "./spotify_now_playing_poller";

/** GET /me/player for track `spotify_track_id` of album `spotify_album_id`, at `progress_ms`. */
function player_state_with_track(
  spotify_track_id: string,
  spotify_album_id: string,
  progress_ms: number,
  is_playing = true,
): SpotifyPlayerState {
  return {
    is_playing,
    progress_ms,
    item: {
      type: "track",
      id: spotify_track_id,
      uri: `spotify:track:${spotify_track_id}`,
      name: `Track ${spotify_track_id}`,
      duration_ms: 238_000,
      artists: [{ name: "Artist A" }, { name: "Artist B" }],
      album: {
        id: spotify_album_id,
        uri: `spotify:album:${spotify_album_id}`,
        name: `Album ${spotify_album_id}`,
        release_date: "2001-05-14",
        artists: [{ name: "Artist A" }],
        images: [{ url: `https://i.scdn.co/image/${spotify_album_id}`, width: 640, height: 640 }],
        total_tracks: 12,
      },
    },
  };
}

describe("read_now_playing_spotify_track", () => {
  it("reads_track_name_artists_duration_progress_and_album", () => {
    const now_playing_track = read_now_playing_spotify_track(player_state_with_track("t1", "a1", 42_000), 1_000_000);
    expect(now_playing_track).toMatchObject({
      spotify_album_id: "a1",
      spotify_track_id: "t1",
      is_playing: true,
      spotify_track_uri: "spotify:track:t1",
      track_name: "Track t1",
      track_artist_names: "Artist A, Artist B",
      track_duration_ms: 238_000,
      track_progress_ms: 42_000,
      track_progress_read_at_ms: 1_000_000,
    });
    expect(now_playing_track!.spotify_player_album.total_tracks).toBe(12);
  });

  it("keeps_only_the_declared_album_fields", () => {
    const spotify_player_state = player_state_with_track("t1", "a1", 0);
    Object.assign(spotify_player_state.item!.album!, { available_markets: ["GB"], href: "https://api.spotify.com" });
    spotify_player_state.item!.album!.artists = [{ name: "Artist A", id: "artist_a" } as { name: string }];
    expect(read_now_playing_spotify_track(spotify_player_state, 0)!.spotify_player_album).toEqual({
      id: "a1",
      uri: "spotify:album:a1",
      name: "Album a1",
      release_date: "2001-05-14",
      artists: [{ name: "Artist A" }],
      images: [{ url: "https://i.scdn.co/image/a1", width: 640, height: 640 }],
      total_tracks: 12,
    });
  });

  it("reads_whether_the_track_plays", () => {
    expect(read_now_playing_spotify_track(player_state_with_track("t1", "a1", 0, false), 0)?.is_playing).toBe(false);
  });

  it("returns null for no player, a podcast episode, or no item", () => {
    expect(read_now_playing_spotify_track(null, 0)).toBeNull();
    expect(read_now_playing_spotify_track({ is_playing: true, progress_ms: 0, item: { type: "episode" } }, 0)).toBeNull();
    expect(read_now_playing_spotify_track({ is_playing: true, progress_ms: null, item: null }, 0)).toBeNull();
  });
});

describe("compute_now_playing_track_progress_ms", () => {
  it("progress_of_a_playing_track_grows_and_stops_at_the_duration", () => {
    const playing = { is_playing: true, track_progress_ms: 10_000, track_progress_read_at_ms: 0, track_duration_ms: 20_000 };
    expect(compute_now_playing_track_progress_ms(playing, 4_000)).toBe(14_000);
    expect(compute_now_playing_track_progress_ms(playing, 60_000)).toBe(20_000);
    expect(compute_now_playing_track_progress_ms({ ...playing, is_playing: false }, 4_000)).toBe(10_000);
  });
});

/** A poller that gets `player_states` in order, one per poll, and reads the time from `poll_times_ms` in order. */
function create_poller_with_fakes(player_states: (SpotifyPlayerState | null)[], poll_times_ms: number[] = []) {
  const reported_tracks: (SpotifyNowPlayingTrack | null)[] = [];
  const now_playing_poller = new SpotifyNowPlayingPoller(
    { get_json_or_null: async <ResponseBody>() => player_states.shift() as ResponseBody, get_rate_limited_until_ms: () => null },
    (now_playing_track) => reported_tracks.push(now_playing_track),
    () => poll_times_ms.shift() ?? 0,
  );
  return { now_playing_poller, reported_tracks };
}

describe("SpotifyNowPlayingPoller", () => {
  it("reports a change only when the track, its album or the play state changes", async () => {
    const { now_playing_poller, reported_tracks } = create_poller_with_fakes([
      player_state_with_track("t1", "a1", 0),
      player_state_with_track("t1", "a1", 0),
      player_state_with_track("t1", "a1", 0, false),
      player_state_with_track("t2", "a1", 0, false),
      null,
    ]);
    for (let poll_count = 0; poll_count < 5; poll_count += 1) {
      await now_playing_poller.poll_now();
    }
    expect(
      reported_tracks.map((track) => track && [track.spotify_album_id, track.spotify_track_id, track.is_playing]),
    ).toEqual([["a1", "t1", true], ["a1", "t1", false], ["a1", "t2", false], null]);
  });

  it("reports_a_seek_but_not_the_expected_progress", async () => {
    const { now_playing_poller, reported_tracks } = create_poller_with_fakes(
      [
        player_state_with_track("t1", "a1", 0),
        player_state_with_track("t1", "a1", 5_000),
        player_state_with_track("t1", "a1", 60_000),
      ],
      [0, 5_000, 10_000],
    );
    for (let poll_count = 0; poll_count < 3; poll_count += 1) {
      await now_playing_poller.poll_now();
    }
    expect(reported_tracks.map((track) => track?.track_progress_ms)).toEqual([0, 60_000]);
  });

  it("a_poll_during_a_poll_in_flight_sends_no_request_and_gets_the_same_answer", async () => {
    let request_count = 0;
    let answer_player_request: (spotify_player_state: SpotifyPlayerState) => void = () => {};
    const now_playing_poller = new SpotifyNowPlayingPoller(
      {
        get_json_or_null: <ResponseBody>() => {
          request_count += 1;
          return new Promise<ResponseBody>((resolve) => (answer_player_request = (state) => resolve(state as ResponseBody)));
        },
        get_rate_limited_until_ms: () => null,
      },
      () => {},
      () => 0,
    );
    const first_poll = now_playing_poller.poll_now();
    const second_poll = now_playing_poller.poll_now();
    expect(second_poll).toBe(first_poll);
    expect(request_count).toBe(1);
    answer_player_request(player_state_with_track("t1", "a1", 0));
    expect((await second_poll)?.spotify_track_id).toBe("t1");
    void now_playing_poller.poll_now();
    expect(request_count).toBe(2);
  });

  it("a_poll_while_rate_limited_sends_nothing_and_keeps_the_last_reading", async () => {
    let rate_limited_until_ms: number | null = null;
    let request_count = 0;
    const now_playing_poller = new SpotifyNowPlayingPoller(
      {
        get_json_or_null: async <ResponseBody>() => {
          request_count += 1;
          return player_state_with_track("t1", "a1", 0) as ResponseBody;
        },
        get_rate_limited_until_ms: () => rate_limited_until_ms,
      },
      () => {},
      () => 0,
    );
    await now_playing_poller.poll_now();
    rate_limited_until_ms = 3_600_000;
    expect((await now_playing_poller.poll_now())?.spotify_track_id).toBe("t1");
    expect(request_count).toBe(1);
    expect(now_playing_poller.last_now_playing_track?.spotify_track_id).toBe("t1");
  });
});
