import { describe, expect, it } from "vitest";
import type { AppSettings } from "../app_settings_store";
import type { GuestAlbum } from "../library/guest_album";
import type { SavedAlbum, SpotifySavedAlbumItem } from "../library/saved_album";
import {
  SAVED_ALBUMS_LIBRARY_FORMAT_VERSION,
  type SavedAlbumsLibrary,
} from "../library/saved_albums_library_store";
import type { SavedAlbumsSyncProgress } from "../library/saved_albums_sync";
import { describe_spotify_playback_error } from "../spotify/spotify_album_playback";
import type { SpotifyPlayerState } from "../spotify/spotify_now_playing_poller";
import { SpotifyRefreshTokenRejectedError, SpotifyTokenRequestError } from "../spotify/spotify_pkce_auth";
import {
  SpotifyRateLimitedError,
  SpotifyWebApiError,
  type SpotifyRateLimitBlock,
} from "../spotify/spotify_web_api_client";
import {
  SHELF_ACCOUNT_STATE_CHANGED_EVENT,
  SHELF_APP_STATE_REPLY_EVENT,
  SHELF_LIBRARY_CHANGED_EVENT,
  SHELF_NOW_PLAYING_CHANGED_EVENT,
  SHELF_SYNC_STATE_CHANGED_EVENT,
  SHELF_WINDOW_MESSAGE_EVENT,
  type ShelfAccountState,
  type ShelfAppStateReply,
  type ShelfAppStateRequest,
  type ShelfAppStateRequestBody,
  type ShelfAppStateSnapshot,
  type ShelfLibraryState,
  type ShelfNowPlayingState,
  type ShelfSyncState,
  type ShelfWindowLabel,
} from "./shelf_app_state_protocol";
import {
  ShelfAppStateOwner,
  type ShelfAppStateOwnerDependencies,
  type ShelfSpotifyAccessTokenSession,
  type ShelfSpotifyWebApiClient,
} from "./shelf_app_state_owner";

const NOW_MS = Date.parse("2026-12-07T12:00:00Z");

function create_saved_album(spotify_album_id: string, added_at: string): SavedAlbum {
  return {
    spotify_album_id,
    spotify_album_uri: `spotify:album:${spotify_album_id}`,
    album_name: `Album ${spotify_album_id}`,
    artist_names: "Artist",
    release_year: 2000,
    added_at,
    cover_image_url: null,
    cover_dominant_colour: null,
    album_tracks: [],
    album_track_count: 0,
  };
}

/** A library synced one minute ago, so `start()` does not sync it again. */
function create_fresh_saved_albums_library(saved_albums: SavedAlbum[]): SavedAlbumsLibrary {
  return {
    library_format_version: SAVED_ALBUMS_LIBRARY_FORMAT_VERSION,
    synced_at: new Date(NOW_MS - 60_000).toISOString(),
    saved_albums,
  };
}

interface RecordedEvent {
  window_label: ShelfWindowLabel | null;
  event_name: string;
  payload: unknown;
}

function create_owner_with_fakes(fake_overrides: Partial<ShelfAppStateOwnerDependencies> = {}, app_settings_overrides: Partial<AppSettings> = {}) {
  const broadcast_events: RecordedEvent[] = [];
  const window_events: RecordedEvent[] = [];
  const active_interval_handles = new Set<number>();
  const interval_callbacks = new Map<number, () => void>();
  const timeout_delays: number[] = [];
  /** The timeouts that did not run yet. Tests run them with `run_pending_timeouts`. */
  const pending_timeouts: { callback: () => void; delay_ms: number; timeout_handle: number }[] = [];
  let next_interval_handle = 1;
  let next_timeout_handle = 1;
  const call_counts = { start_access_token_session_from_keychain: 0, create_spotify_web_api_client: 0 };
  /** Each library that the owner wrote to albums.json without a full sync. */
  const saved_saved_albums_libraries: SavedAlbumsLibrary[] = [];
  const fake_access_token_session: ShelfSpotifyAccessTokenSession = {
    get_access_token: async () => "access_token",
    refresh_access_token: async () => "access_token",
    disconnect: async () => {},
    stop_token_refresh: () => {},
  };
  const fake_spotify_web_api_client: ShelfSpotifyWebApiClient = {
    get_json: async <ResponseBody>() => ({ id: "user_1", display_name: "User One" }) as ResponseBody,
    get_json_or_null: async () => null,
    get_rate_limited_until_ms: () => null,
    send_request: async () => new Response(null, { status: 204 }),
  };
  const owner_dependencies: ShelfAppStateOwnerDependencies = {
    load_app_settings: async () => ({
      spotify_client_id: "client_id_1",
      saved_album_sort_order: "recently_added",
      demo_mode_enabled: false,
      start_at_login: true,
      ...app_settings_overrides,
    }),
    save_app_settings: async () => {},
    start_access_token_session_from_keychain: async () => {
      call_counts.start_access_token_session_from_keychain += 1;
      return fake_access_token_session;
    },
    authorize_spotify_with_pkce: async () => {
      throw new Error("The test did not expect an authorization.");
    },
    start_access_token_session_from_authorization: async () => fake_access_token_session,
    create_spotify_web_api_client: () => {
      call_counts.create_spotify_web_api_client += 1;
      return fake_spotify_web_api_client;
    },
    load_saved_albums_library: async () => create_fresh_saved_albums_library([]),
    sync_saved_albums_library: async () => create_fresh_saved_albums_library([]),
    // The cover cache does not answer unless a test gives its own fake.
    cache_guest_album_cover: () => new Promise<never>(() => {}),
    cache_saved_album_cover: async (saved_album) => saved_album,
    save_saved_albums_library: async (saved_albums_library) => {
      saved_saved_albums_libraries.push(saved_albums_library);
    },
    play_spotify_album: async () => {},
    apply_start_at_login_setting: async () => {},
    delete_spotify_refresh_token: async () => {},
    broadcast: async (event_name, payload) => {
      broadcast_events.push({ window_label: null, event_name, payload });
    },
    emit_to_window: async (window_label, event_name, payload) => {
      window_events.push({ window_label, event_name, payload });
    },
    now_ms: () => NOW_MS,
    spotify_web_api_rate_limit_gate: create_fake_spotify_web_api_rate_limit_gate(() => null),
    set_interval: (callback) => {
      const interval_handle = next_interval_handle++;
      active_interval_handles.add(interval_handle);
      interval_callbacks.set(interval_handle, callback);
      return interval_handle;
    },
    clear_interval: (interval_handle) => {
      active_interval_handles.delete(interval_handle as number);
      interval_callbacks.delete(interval_handle as number);
    },
    set_timeout: (callback, delay_ms) => {
      timeout_delays.push(delay_ms);
      const timeout_handle = next_timeout_handle++;
      pending_timeouts.push({ callback, delay_ms, timeout_handle });
      return timeout_handle as unknown as ReturnType<typeof setTimeout>;
    },
    clear_timeout: (timeout_handle) => {
      const pending_timeout_index = pending_timeouts.findIndex(
        (pending_timeout) => pending_timeout.timeout_handle === (timeout_handle as unknown as number),
      );
      if (pending_timeout_index >= 0) {
        pending_timeouts.splice(pending_timeout_index, 1);
      }
    },
    ...fake_overrides,
  };
  const owner = new ShelfAppStateOwner(owner_dependencies);
  let next_request_number = 1;
  const send_request = (window_label: ShelfWindowLabel, request_body: ShelfAppStateRequestBody) => {
    const request = { request_id: `request_${next_request_number++}`, window_label, ...request_body } as ShelfAppStateRequest;
    return { request_id: request.request_id, handled: owner.handle_request(request) };
  };
  return {
    owner,
    send_request,
    broadcast_events,
    window_events,
    active_interval_handles,
    /** Runs the callback of every active interval once, as one tick. */
    tick_intervals: () => interval_callbacks.forEach((callback) => callback()),
    timeout_delays,
    pending_timeouts,
    /** Runs every pending timeout once, in the order they were set. */
    run_pending_timeouts: () => pending_timeouts.splice(0).forEach((pending_timeout) => pending_timeout.callback()),
    call_counts,
    fake_spotify_web_api_client,
    saved_saved_albums_libraries,
  };
}

describe("ShelfAppStateOwner", () => {
  it("answers_state_snapshot_request_with_current_state", async () => {
    const older_album = create_saved_album("older_album", "2024-01-01T00:00:00Z");
    const newer_album = create_saved_album("newer_album", "2025-01-01T00:00:00Z");
    const { owner, send_request, window_events } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([older_album, newer_album]),
    });
    await owner.start();
    const { request_id, handled } = send_request("shelf_edge", { request_kind: "get_state_snapshot" });
    await handled;
    const replies = window_events.filter((window_event) => window_event.event_name === SHELF_APP_STATE_REPLY_EVENT);
    expect(replies).toHaveLength(1);
    expect(replies[0].window_label).toBe("shelf_edge");
    const reply = replies[0].payload as ShelfAppStateReply;
    expect(reply.request_id).toBe(request_id);
    if (!reply.reply_ok) {
      throw new Error(reply.reply_error_message);
    }
    const snapshot = reply.reply_value as ShelfAppStateSnapshot;
    expect(snapshot.library.sorted_saved_albums.map((saved_album) => saved_album.spotify_album_id)).toEqual([
      "newer_album",
      "older_album",
    ]);
  });

  it("sync_broadcasts_progress_then_library_then_end", async () => {
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      sync_saved_albums_library: async (_spotify_web_api_client, _previous_library, on_progress) => {
        on_progress({ sync_stage: "fetching_albums", completed_count: 10, total_count: 20 } satisfies SavedAlbumsSyncProgress);
        return create_fresh_saved_albums_library([]);
      },
    });
    await owner.start();
    broadcast_events.length = 0;
    await send_request("shelf_popup", { request_kind: "sync_library" }).handled;
    const sync_and_library_events = broadcast_events
      .filter(
        (broadcast_event) =>
          broadcast_event.event_name === SHELF_SYNC_STATE_CHANGED_EVENT ||
          broadcast_event.event_name === SHELF_LIBRARY_CHANGED_EVENT,
      )
      .map((broadcast_event) =>
        broadcast_event.event_name === SHELF_SYNC_STATE_CHANGED_EVENT
          ? (broadcast_event.payload as { sync_progress_text: string | null }).sync_progress_text
          : SHELF_LIBRARY_CHANGED_EVENT,
      );
    expect(sync_and_library_events).toEqual([
      "Syncing…",
      "Fetching albums 10 of 20",
      SHELF_LIBRARY_CHANGED_EVENT,
      null,
    ]);
  });

  it("failed_sync_reports_the_failure_once_and_keeps_the_synced_date_for_the_library_view", async () => {
    const stored_library = create_fresh_saved_albums_library([create_saved_album("album_1", "2024-01-01T00:00:00Z")]);
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      load_saved_albums_library: async () => stored_library,
      sync_saved_albums_library: async () => {
        throw new Error("Spotify is down");
      },
    });
    await owner.start();
    broadcast_events.length = 0;
    await send_request("shelf_popup", { request_kind: "sync_library" }).handled;
    const last_sync_state = broadcast_events
      .filter((broadcast_event) => broadcast_event.event_name === SHELF_SYNC_STATE_CHANGED_EVENT)
      .at(-1)!.payload as ShelfSyncState;
    expect(last_sync_state).toEqual({ sync_status_text: "Sync failed: Spotify is down", sync_progress_text: null });
    const last_library_state = broadcast_events
      .filter((broadcast_event) => broadcast_event.event_name === SHELF_LIBRARY_CHANGED_EVENT)
      .at(-1)!.payload as ShelfLibraryState;
    expect(last_library_state.library_status_text).toBe(
      `Synced ${new Date(stored_library.synced_at).toLocaleString()}`,
    );
  });

  it("sync_requests_during_a_sync_run_one_more_sync_after_it", async () => {
    const finish_sync_calls: (() => void)[] = [];
    const { owner, send_request } = create_owner_with_fakes({
      sync_saved_albums_library: async () => {
        await new Promise<void>((resolve) => finish_sync_calls.push(resolve));
        return create_fresh_saved_albums_library([]);
      },
    });
    await owner.start();
    const first_sync = send_request("shelf_popup", { request_kind: "sync_library" }).handled;
    await send_request("shelf_edge", { request_kind: "sync_library" }).handled;
    await send_request("shelf_popup", { request_kind: "sync_library" }).handled;
    expect(finish_sync_calls).toHaveLength(1);
    finish_sync_calls[0]();
    await first_sync;
    await settle_promises();
    expect(finish_sync_calls).toHaveLength(2);
    finish_sync_calls[1]();
    await settle_promises();
    expect(finish_sync_calls).toHaveLength(2);
  });

  it("poller_runs_while_any_shelf_window_is_visible", async () => {
    const { owner, send_request, active_interval_handles } = create_owner_with_fakes();
    await owner.start();
    expect(active_interval_handles.size).toBe(0);
    await send_request("shelf_popup", { request_kind: "shelf_window_visibility_changed", shelf_window_visible: true }).handled;
    await send_request("shelf_edge", { request_kind: "shelf_window_visibility_changed", shelf_window_visible: true }).handled;
    expect(active_interval_handles.size).toBe(1);
    await send_request("shelf_popup", { request_kind: "shelf_window_visibility_changed", shelf_window_visible: false }).handled;
    expect(active_interval_handles.size).toBe(1);
    await send_request("shelf_edge", { request_kind: "shelf_window_visibility_changed", shelf_window_visible: false }).handled;
    expect(active_interval_handles.size).toBe(0);
  });

  it("play_album_error_goes_to_the_requesting_window_only", async () => {
    const playback_error = new SpotifyWebApiError(404, "NO_ACTIVE_DEVICE", "No device");
    const { owner, send_request, broadcast_events, window_events } = create_owner_with_fakes({
      load_saved_albums_library: async () =>
        create_fresh_saved_albums_library([create_saved_album("album_1", "2024-01-01T00:00:00Z")]),
      play_spotify_album: async () => {
        throw playback_error;
      },
    });
    await owner.start();
    await send_request("shelf_edge", { request_kind: "play_album", spotify_album_id: "album_1" }).handled;
    const window_messages = window_events.filter(
      (window_event) => window_event.event_name === SHELF_WINDOW_MESSAGE_EVENT,
    );
    expect(window_messages).toEqual([
      {
        window_label: "shelf_edge",
        event_name: SHELF_WINDOW_MESSAGE_EVENT,
        payload: { message_text: describe_spotify_playback_error(playback_error) },
      },
    ]);
    expect(broadcast_events.some((broadcast_event) => broadcast_event.event_name === SHELF_WINDOW_MESSAGE_EVENT)).toBe(
      false,
    );
  });

  it("play_album_in_demo_mode_sends_the_demo_notice", async () => {
    let play_call_count = 0;
    const { owner, send_request, window_events } = create_owner_with_fakes(
      {
        play_spotify_album: async () => {
          play_call_count += 1;
        },
      },
      { demo_mode_enabled: true },
    );
    await owner.start();
    const snapshot_request = send_request("shelf_popup", { request_kind: "get_state_snapshot" });
    await snapshot_request.handled;
    const snapshot_reply = window_events.find(
      (window_event) => (window_event.payload as ShelfAppStateReply).request_id === snapshot_request.request_id,
    )!.payload as ShelfAppStateReply & { reply_ok: true };
    const demo_album = (snapshot_reply.reply_value as ShelfAppStateSnapshot).library.sorted_saved_albums[0];
    await send_request("shelf_popup", { request_kind: "play_album", spotify_album_id: demo_album.spotify_album_id })
      .handled;
    const window_messages = window_events.filter(
      (window_event) => window_event.event_name === SHELF_WINDOW_MESSAGE_EVENT,
    );
    expect(window_messages).toEqual([
      {
        window_label: "shelf_popup",
        event_name: SHELF_WINDOW_MESSAGE_EVENT,
        payload: { message_text: "This is the demo library. Connect Spotify in Settings to play your own albums." },
      },
    ]);
    expect(play_call_count).toBe(0);
  });

  it("only_one_access_token_session_starts", async () => {
    const spotify_web_api_clients_used: ShelfSpotifyWebApiClient[] = [];
    const { owner, send_request, call_counts, fake_spotify_web_api_client } = create_owner_with_fakes({
      load_saved_albums_library: async () =>
        create_fresh_saved_albums_library([create_saved_album("album_1", "2024-01-01T00:00:00Z")]),
      play_spotify_album: async (_spotify_album_uri, spotify_web_api_client) => {
        spotify_web_api_clients_used.push(spotify_web_api_client);
      },
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "play_album", spotify_album_id: "album_1" }).handled;
    await send_request("shelf_edge", { request_kind: "play_album", spotify_album_id: "album_1" }).handled;
    expect(call_counts.start_access_token_session_from_keychain).toBe(1);
    expect(call_counts.create_spotify_web_api_client).toBe(1);
    expect(spotify_web_api_clients_used).toEqual([fake_spotify_web_api_client, fake_spotify_web_api_client]);
  });

  it("track_change_broadcasts_unknown_then_the_liked_state", async () => {
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      // Album a1 is in the library, so no guest check broadcasts.
      load_saved_albums_library: async () => create_fresh_saved_albums_library([create_saved_album("a1", "2024-01-01T00:00:00Z")]),
      create_spotify_web_api_client: () => create_spotify_web_api_client_with_player([true]).spotify_web_api_client,
    });
    await owner.start();
    broadcast_events.length = 0;
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await settle_promises();
    expect(now_playing_broadcasts(broadcast_events).map((state) => state.now_playing_track_in_liked_songs)).toEqual([
      null,
      true,
    ]);
  });

  it("liked_songs_check_runs_on_a_new_playing_track_then_every_30_seconds_and_never_while_paused_or_without_a_track", async () => {
    const fake_clock = { now_ms: NOW_MS };
    const fake_player = { player_state: null as SpotifyPlayerState | null };
    const fake_client = create_spotify_web_api_client_with_player([false]);
    fake_client.spotify_web_api_client.get_json_or_null = async <ResponseBody>() => fake_player.player_state as ResponseBody;
    const { owner, send_request, tick_intervals } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([create_saved_album("a1", "2024-01-01T00:00:00Z")]),
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      now_ms: () => fake_clock.now_ms,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "shelf_window_visibility_changed", shelf_window_visible: true })
      .handled;
    const liked_songs_checks: string[] = [];
    // 5 minutes of 5 s ticks: t1 plays for 1 minute, pauses for 2 minutes, no track for 1 minute, then t2 plays.
    for (let elapsed_seconds = 0; elapsed_seconds < 300; elapsed_seconds += 5) {
      fake_clock.now_ms = NOW_MS + elapsed_seconds * 1000;
      if (elapsed_seconds < 60) {
        fake_player.player_state = create_player_state_of_track("t1", true, elapsed_seconds * 1000);
      } else if (elapsed_seconds < 180) {
        fake_player.player_state = create_player_state_of_track("t1", false, 60_000);
      } else if (elapsed_seconds < 240) {
        fake_player.player_state = null;
      } else {
        fake_player.player_state = create_player_state_of_track("t2", true, (elapsed_seconds - 240) * 1000);
      }
      const check_count_before_tick = fake_client.contains_request_paths.length;
      tick_intervals();
      await settle_promises();
      for (const contains_request_path of fake_client.contains_request_paths.slice(check_count_before_tick)) {
        liked_songs_checks.push(`${elapsed_seconds} s ${decodeURIComponent(contains_request_path.split("uris=")[1])}`);
      }
    }
    expect(liked_songs_checks).toEqual([
      "0 s spotify:track:t1",
      "30 s spotify:track:t1",
      "240 s spotify:track:t2",
      "270 s spotify:track:t2",
    ]);
  });

  it("pause_resume_and_seek_of_the_same_track_within_30_seconds_do_not_check_liked_songs_again", async () => {
    const fake_clock = { now_ms: NOW_MS };
    const fake_player = { player_state: create_player_state_of_track("t1", true, 0) };
    const fake_client = create_spotify_web_api_client_with_player([false]);
    fake_client.spotify_web_api_client.get_json_or_null = async <ResponseBody>() => fake_player.player_state as ResponseBody;
    const { owner, send_request } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([create_saved_album("a1", "2024-01-01T00:00:00Z")]),
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      now_ms: () => fake_clock.now_ms,
    });
    await owner.start();
    const poll_at = async (elapsed_seconds: number, spotify_player_state: SpotifyPlayerState) => {
      fake_clock.now_ms = NOW_MS + elapsed_seconds * 1000;
      fake_player.player_state = spotify_player_state;
      await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
      await settle_promises();
    };
    await poll_at(0, create_player_state_of_track("t1", true, 0));
    await poll_at(5, create_player_state_of_track("t1", false, 5_000));
    await poll_at(10, create_player_state_of_track("t1", true, 5_000));
    await poll_at(15, create_player_state_of_track("t1", true, 120_000));
    expect(fake_client.contains_request_paths).toEqual(["/me/library/contains?uris=spotify%3Atrack%3At1"]);
  });

  it("interval_poll_that_reports_a_change_checks_the_liked_state_once", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    const { owner, send_request, tick_intervals } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "shelf_window_visibility_changed", shelf_window_visible: true })
      .handled;
    tick_intervals();
    await settle_promises();
    const track_contains_request_paths = fake_client.contains_request_paths.filter((path) => path.includes("spotify%3Atrack%3A"));
    expect(track_contains_request_paths).toEqual(["/me/library/contains?uris=spotify%3Atrack%3At1"]);
  });

  it("check_that_started_before_a_like_does_not_overwrite_it", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    let answer_contains: (contains_answers: boolean[]) => void = () => {};
    const { get_json } = fake_client.spotify_web_api_client;
    fake_client.spotify_web_api_client.get_json = <ResponseBody>(path: string) =>
      path.startsWith("/me/library/contains")
        ? new Promise<ResponseBody>((resolve) => (answer_contains = (answers) => resolve(answers as ResponseBody)))
        : get_json<ResponseBody>(path);
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await send_request("shelf_popup", { request_kind: "like_track", spotify_track_uri: "spotify:track:t1" }).handled;
    answer_contains([false]);
    await settle_promises();
    expect(now_playing_broadcasts(broadcast_events).at(-1)!.now_playing_track_in_liked_songs).toBe(true);
  });

  it("like_track_saves_the_uri_broadcasts_liked_and_polls_one_second_later", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    const { owner, send_request, broadcast_events, timeout_delays } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await settle_promises();
    await send_request("shelf_popup", { request_kind: "like_track", spotify_track_uri: "spotify:track:t1" }).handled;
    expect(fake_client.sent_requests[0]).toMatchObject({ path: "/me/library?uris=spotify%3Atrack%3At1", method: "PUT" });
    expect(now_playing_broadcasts(broadcast_events).at(-1)!.now_playing_track_in_liked_songs).toBe(true);
    expect(timeout_delays).toContain(1_000);
  });

  it("unlike_track_removes_the_uri_and_broadcasts_not_liked", async () => {
    const fake_client = create_spotify_web_api_client_with_player([true]);
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await settle_promises();
    await send_request("shelf_popup", { request_kind: "unlike_track", spotify_track_uri: "spotify:track:t1" }).handled;
    expect(fake_client.sent_requests[0]).toMatchObject({
      path: "/me/library?uris=spotify%3Atrack%3At1",
      method: "DELETE",
    });
    expect(now_playing_broadcasts(broadcast_events).at(-1)!.now_playing_track_in_liked_songs).toBe(false);
  });

  it("refused_like_replies_with_the_reconnect_message", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    fake_client.spotify_web_api_client.send_request = async () => {
      throw new SpotifyWebApiError(403, null, "Insufficient client scope");
    };
    const { owner, send_request, window_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    const { request_id, handled } = send_request("shelf_edge", {
      request_kind: "like_track",
      spotify_track_uri: "spotify:track:t1",
    });
    await handled;
    const reply = window_events.find(
      (window_event) => (window_event.payload as ShelfAppStateReply).request_id === request_id,
    )!.payload;
    expect(reply).toEqual({
      request_id,
      reply_ok: false,
      reply_error_message: "Reconnect Spotify in Settings to like tracks.",
    });
  });

  it("pause_sends_pause_and_polls_one_second_later", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    const { owner, send_request, timeout_delays } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "pause_playback" }).handled;
    expect(fake_client.sent_requests).toEqual([{ path: "/me/player/pause", method: "PUT", body: undefined }]);
    expect(timeout_delays).toEqual([1_000]);
  });

  it("poll_one_second_after_a_pause_broadcasts_the_now_playing_state_also_when_it_finds_no_change", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    const { owner, send_request, broadcast_events, run_pending_timeouts } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await send_request("shelf_popup", { request_kind: "pause_playback" }).handled;
    const now_playing_broadcast_count_before_poll = count_now_playing_broadcasts(broadcast_events);
    run_pending_timeouts();
    await settle_promises();
    expect(count_now_playing_broadcasts(broadcast_events)).toBe(now_playing_broadcast_count_before_poll + 1);
  });

  it("refused_pause_broadcasts_the_now_playing_state_of_its_poll_also_when_the_poll_finds_no_change", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    fake_client.spotify_web_api_client.send_request = async () => {
      throw new SpotifyWebApiError(403, null, "Player command failed: Restriction violated");
    };
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    const now_playing_broadcast_count_before_pause = count_now_playing_broadcasts(broadcast_events);
    await send_request("shelf_popup", { request_kind: "pause_playback" }).handled;
    await settle_promises();
    expect(count_now_playing_broadcasts(broadcast_events)).toBe(now_playing_broadcast_count_before_pause + 1);
  });

  it("resume_sends_play_without_a_body_and_polls_one_second_later", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    const { owner, send_request, timeout_delays } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "resume_playback" }).handled;
    expect(fake_client.sent_requests).toEqual([{ path: "/me/player/play", method: "PUT", body: undefined }]);
    expect(timeout_delays).toEqual([1_000]);
  });

  it("resume_without_a_device_plays_the_same_track_from_the_same_position", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false], PAUSED_PLAYER_STATE_WITH_TRACK_T3_AT_61_SECONDS);
    fake_client.spotify_web_api_client.send_request = async () => {
      throw new SpotifyWebApiError(404, "NO_ACTIVE_DEVICE", "Player command failed: No active device found");
    };
    const play_calls: { spotify_album_uri: string; start_spotify_track_uri: string | null; start_position_ms: number }[] =
      [];
    const { owner, send_request, window_events, timeout_delays } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      play_spotify_album: async (spotify_album_uri, _spotify_web_api_client, start_spotify_track_uri, start_position_ms) => {
        play_calls.push({ spotify_album_uri, start_spotify_track_uri, start_position_ms });
      },
    });
    await owner.start();
    await send_request("shelf_edge", { request_kind: "poll_now_playing" }).handled;
    await send_request("shelf_edge", { request_kind: "resume_playback" }).handled;
    expect(play_calls).toEqual([
      { spotify_album_uri: "spotify:album:a1", start_spotify_track_uri: "spotify:track:t3", start_position_ms: 61_000 },
    ]);
    expect(window_events.filter((window_event) => window_event.event_name === SHELF_WINDOW_MESSAGE_EVENT)).toEqual([]);
    expect(timeout_delays).toEqual([1_000]);
  });

  it("pause_failure_goes_to_the_requesting_window", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    fake_client.spotify_web_api_client.send_request = async () => {
      throw new Error("Timeout");
    };
    const { owner, send_request, window_events, timeout_delays } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_edge", { request_kind: "pause_playback" }).handled;
    const window_messages = window_events.filter(
      (window_event) => window_event.event_name === SHELF_WINDOW_MESSAGE_EVENT,
    );
    expect(window_messages).toEqual([
      {
        window_label: "shelf_edge",
        event_name: SHELF_WINDOW_MESSAGE_EVENT,
        payload: { message_text: expect.stringContaining("pause") },
      },
    ]);
    expect(timeout_delays).toEqual([]);
  });

  it("resume_failure_other_than_no_device_goes_to_the_requesting_window", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    fake_client.spotify_web_api_client.send_request = async () => {
      throw new SpotifyWebApiError(403, "PREMIUM_REQUIRED", "Premium required");
    };
    let play_call_count = 0;
    const { owner, send_request, window_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      play_spotify_album: async () => {
        play_call_count += 1;
      },
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await send_request("shelf_popup", { request_kind: "resume_playback" }).handled;
    const window_messages = window_events.filter(
      (window_event) => window_event.event_name === SHELF_WINDOW_MESSAGE_EVENT,
    );
    expect(window_messages).toEqual([
      {
        window_label: "shelf_popup",
        event_name: SHELF_WINDOW_MESSAGE_EVENT,
        payload: { message_text: "Shelf needs Spotify Premium to resume." },
      },
    ]);
    expect(play_call_count).toBe(0);
  });

  it("premium_required_names_the_action_for_play_and_pause", async () => {
    const premium_required_error = new SpotifyWebApiError(403, "PREMIUM_REQUIRED", "Premium required");
    const fake_client = create_spotify_web_api_client_with_player([false]);
    fake_client.spotify_web_api_client.send_request = async () => {
      throw premium_required_error;
    };
    const { owner, send_request, window_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      load_saved_albums_library: async () =>
        create_fresh_saved_albums_library([create_saved_album("album_1", "2024-01-01T00:00:00Z")]),
      play_spotify_album: async () => {
        throw premium_required_error;
      },
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "play_album", spotify_album_id: "album_1" }).handled;
    await send_request("shelf_popup", { request_kind: "pause_playback" }).handled;
    expect(window_message_texts(window_events)).toEqual([
      "Shelf needs Spotify Premium to play the album.",
      "Shelf needs Spotify Premium to pause.",
    ]);
  });

  it("pause_refused_for_another_reason_sends_no_message_and_polls_at_once", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    fake_client.spotify_web_api_client.send_request = async () => {
      throw new SpotifyWebApiError(403, null, "Player command failed: Restriction violated");
    };
    let player_read_count = 0;
    const { get_json_or_null } = fake_client.spotify_web_api_client;
    fake_client.spotify_web_api_client.get_json_or_null = <ResponseBody>(path: string) => {
      player_read_count += 1;
      return get_json_or_null<ResponseBody>(path);
    };
    const { owner, send_request, window_events, timeout_delays } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_edge", { request_kind: "pause_playback" }).handled;
    expect(window_message_texts(window_events)).toEqual([]);
    expect(player_read_count).toBe(1);
    expect(timeout_delays).toEqual([]);
  });

  it("play_refused_for_another_reason_sends_the_refused_text", async () => {
    const { owner, send_request, window_events } = create_owner_with_fakes({
      load_saved_albums_library: async () =>
        create_fresh_saved_albums_library([create_saved_album("album_1", "2024-01-01T00:00:00Z")]),
      play_spotify_album: async () => {
        throw new SpotifyWebApiError(403, null, "Player command failed: Restriction violated");
      },
    });
    await owner.start();
    await send_request("shelf_edge", { request_kind: "play_album", spotify_album_id: "album_1" }).handled;
    expect(window_message_texts(window_events)).toEqual(["Spotify refused to play the album."]);
  });

  it("paused_track_stays_resumable_after_the_player_is_gone_and_resume_plays_it", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    const player_states: (SpotifyPlayerState | null)[] = [PAUSED_PLAYER_STATE_WITH_TRACK_T3_AT_61_SECONDS, null];
    fake_client.spotify_web_api_client.get_json_or_null = async <ResponseBody>() =>
      (player_states.shift() ?? null) as ResponseBody;
    fake_client.spotify_web_api_client.send_request = async () => {
      throw new SpotifyWebApiError(404, "NO_ACTIVE_DEVICE", "Player command failed: No active device found");
    };
    const play_calls: { spotify_album_uri: string; start_spotify_track_uri: string | null; start_position_ms: number }[] =
      [];
    const { owner, send_request, broadcast_events, window_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      play_spotify_album: async (spotify_album_uri, _spotify_web_api_client, start_spotify_track_uri, start_position_ms) => {
        play_calls.push({ spotify_album_uri, start_spotify_track_uri, start_position_ms });
      },
    });
    await owner.start();
    await send_request("shelf_edge", { request_kind: "poll_now_playing" }).handled;
    await send_request("shelf_edge", { request_kind: "poll_now_playing" }).handled;
    const last_now_playing_state = now_playing_broadcasts(broadcast_events).at(-1)!;
    expect(last_now_playing_state.now_playing_track).toBeNull();
    expect(last_now_playing_state.resumable_paused_track).toEqual({
      spotify_album_id: "a1",
      spotify_album_uri: "spotify:album:a1",
      spotify_track_uri: "spotify:track:t3",
      track_name: "Track t3",
      track_artist_names: "Artist",
      track_duration_ms: 200_000,
      track_progress_ms: 61_000,
    });
    await send_request("shelf_edge", { request_kind: "resume_playback" }).handled;
    expect(play_calls).toEqual([
      { spotify_album_uri: "spotify:album:a1", start_spotify_track_uri: "spotify:track:t3", start_position_ms: 61_000 },
    ]);
    expect(window_message_texts(window_events)).toEqual([]);
  });

  it("a_playing_track_clears_the_resumable_paused_track", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    const player_states: SpotifyPlayerState[] = [PAUSED_PLAYER_STATE_WITH_TRACK_T3_AT_61_SECONDS, PLAYER_STATE_WITH_TRACK_T1];
    fake_client.spotify_web_api_client.get_json_or_null = async <ResponseBody>() =>
      (player_states.shift() ?? null) as ResponseBody;
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    expect(now_playing_broadcasts(broadcast_events).at(-1)!.resumable_paused_track).not.toBeNull();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    expect(now_playing_broadcasts(broadcast_events).at(-1)!.resumable_paused_track).toBeNull();
  });

  it("refused_play_after_a_resume_without_a_device_reports_a_play_failure", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false], PAUSED_PLAYER_STATE_WITH_TRACK_T3_AT_61_SECONDS);
    fake_client.spotify_web_api_client.send_request = async () => {
      throw new SpotifyWebApiError(404, "NO_ACTIVE_DEVICE", "Player command failed: No active device found");
    };
    const { owner, send_request, window_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      play_spotify_album: async () => {
        throw new SpotifyWebApiError(403, null, "Player command failed: Restriction violated");
      },
    });
    await owner.start();
    await send_request("shelf_edge", { request_kind: "poll_now_playing" }).handled;
    await send_request("shelf_edge", { request_kind: "resume_playback" }).handled;
    expect(window_message_texts(window_events)).toEqual(["Spotify refused to play the album."]);
  });

  it("track_of_an_album_outside_the_library_broadcasts_a_guest", async () => {
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([LIBRARY_ALBUM]),
      create_spotify_web_api_client: () =>
        create_spotify_web_api_client_with_player([false], create_player_state_of_album("outside_album"))
          .spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    const last_now_playing_broadcast = now_playing_broadcasts(broadcast_events).at(-1)!;
    expect(last_now_playing_broadcast.now_playing_guest_album?.spotify_album_id).toBe("outside_album");
  });

  it("track_of_a_library_album_broadcasts_no_guest", async () => {
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([LIBRARY_ALBUM]),
      create_spotify_web_api_client: () =>
        create_spotify_web_api_client_with_player([false], create_player_state_of_album("library_album"))
          .spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    const last_now_playing_broadcast = now_playing_broadcasts(broadcast_events).at(-1)!;
    expect(last_now_playing_broadcast.now_playing_track?.spotify_album_id).toBe("library_album");
    expect(last_now_playing_broadcast.now_playing_guest_album).toBeNull();
  });

  it("guest_leaves_when_the_track_ends", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    const player_states: (SpotifyPlayerState | null)[] = [create_player_state_of_album("outside_album"), null];
    fake_client.spotify_web_api_client.get_json_or_null = async <ResponseBody>() =>
      (player_states.shift() ?? null) as ResponseBody;
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    expect(now_playing_broadcasts(broadcast_events).at(-1)!.now_playing_guest_album).not.toBeNull();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    const last_now_playing_broadcast = now_playing_broadcasts(broadcast_events).at(-1)!;
    expect(last_now_playing_broadcast.now_playing_guest_album).toBeNull();
  });

  it("guest_of_the_resumable_paused_track_stays_after_the_player_is_gone", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    const player_states: (SpotifyPlayerState | null)[] = [
      { ...create_player_state_of_album("outside_album"), is_playing: false },
      null,
    ];
    fake_client.spotify_web_api_client.get_json_or_null = async <ResponseBody>() =>
      (player_states.shift() ?? null) as ResponseBody;
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    const last_now_playing_broadcast = now_playing_broadcasts(broadcast_events).at(-1)!;
    expect(last_now_playing_broadcast.now_playing_track).toBeNull();
    expect(last_now_playing_broadcast.resumable_paused_track?.spotify_album_id).toBe("outside_album");
    expect(last_now_playing_broadcast.now_playing_guest_album?.spotify_album_id).toBe("outside_album");
  });

  it("guest_of_the_resumable_paused_track_leaves_when_another_track_plays", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    const player_states: (SpotifyPlayerState | null)[] = [
      { ...create_player_state_of_album("outside_album"), is_playing: false },
      null,
      create_player_state_of_album("library_album"),
    ];
    fake_client.spotify_web_api_client.get_json_or_null = async <ResponseBody>() =>
      (player_states.shift() ?? null) as ResponseBody;
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([LIBRARY_ALBUM]),
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    const last_now_playing_broadcast = now_playing_broadcasts(broadcast_events).at(-1)!;
    expect(last_now_playing_broadcast.resumable_paused_track).toBeNull();
    expect(last_now_playing_broadcast.now_playing_guest_album).toBeNull();
  });

  it("play_album_plays_the_guest", async () => {
    const played_album_uris: string[] = [];
    const { owner, send_request, window_events } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([LIBRARY_ALBUM]),
      create_spotify_web_api_client: () =>
        create_spotify_web_api_client_with_player([false], create_player_state_of_album("outside_album"))
          .spotify_web_api_client,
      play_spotify_album: async (spotify_album_uri) => {
        played_album_uris.push(spotify_album_uri);
      },
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await send_request("shelf_popup", { request_kind: "play_album", spotify_album_id: "outside_album" }).handled;
    expect(played_album_uris).toEqual(["spotify:album:outside_album"]);
    expect(window_events.map((window_event) => window_event.payload)).not.toContainEqual(
      expect.objectContaining({ reply_ok: false }),
    );
  });

  it("sync_that_adds_the_guest_album_broadcasts_no_guest_before_the_library", async () => {
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([LIBRARY_ALBUM]),
      sync_saved_albums_library: async () =>
        create_fresh_saved_albums_library([LIBRARY_ALBUM, create_saved_album("outside_album", "2026-12-07T11:00:00Z")]),
      create_spotify_web_api_client: () =>
        create_spotify_web_api_client_with_player([false], create_player_state_of_album("outside_album"))
          .spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    broadcast_events.length = 0;
    await send_request("shelf_popup", { request_kind: "sync_library" }).handled;
    const guest_and_library_events = broadcast_events
      .filter(
        (broadcast_event) =>
          broadcast_event.event_name === SHELF_NOW_PLAYING_CHANGED_EVENT ||
          broadcast_event.event_name === SHELF_LIBRARY_CHANGED_EVENT,
      )
      .map((broadcast_event) =>
        broadcast_event.event_name === SHELF_NOW_PLAYING_CHANGED_EVENT
          ? `guest ${(broadcast_event.payload as ShelfNowPlayingState).now_playing_guest_album?.spotify_album_id ?? null}`
          : "library",
      );
    expect(guest_and_library_events).toEqual(["guest null", "library"]);
  });

  it("guest_broadcasts_again_with_its_cached_cover", async () => {
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () =>
        create_spotify_web_api_client_with_player([false], create_player_state_of_guest_album_with_cover(), null)
          .spotify_web_api_client,
      cache_guest_album_cover: async () => ({ guest_cover_cached: true, cover_dominant_colour: "#336699" }),
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await settle_promises();
    const guest_broadcasts = now_playing_guest_album_changes(broadcast_events);
    expect(guest_broadcasts.map((guest) => guest?.guest_cover_cached)).toEqual([false, true]);
    expect(guest_broadcasts.at(-1)!.cover_dominant_colour).toBe("#336699");
  });

  it("guest_the_user_saved_since_the_sync_drops_the_mark_and_starts_a_sync", async () => {
    const fake_client = create_spotify_web_api_client_with_player(
      [false],
      create_player_state_of_guest_album_with_cover(),
      [true],
    );
    let sync_call_count = 0;
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      sync_saved_albums_library: async () => {
        sync_call_count += 1;
        return create_fresh_saved_albums_library([]);
      },
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await settle_promises();
    expect(fake_client.contains_request_paths).toContain("/me/library/contains?uris=spotify%3Aalbum%3Aoutside_album");
    const guest_broadcasts = now_playing_guest_album_changes(broadcast_events);
    expect(guest_broadcasts.at(-1)!.saved_in_spotify_library_since_sync).toBe(true);
    expect(sync_call_count).toBe(1);
  });

  it("save_guest_album_puts_the_album_uri_marks_the_guest_saved_and_starts_a_sync", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false], create_player_state_of_album("outside_album"));
    let sync_call_count = 0;
    const { owner, send_request, broadcast_events, window_events } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([LIBRARY_ALBUM]),
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      sync_saved_albums_library: async () => {
        sync_call_count += 1;
        return create_fresh_saved_albums_library([LIBRARY_ALBUM]);
      },
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await settle_promises();
    expect(now_playing_guest_album_changes(broadcast_events).at(-1)!.saved_in_spotify_library_since_sync).toBe(false);
    const { request_id, handled } = send_request("shelf_edge", {
      request_kind: "save_guest_album",
      spotify_album_id: "outside_album",
    });
    await handled;
    expect(fake_client.sent_requests).toEqual([
      { path: "/me/library?uris=spotify%3Aalbum%3Aoutside_album", method: "PUT", body: undefined },
    ]);
    expect(now_playing_guest_album_changes(broadcast_events).at(-1)!.saved_in_spotify_library_since_sync).toBe(true);
    expect(sync_call_count).toBe(1);
    const reply = window_events.find(
      (window_event) => (window_event.payload as ShelfAppStateReply).request_id === request_id,
    )!.payload;
    expect(reply).toEqual({ request_id, reply_ok: true, reply_value: true });
    expect(window_message_texts(window_events)).toEqual([]);
  });

  it("save_guest_album_adds_the_album_from_the_first_page_with_one_request_and_no_full_sync", async () => {
    const fake_client = create_spotify_web_api_client_with_player(
      [false],
      create_player_state_of_guest_album_with_cover(),
      [false],
      [create_spotify_saved_album_item_of_outside_album_with_cover(), create_spotify_saved_album_item("library_album", "2026-01-01T00:00:00Z")],
    );
    let sync_call_count = 0;
    const { owner, send_request, broadcast_events, saved_saved_albums_libraries } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([LIBRARY_ALBUM]),
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      cache_guest_album_cover: async () => ({ guest_cover_cached: true, cover_dominant_colour: "#336699" }),
      sync_saved_albums_library: async () => {
        sync_call_count += 1;
        return create_fresh_saved_albums_library([LIBRARY_ALBUM]);
      },
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await settle_promises();
    broadcast_events.length = 0;
    await send_request("shelf_edge", { request_kind: "save_guest_album", spotify_album_id: "outside_album" }).handled;
    await settle_promises();
    expect(fake_client.saved_albums_request_paths).toEqual(["/me/albums?limit=10&offset=0"]);
    expect(sync_call_count).toBe(0);
    expect(saved_saved_albums_libraries).toHaveLength(1);
    const saved_saved_albums_library = saved_saved_albums_libraries[0];
    expect(saved_saved_albums_library.synced_at).toBe(create_fresh_saved_albums_library([]).synced_at);
    expect(saved_saved_albums_library.saved_albums.map((saved_album) => saved_album.spotify_album_id)).toEqual([
      "outside_album",
      "library_album",
    ]);
    const added_album = saved_saved_albums_library.saved_albums[0];
    expect(added_album.added_at).toBe("2026-12-07T11:59:00Z");
    expect(added_album.cover_dominant_colour).toBe("#336699");
    expect(added_album.album_tracks?.map((album_track) => album_track.spotify_track_id)).toEqual(["t1"]);
    expect(added_album.album_track_count).toBe(10);
    expect(broadcast_events.map((broadcast_event) => broadcast_event.event_name)).not.toContain(SHELF_SYNC_STATE_CHANGED_EVENT);
    const library_and_guest_events = broadcast_events.flatMap((broadcast_event) =>
      broadcast_event.event_name === SHELF_LIBRARY_CHANGED_EVENT
        ? [
            `library ${(broadcast_event.payload as ShelfLibraryState).sorted_saved_albums
              .map((saved_album) => saved_album.spotify_album_id)
              .join(",")}`,
          ]
        : broadcast_event.event_name === SHELF_NOW_PLAYING_CHANGED_EVENT
          ? [`guest ${(broadcast_event.payload as ShelfNowPlayingState).now_playing_guest_album?.spotify_album_id ?? null}`]
          : [],
    );
    // The library comes first, so that the shelves move the open guest to its place before the guest leaves.
    expect(library_and_guest_events.slice(-2)).toEqual(["library outside_album,library_album", "guest null"]);
  });

  it("album_from_the_first_page_takes_its_sorted_place_in_the_broadcast_library", async () => {
    const fake_client = create_spotify_web_api_client_with_player(
      [false],
      create_player_state_of_guest_album_with_cover(),
      [false],
      [create_spotify_saved_album_item_of_outside_album_with_cover()],
    );
    const { owner, send_request, broadcast_events } = create_owner_with_fakes(
      {
        load_saved_albums_library: async () =>
          create_fresh_saved_albums_library([
            create_saved_album("a_album", "2026-12-01T00:00:00Z"),
            create_saved_album("z_album", "2026-01-01T00:00:00Z"),
          ]),
        create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
        cache_guest_album_cover: async () => ({ guest_cover_cached: true, cover_dominant_colour: "#336699" }),
      },
      { saved_album_sort_order: "album_name_a_to_z" },
    );
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await send_request("shelf_edge", { request_kind: "save_guest_album", spotify_album_id: "outside_album" }).handled;
    await settle_promises();
    const library_broadcasts = broadcast_events.filter(
      (broadcast_event) => broadcast_event.event_name === SHELF_LIBRARY_CHANGED_EVENT,
    );
    const last_library_state = library_broadcasts.at(-1)!.payload as ShelfLibraryState;
    expect(last_library_state.sorted_saved_albums.map((saved_album) => saved_album.spotify_album_id)).toEqual([
      "a_album",
      "outside_album",
      "z_album",
    ]);
  });

  it("save_guest_album_runs_the_full_sync_when_the_first_page_does_not_hold_the_album", async () => {
    const fake_client = create_spotify_web_api_client_with_player(
      [false],
      create_player_state_of_album("outside_album"),
      [false],
      [create_spotify_saved_album_item("other_new_album", "2026-12-07T11:59:00Z")],
    );
    let sync_call_count = 0;
    const { owner, send_request, saved_saved_albums_libraries } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([LIBRARY_ALBUM]),
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      sync_saved_albums_library: async () => {
        sync_call_count += 1;
        return create_fresh_saved_albums_library([LIBRARY_ALBUM]);
      },
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await send_request("shelf_edge", { request_kind: "save_guest_album", spotify_album_id: "outside_album" }).handled;
    await settle_promises();
    expect(fake_client.saved_albums_request_paths).toEqual(["/me/albums?limit=10&offset=0"]);
    expect(sync_call_count).toBe(1);
    expect(saved_saved_albums_libraries).toEqual([]);
  });

  it("failed_first_page_request_leaves_the_library_and_the_saved_guest_and_logs_the_error", async () => {
    const first_page_error = new SpotifyRateLimitedError(NOW_MS + 60_000);
    const fake_client = create_spotify_web_api_client_with_player(
      [false],
      create_player_state_of_album("outside_album"),
      [false],
      first_page_error,
    );
    let sync_call_count = 0;
    const { owner, send_request, broadcast_events, saved_saved_albums_libraries } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([LIBRARY_ALBUM]),
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      sync_saved_albums_library: async () => {
        sync_call_count += 1;
        return create_fresh_saved_albums_library([LIBRARY_ALBUM]);
      },
    });
    const warnings: unknown[][] = [];
    const original_console_warn = console.warn;
    console.warn = (...warning_arguments: unknown[]) => warnings.push(warning_arguments);
    try {
      await owner.start();
      await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
      broadcast_events.length = 0;
      await send_request("shelf_edge", { request_kind: "save_guest_album", spotify_album_id: "outside_album" }).handled;
      await settle_promises();
    } finally {
      console.warn = original_console_warn;
    }
    expect(sync_call_count).toBe(0);
    expect(saved_saved_albums_libraries).toEqual([]);
    expect(broadcast_events.map((broadcast_event) => broadcast_event.event_name)).not.toContain(SHELF_LIBRARY_CHANGED_EVENT);
    expect(now_playing_broadcasts(broadcast_events).at(-1)!.now_playing_guest_album?.saved_in_spotify_library_since_sync).toBe(true);
    expect(warnings.map((warning_arguments) => warning_arguments[1])).toContain(first_page_error);
  });

  it("add_of_a_guest_found_saved_waits_for_the_guest_cover_and_reuses_it", async () => {
    const fake_client = create_spotify_web_api_client_with_player(
      [false],
      create_player_state_of_guest_album_with_cover(),
      [true],
      [create_spotify_saved_album_item_of_outside_album_with_cover()],
    );
    let finish_guest_cover_cache: () => void = () => {};
    const saved_album_cover_cache_colours: (string | null)[] = [];
    const { owner, send_request, saved_saved_albums_libraries } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([LIBRARY_ALBUM]),
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      cache_guest_album_cover: async () => {
        await new Promise<void>((resolve) => (finish_guest_cover_cache = resolve));
        return { guest_cover_cached: true, cover_dominant_colour: "#336699" };
      },
      cache_saved_album_cover: async (saved_album) => {
        saved_album_cover_cache_colours.push(saved_album.cover_dominant_colour);
        return saved_album;
      },
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await settle_promises();
    expect(fake_client.saved_albums_request_paths).toHaveLength(1);
    expect(saved_album_cover_cache_colours).toEqual([]);
    finish_guest_cover_cache();
    await settle_promises();
    // The guest's colour is given, so the cover cache finds the guest's files and downloads nothing.
    expect(saved_album_cover_cache_colours).toEqual(["#336699"]);
    expect(saved_saved_albums_libraries.at(-1)!.saved_albums[0].cover_dominant_colour).toBe("#336699");
  });

  it("second_add_of_the_same_album_while_one_runs_joins_it_with_no_second_request", async () => {
    const fake_client = create_spotify_web_api_client_with_player(
      [false],
      create_player_state_of_guest_album_with_cover(),
      [true],
      [create_spotify_saved_album_item_of_outside_album_with_cover()],
    );
    let finish_guest_cover_cache: () => void = () => {};
    const { owner, send_request, saved_saved_albums_libraries } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([LIBRARY_ALBUM]),
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      cache_guest_album_cover: async () => {
        await new Promise<void>((resolve) => (finish_guest_cover_cache = resolve));
        return { guest_cover_cached: true, cover_dominant_colour: "#336699" };
      },
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await settle_promises();
    // The add of the check waits for the guest's cover. A tap on the "+" meanwhile starts a second add.
    await send_request("shelf_edge", { request_kind: "save_guest_album", spotify_album_id: "outside_album" }).handled;
    finish_guest_cover_cache();
    await settle_promises();
    expect(fake_client.saved_albums_request_paths).toEqual(["/me/albums?limit=10&offset=0"]);
    expect(saved_saved_albums_libraries).toHaveLength(1);
  });

  it("guest_found_saved_since_the_sync_is_added_from_the_first_page_without_a_full_sync", async () => {
    const fake_client = create_spotify_web_api_client_with_player(
      [false],
      create_player_state_of_guest_album_with_cover(),
      [true],
      [create_spotify_saved_album_item_of_outside_album_with_cover()],
    );
    let sync_call_count = 0;
    const { owner, send_request, broadcast_events, saved_saved_albums_libraries } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([LIBRARY_ALBUM]),
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      cache_guest_album_cover: async () => ({ guest_cover_cached: true, cover_dominant_colour: "#336699" }),
      sync_saved_albums_library: async () => {
        sync_call_count += 1;
        return create_fresh_saved_albums_library([LIBRARY_ALBUM]);
      },
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await settle_promises();
    expect(fake_client.saved_albums_request_paths).toEqual(["/me/albums?limit=10&offset=0"]);
    expect(sync_call_count).toBe(0);
    expect(saved_saved_albums_libraries.at(-1)!.saved_albums.map((saved_album) => saved_album.spotify_album_id)).toEqual([
      "outside_album",
      "library_album",
    ]);
    expect(now_playing_broadcasts(broadcast_events).at(-1)!.now_playing_guest_album).toBeNull();
  });

  it("save_guest_album_failure_leaves_the_guest_unsaved_and_sends_the_message_to_the_window_that_asked", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false], create_player_state_of_album("outside_album"));
    fake_client.spotify_web_api_client.send_request = async () => {
      throw new SpotifyWebApiError(500, null, "Server error");
    };
    let sync_call_count = 0;
    const { owner, send_request, broadcast_events, window_events } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([LIBRARY_ALBUM]),
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      sync_saved_albums_library: async () => {
        sync_call_count += 1;
        return create_fresh_saved_albums_library([LIBRARY_ALBUM]);
      },
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await settle_promises();
    const { request_id, handled } = send_request("shelf_edge", {
      request_kind: "save_guest_album",
      spotify_album_id: "outside_album",
    });
    await handled;
    expect(now_playing_guest_album_changes(broadcast_events).at(-1)!.saved_in_spotify_library_since_sync).toBe(false);
    expect(sync_call_count).toBe(0);
    const window_messages = window_events.filter((window_event) => window_event.event_name === SHELF_WINDOW_MESSAGE_EVENT);
    expect(window_messages).toEqual([
      {
        window_label: "shelf_edge",
        event_name: SHELF_WINDOW_MESSAGE_EVENT,
        payload: { message_text: "Spotify could not add the album to your library." },
      },
    ]);
    const reply = window_events.find(
      (window_event) => (window_event.payload as ShelfAppStateReply).request_id === request_id,
    )!.payload;
    expect(reply).toEqual({ request_id, reply_ok: true, reply_value: false });
  });

  it("save_guest_album_during_a_rate_limit_block_sends_the_rate_limit_text", async () => {
    const rate_limited_until_ms = NOW_MS + 3_600_000;
    const fake_client = create_spotify_web_api_client_with_player([false], create_player_state_of_album("outside_album"));
    fake_client.spotify_web_api_client.send_request = async () => {
      throw new SpotifyRateLimitedError(rate_limited_until_ms);
    };
    const { owner, send_request, window_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "save_guest_album", spotify_album_id: "outside_album" }).handled;
    expect(window_message_texts(window_events)).toEqual([new SpotifyRateLimitedError(rate_limited_until_ms).message]);
  });

  it("cover_of_a_guest_that_already_left_is_not_broadcast", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    const player_states: SpotifyPlayerState[] = [
      create_player_state_of_guest_album_with_cover(),
      create_player_state_of_album("library_album"),
    ];
    fake_client.spotify_web_api_client.get_json_or_null = async <ResponseBody>() =>
      (player_states.shift() ?? null) as ResponseBody;
    let finish_cover_cache: () => void = () => {};
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      load_saved_albums_library: async () => create_fresh_saved_albums_library([LIBRARY_ALBUM]),
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      cache_guest_album_cover: async () => {
        await new Promise<void>((resolve) => (finish_cover_cache = resolve));
        return { guest_cover_cached: true, cover_dominant_colour: "#336699" };
      },
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    finish_cover_cache();
    await settle_promises();
    const last_now_playing_broadcast = now_playing_broadcasts(broadcast_events).at(-1)!;
    expect(last_now_playing_broadcast.now_playing_guest_album).toBeNull();
  });

  it("guest_whose_cover_cannot_be_cached_ends_its_cover_attempt_without_a_cover", async () => {
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () =>
        create_spotify_web_api_client_with_player([false], create_player_state_of_guest_album_with_cover(), null)
          .spotify_web_api_client,
      cache_guest_album_cover: async () => {
        throw new Error("Cover download failed (404)");
      },
    });
    const original_console_warn = console.warn;
    console.warn = () => {};
    try {
      await owner.start();
      await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
      await settle_promises();
    } finally {
      console.warn = original_console_warn;
    }
    const last_guest_album = now_playing_guest_album_changes(broadcast_events).at(-1)!;
    expect(last_guest_album.guest_cover_cached).toBe(true);
    expect(last_guest_album.cover_image_url).toBeNull();
  });

  it("guest_that_appears_during_a_sync_keeps_its_cover", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    const player_states: (SpotifyPlayerState | null)[] = [null, create_player_state_of_guest_album_with_cover()];
    fake_client.spotify_web_api_client.get_json_or_null = async <ResponseBody>() =>
      (player_states.shift() ?? null) as ResponseBody;
    let finish_sync: () => void = () => {};
    let kept_cover_image_urls_at_deletion: readonly string[] = [];
    const { owner, send_request } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      sync_saved_albums_library: async (_spotify_web_api_client, _previous_library, _on_progress, read_kept_cover_image_urls) => {
        await new Promise<void>((resolve) => (finish_sync = resolve));
        kept_cover_image_urls_at_deletion = read_kept_cover_image_urls();
        return create_fresh_saved_albums_library([]);
      },
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    const sync = send_request("shelf_popup", { request_kind: "sync_library" }).handled;
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    finish_sync();
    await sync;
    expect(kept_cover_image_urls_at_deletion).toEqual(["https://i.scdn.co/image/ab67616d0000b273guest"]);
  });

  it("sync_keeps_the_guest_cover", async () => {
    const sync_kept_cover_image_urls: (readonly string[])[] = [];
    const { owner, send_request } = create_owner_with_fakes({
      create_spotify_web_api_client: () =>
        create_spotify_web_api_client_with_player([false], create_player_state_of_guest_album_with_cover())
          .spotify_web_api_client,
      sync_saved_albums_library: async (_spotify_web_api_client, _previous_library, _on_progress, read_kept_cover_image_urls) => {
        sync_kept_cover_image_urls.push(read_kept_cover_image_urls());
        return create_fresh_saved_albums_library([]);
      },
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await send_request("shelf_popup", { request_kind: "sync_library" }).handled;
    expect(sync_kept_cover_image_urls).toEqual([["https://i.scdn.co/image/ab67616d0000b273guest"]]);
  });

  it("next_and_previous_send_post_and_poll_one_second_later", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    const { owner, send_request, timeout_delays } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_edge", { request_kind: "skip_to_next_track" }).handled;
    await send_request("shelf_popup", { request_kind: "skip_to_previous_track" }).handled;
    expect(fake_client.sent_requests).toEqual([
      { path: "/me/player/next", method: "POST", body: undefined },
      { path: "/me/player/previous", method: "POST", body: undefined },
    ]);
    expect(timeout_delays).toEqual([1_000, 1_000]);
  });

  it("previous_after_more_than_5_seconds_of_the_track_restarts_it", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false], PAUSED_PLAYER_STATE_WITH_TRACK_T3_AT_61_SECONDS);
    const { owner, send_request, timeout_delays } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await send_request("shelf_popup", { request_kind: "skip_to_previous_track" }).handled;
    expect(fake_client.sent_requests).toEqual([
      { path: "/me/player/seek?position_ms=0", method: "PUT", body: undefined },
    ]);
    expect(timeout_delays).toContain(1_000);
  });

  it("previous_within_5_seconds_of_the_track_skips_to_the_previous_track", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false], {
      ...PAUSED_PLAYER_STATE_WITH_TRACK_T3_AT_61_SECONDS,
      progress_ms: 5_000,
    });
    const { owner, send_request } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "poll_now_playing" }).handled;
    await send_request("shelf_popup", { request_kind: "skip_to_previous_track" }).handled;
    expect(fake_client.sent_requests).toEqual([{ path: "/me/player/previous", method: "POST", body: undefined }]);
  });

  it("premium_required_names_next_and_previous", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    fake_client.spotify_web_api_client.send_request = async () => {
      throw new SpotifyWebApiError(403, "PREMIUM_REQUIRED", "Premium required");
    };
    const { owner, send_request, window_events, timeout_delays } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_edge", { request_kind: "skip_to_next_track" }).handled;
    await send_request("shelf_edge", { request_kind: "skip_to_previous_track" }).handled;
    expect(window_message_texts(window_events)).toEqual([
      "Shelf needs Spotify Premium to skip to the next track.",
      "Shelf needs Spotify Premium to skip to the previous track.",
    ]);
    expect(timeout_delays).toEqual([]);
  });

  it("next_refused_for_another_reason_sends_no_message_and_polls_at_once", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    fake_client.spotify_web_api_client.send_request = async () => {
      throw new SpotifyWebApiError(403, null, "Player command failed: Restriction violated");
    };
    let player_read_count = 0;
    const { get_json_or_null } = fake_client.spotify_web_api_client;
    fake_client.spotify_web_api_client.get_json_or_null = <ResponseBody>(path: string) => {
      player_read_count += 1;
      return get_json_or_null<ResponseBody>(path);
    };
    const { owner, send_request, window_events, timeout_delays } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_edge", { request_kind: "skip_to_next_track" }).handled;
    expect(window_message_texts(window_events)).toEqual([]);
    expect(player_read_count).toBe(1);
    expect(timeout_delays).toEqual([]);
  });

  it("previous_failure_goes_to_the_requesting_window", async () => {
    const fake_client = create_spotify_web_api_client_with_player([false]);
    fake_client.spotify_web_api_client.send_request = async () => {
      throw new Error("Timeout");
    };
    const { owner, send_request, window_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
    });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "skip_to_previous_track" }).handled;
    expect(window_events.filter((window_event) => window_event.event_name === SHELF_WINDOW_MESSAGE_EVENT)).toEqual([
      {
        window_label: "shelf_popup",
        event_name: SHELF_WINDOW_MESSAGE_EVENT,
        payload: { message_text: "Spotify could not skip to the previous track: Timeout" },
      },
    ]);
  });

  it("next_and_previous_without_an_account_do_nothing", async () => {
    let sent_request_count = 0;
    const { owner, send_request, window_events, timeout_delays } = create_owner_with_fakes({
      start_access_token_session_from_keychain: async () => null,
      create_spotify_web_api_client: () => ({
        get_json: async <ResponseBody>() => ({}) as ResponseBody,
        get_json_or_null: async () => null,
        get_rate_limited_until_ms: () => null,
        send_request: async () => {
          sent_request_count += 1;
          return new Response(null, { status: 204 });
        },
      }),
    });
    await owner.start();
    await send_request("shelf_edge", { request_kind: "skip_to_next_track" }).handled;
    await send_request("shelf_edge", { request_kind: "skip_to_previous_track" }).handled;
    expect(sent_request_count).toBe(0);
    expect(window_message_texts(window_events)).toEqual([]);
    expect(timeout_delays).toEqual([]);
  });

  it("next_and_previous_in_demo_mode_send_the_demo_notice", async () => {
    const { owner, send_request, window_events } = create_owner_with_fakes({}, { demo_mode_enabled: true });
    await owner.start();
    await send_request("shelf_edge", { request_kind: "skip_to_next_track" }).handled;
    await send_request("shelf_popup", { request_kind: "skip_to_previous_track" }).handled;
    const demo_notice_text = "This is the demo library. Connect Spotify in Settings to play your own albums.";
    expect(window_message_texts(window_events)).toEqual([demo_notice_text, demo_notice_text]);
  });

  it("pause_and_resume_in_demo_mode_send_the_demo_notice", async () => {
    const { owner, send_request, window_events } = create_owner_with_fakes({}, { demo_mode_enabled: true });
    await owner.start();
    await send_request("shelf_popup", { request_kind: "pause_playback" }).handled;
    await send_request("shelf_edge", { request_kind: "resume_playback" }).handled;
    const window_messages = window_events.filter(
      (window_event) => window_event.event_name === SHELF_WINDOW_MESSAGE_EVENT,
    );
    const demo_notice = { message_text: "This is the demo library. Connect Spotify in Settings to play your own albums." };
    expect(window_messages).toEqual([
      { window_label: "shelf_popup", event_name: SHELF_WINDOW_MESSAGE_EVENT, payload: demo_notice },
      { window_label: "shelf_edge", event_name: SHELF_WINDOW_MESSAGE_EVENT, payload: demo_notice },
    ]);
  });
});

describe("ShelfAppStateOwner start with a failed GET /me", () => {
  /** A library synced 7 hours ago, so that a successful start syncs it. */
  const stale_library = {
    ...create_fresh_saved_albums_library([create_saved_album("album_1", "2024-01-01T00:00:00Z")]),
    synced_at: new Date(NOW_MS - 7 * 3_600_000).toISOString(),
  };

  function create_owner_with_failing_current_user(current_user_errors: unknown[], rate_limited_until_ms: number | null = null) {
    const fake_clock = { now_ms: NOW_MS };
    const fake_client = create_spotify_web_api_client_with_failing_current_user(current_user_errors, fake_clock, rate_limited_until_ms);
    let sync_count = 0;
    let deleted_refresh_token_count = 0;
    const owner_with_fakes = create_owner_with_fakes({
      load_saved_albums_library: async () => stale_library,
      create_spotify_web_api_client: () => fake_client.spotify_web_api_client,
      sync_saved_albums_library: async () => {
        sync_count += 1;
        return create_fresh_saved_albums_library([create_saved_album("album_1", "2024-01-01T00:00:00Z")]);
      },
      delete_spotify_refresh_token: async () => {
        deleted_refresh_token_count += 1;
      },
      now_ms: () => fake_clock.now_ms,
      spotify_web_api_rate_limit_gate: fake_client.fake_spotify_web_api_rate_limit_gate,
    });
    return {
      ...owner_with_fakes,
      fake_clock,
      fake_client,
      read_sync_count: () => sync_count,
      read_deleted_refresh_token_count: () => deleted_refresh_token_count,
    };
  }

  it("a_429_keeps_the_account_connected_shows_the_library_and_the_rate_limit_block_and_retries_after_the_block", async () => {
    const rate_limited_until_ms = NOW_MS + 3_600_000;
    const { owner, send_request, window_events, broadcast_events, timeout_delays, run_pending_timeouts, fake_clock, fake_client, read_sync_count } =
      create_owner_with_failing_current_user([new SpotifyRateLimitedError(rate_limited_until_ms)], rate_limited_until_ms);
    await owner.start();
    const snapshot = await request_state_snapshot(send_request, window_events);
    expect(snapshot.account).toMatchObject({
      spotify_account_connected: true,
      connected_spotify_display_name: null,
      connection_status_message: null,
      spotify_rate_limit_block: { rate_limited_until_ms, quota_exceeded: false },
    });
    expect(snapshot.library.album_view_available).toBe(true);
    expect(snapshot.library.sorted_saved_albums.map((saved_album) => saved_album.spotify_album_id)).toEqual(["album_1"]);
    expect(read_sync_count()).toBe(0);
    // The retry of GET /me, and the end of the broadcast block.
    expect(timeout_delays).toEqual([3_600_000, 3_600_000]);

    fake_clock.now_ms = rate_limited_until_ms;
    run_pending_timeouts();
    await settle_promises();
    expect(fake_client.read_current_user_request_count()).toBe(2);
    expect(account_broadcasts(broadcast_events).at(-1)).toMatchObject({
      spotify_account_connected: true,
      connected_spotify_display_name: "User One",
      spotify_rate_limit_block: null,
    });
    expect(read_sync_count()).toBe(1);
  });

  it("a_network_error_keeps_the_account_connected_and_retries_after_30_seconds", async () => {
    const { owner, send_request, window_events, broadcast_events, timeout_delays, run_pending_timeouts, read_sync_count } =
      create_owner_with_failing_current_user([new TypeError("Load failed")]);
    await owner.start();
    const snapshot = await request_state_snapshot(send_request, window_events);
    expect(snapshot.account).toMatchObject({ spotify_account_connected: true, spotify_rate_limit_block: null });
    expect(timeout_delays).toEqual([30_000]);
    expect(read_sync_count()).toBe(0);
    run_pending_timeouts();
    await settle_promises();
    expect(account_broadcasts(broadcast_events).at(-1)!.connected_spotify_display_name).toBe("User One");
    expect(read_sync_count()).toBe(1);
  });

  it("a_rejected_refresh_token_disconnects_and_deletes_the_refresh_token", async () => {
    const { owner, send_request, window_events, timeout_delays, read_deleted_refresh_token_count } =
      create_owner_with_failing_current_user([new SpotifyRefreshTokenRejectedError("Spotify rejected the refresh token.")]);
    await owner.start();
    const snapshot = await request_state_snapshot(send_request, window_events);
    expect(snapshot.account).toMatchObject({
      spotify_account_connected: false,
      connected_spotify_display_name: null,
      connection_status_message: "Spotify rejected the refresh token.",
    });
    expect(snapshot.library.album_view_available).toBe(false);
    expect(read_deleted_refresh_token_count()).toBe(1);
    expect(timeout_delays).toEqual([]);
  });

  it("a_403_at_start_disconnects_shows_the_error_keeps_the_refresh_token_and_does_not_retry", async () => {
    const forbidden_error = new SpotifyWebApiError(403, null, "Spotify Web API request failed (403): Forbidden");
    const { owner, send_request, window_events, broadcast_events, timeout_delays, read_deleted_refresh_token_count } =
      create_owner_with_failing_current_user([forbidden_error]);
    await owner.start();
    await settle_promises();
    const snapshot = await request_state_snapshot(send_request, window_events);
    expect(snapshot.account).toMatchObject({
      spotify_account_connected: false,
      connection_status_message: forbidden_error.message,
    });
    expect(snapshot.library.album_view_available).toBe(false);
    expect(account_broadcasts(broadcast_events).at(-1)!.spotify_account_connected).toBe(false);
    expect(read_deleted_refresh_token_count()).toBe(0);
    expect(timeout_delays).toEqual([]);
  });

  it("a_403_at_connect_makes_connect_fail_with_the_error_and_leaves_the_account_disconnected", async () => {
    const forbidden_error = new SpotifyWebApiError(403, null, "Spotify Web API request failed (403): Forbidden");
    let deleted_refresh_token_count = 0;
    const { owner, send_request, window_events, broadcast_events, timeout_delays } = create_owner_with_fakes(
      {
        create_spotify_web_api_client: () =>
          create_spotify_web_api_client_with_failing_current_user([forbidden_error], { now_ms: NOW_MS }, null)
            .spotify_web_api_client,
        authorize_spotify_with_pkce: async () => ({ access_token: "access_token_2", expires_in: 3600, refresh_token: "refresh_token_2" }),
        delete_spotify_refresh_token: async () => {
          deleted_refresh_token_count += 1;
        },
      },
      { spotify_client_id: null },
    );
    await owner.start();
    const connect_request = send_request("shelf_popup", { request_kind: "connect_spotify", spotify_client_id: "client_id_1" });
    await connect_request.handled;
    const connect_reply = window_events.find(
      (window_event) => (window_event.payload as ShelfAppStateReply).request_id === connect_request.request_id,
    )!.payload as ShelfAppStateReply;
    expect(connect_reply).toMatchObject({ reply_ok: false, reply_error_message: forbidden_error.message });
    expect(account_broadcasts(broadcast_events).at(-1)).toMatchObject({
      spotify_account_connected: false,
      connection_status_message: forbidden_error.message,
    });
    expect(deleted_refresh_token_count).toBe(0);
    expect(timeout_delays).toEqual([]);
  });

  it("a_5xx_at_start_keeps_the_account_connected_and_retries_after_30_seconds", async () => {
    const { owner, send_request, window_events, timeout_delays } = create_owner_with_failing_current_user([
      new SpotifyWebApiError(503, null, "Spotify Web API request failed (503): Service Unavailable"),
    ]);
    await owner.start();
    const snapshot = await request_state_snapshot(send_request, window_events);
    expect(snapshot.account).toMatchObject({ spotify_account_connected: true, connection_status_message: null });
    expect(timeout_delays).toEqual([30_000]);
  });

  it("a_block_that_ended_while_no_window_showed_leaves_no_rate_limit_block_once_a_window_shows", async () => {
    const rate_limited_until_ms = NOW_MS + 3_600_000;
    const { owner, send_request, broadcast_events, fake_clock } = create_owner_with_failing_current_user(
      [new SpotifyRateLimitedError(rate_limited_until_ms)],
      rate_limited_until_ms,
    );
    await owner.start();
    await settle_promises();
    expect(account_broadcasts(broadcast_events).at(-1)!.spotify_rate_limit_block).toEqual({
      rate_limited_until_ms,
      quota_exceeded: false,
    });
    fake_clock.now_ms = rate_limited_until_ms;
    await send_request("shelf_edge", { request_kind: "shelf_window_visibility_changed", shelf_window_visible: true }).handled;
    expect(account_broadcasts(broadcast_events).at(-1)!.spotify_rate_limit_block).toBeNull();
  });

  it("a_5xx_of_the_token_refresh_before_get_me_keeps_the_account_connected_and_retries_after_30_seconds", async () => {
    const { owner, send_request, window_events, broadcast_events, timeout_delays, run_pending_timeouts, read_sync_count } =
      create_owner_with_failing_current_user([
        new SpotifyTokenRequestError(503, "Spotify token request failed (503): no detail"),
      ]);
    await owner.start();
    await settle_promises();
    const snapshot = await request_state_snapshot(send_request, window_events);
    expect(snapshot.account).toMatchObject({ spotify_account_connected: true, connection_status_message: null });
    expect(snapshot.library.sorted_saved_albums.map((saved_album) => saved_album.spotify_album_id)).toEqual(["album_1"]);
    expect(timeout_delays).toEqual([30_000]);
    run_pending_timeouts();
    await settle_promises();
    expect(account_broadcasts(broadcast_events).at(-1)!.connected_spotify_display_name).toBe("User One");
    expect(read_sync_count()).toBe(1);
  });

  it("a_4xx_of_the_token_refresh_other_than_a_rejected_refresh_token_disconnects_and_keeps_the_refresh_token", async () => {
    const token_request_error = new SpotifyTokenRequestError(400, "Spotify token request failed (400): invalid_client");
    const { owner, send_request, window_events, timeout_delays, read_deleted_refresh_token_count } =
      create_owner_with_failing_current_user([token_request_error]);
    await owner.start();
    await settle_promises();
    const snapshot = await request_state_snapshot(send_request, window_events);
    expect(snapshot.account).toMatchObject({
      spotify_account_connected: false,
      connection_status_message: token_request_error.message,
    });
    expect(read_deleted_refresh_token_count()).toBe(0);
    expect(timeout_delays).toEqual([]);
  });

  it("sends_no_now_playing_poll_until_the_first_get_me_succeeds", async () => {
    const { owner, send_request, active_interval_handles, tick_intervals, run_pending_timeouts, fake_client } =
      create_owner_with_failing_current_user([new TypeError("Load failed")]);
    await owner.start();
    await settle_promises();
    await send_request("shelf_edge", { request_kind: "shelf_window_visibility_changed", shelf_window_visible: true }).handled;
    expect(active_interval_handles.size).toBe(0);
    await send_request("shelf_edge", { request_kind: "poll_now_playing" }).handled;
    await owner.handle_tray_icon_hovered();
    await send_request("shelf_edge", { request_kind: "pause_playback" }).handled;
    run_pending_timeouts();
    await settle_promises();
    // The pause went through, and the retry of GET /me ran. Its delayed poll ran before GET /me succeeded.
    expect(fake_client.read_other_request_count()).toBe(0);
    expect(fake_client.read_current_user_request_count()).toBe(2);
    expect(active_interval_handles.size).toBe(1);
    tick_intervals();
    await settle_promises();
    expect(fake_client.read_other_request_count()).toBe(1);
  });

  it("a_refresh_token_rejection_does_not_disconnect_an_account_that_connected_during_the_keychain_delete", async () => {
    const first_client = create_spotify_web_api_client_with_failing_current_user(
      [new SpotifyRefreshTokenRejectedError("Spotify rejected the refresh token.")],
      { now_ms: NOW_MS },
      null,
    );
    const second_client = create_spotify_web_api_client_with_failing_current_user([], { now_ms: NOW_MS }, null);
    const created_clients = [first_client, second_client];
    let end_keychain_delete: () => void = () => {};
    const { owner, send_request, broadcast_events, window_events } = create_owner_with_fakes({
      create_spotify_web_api_client: () => created_clients.shift()!.spotify_web_api_client,
      authorize_spotify_with_pkce: async () => ({ access_token: "access_token_2", expires_in: 3600, refresh_token: "refresh_token_2" }),
      delete_spotify_refresh_token: () => new Promise<void>((resolve) => (end_keychain_delete = resolve)),
    });
    await owner.start();
    await settle_promises();
    await send_request("shelf_popup", { request_kind: "connect_spotify", spotify_client_id: "client_id_1" }).handled;
    end_keychain_delete();
    await settle_promises();
    expect(account_broadcasts(broadcast_events).at(-1)).toMatchObject({
      spotify_account_connected: true,
      connected_spotify_display_name: "User One",
      connection_status_message: null,
    });
    const snapshot = await request_state_snapshot(send_request, window_events);
    expect(snapshot.account.spotify_account_connected).toBe(true);
  });

  /** An owner in demo mode whose gate reports `spotify_rate_limit_block` until the fake clock reaches its end. */
  function create_demo_mode_owner_with_rate_limit_block(spotify_rate_limit_block: SpotifyRateLimitBlock) {
    const fake_clock = { now_ms: NOW_MS };
    const fake_rate_limit = { spotify_rate_limit_block };
    const owner_with_fakes = create_owner_with_fakes(
      {
        now_ms: () => fake_clock.now_ms,
        spotify_web_api_rate_limit_gate: create_fake_spotify_web_api_rate_limit_gate(() =>
          fake_rate_limit.spotify_rate_limit_block.rate_limited_until_ms > fake_clock.now_ms
            ? fake_rate_limit.spotify_rate_limit_block
            : null,
        ),
      },
      { demo_mode_enabled: true },
    );
    return { ...owner_with_fakes, fake_clock, fake_rate_limit };
  }

  it("a_rate_limit_block_in_demo_mode_clears_at_its_end_without_a_request_or_a_poll", async () => {
    const { owner, broadcast_events, fake_clock, run_pending_timeouts } = create_demo_mode_owner_with_rate_limit_block({
      rate_limited_until_ms: NOW_MS + 300_000,
      quota_exceeded: false,
    });
    await owner.start();
    expect(account_broadcasts(broadcast_events).at(-1)!.spotify_rate_limit_block).not.toBeNull();
    fake_clock.now_ms = NOW_MS + 300_000;
    run_pending_timeouts();
    expect(account_broadcasts(broadcast_events).at(-1)!.spotify_rate_limit_block).toBeNull();
  });

  it("a_rate_limit_block_extended_by_a_second_429_clears_at_the_later_end", async () => {
    const { owner, send_request, broadcast_events, fake_clock, fake_rate_limit, run_pending_timeouts } =
      create_demo_mode_owner_with_rate_limit_block({ rate_limited_until_ms: NOW_MS + 60_000, quota_exceeded: false });
    await owner.start();
    fake_rate_limit.spotify_rate_limit_block = { rate_limited_until_ms: NOW_MS + 120_000, quota_exceeded: false };
    await send_request("shelf_popup", { request_kind: "get_state_snapshot" }).handled;
    fake_clock.now_ms = NOW_MS + 60_000;
    run_pending_timeouts();
    expect(account_broadcasts(broadcast_events).at(-1)!.spotify_rate_limit_block).toEqual({
      rate_limited_until_ms: NOW_MS + 120_000,
      quota_exceeded: false,
    });
    fake_clock.now_ms = NOW_MS + 120_000;
    run_pending_timeouts();
    expect(account_broadcasts(broadcast_events).at(-1)!.spotify_rate_limit_block).toBeNull();
  });

  it("broadcasts_the_account_state_only_when_the_end_or_the_reason_of_the_rate_limit_block_changes", async () => {
    let spotify_rate_limit_block: SpotifyRateLimitBlock | null = null;
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      spotify_web_api_rate_limit_gate: create_fake_spotify_web_api_rate_limit_gate(() => spotify_rate_limit_block),
    });
    await owner.start();
    await settle_promises();
    const read_broadcast_blocks_after_request = async () => {
      await send_request("shelf_popup", { request_kind: "get_state_snapshot" }).handled;
      return account_broadcasts(broadcast_events).map((account_state) => account_state.spotify_rate_limit_block);
    };
    const broadcast_count_at_start = (await read_broadcast_blocks_after_request()).length;
    spotify_rate_limit_block = { rate_limited_until_ms: NOW_MS + 60_000, quota_exceeded: false };
    await read_broadcast_blocks_after_request();
    spotify_rate_limit_block = { rate_limited_until_ms: NOW_MS + 60_000, quota_exceeded: false };
    await read_broadcast_blocks_after_request();
    spotify_rate_limit_block = { rate_limited_until_ms: NOW_MS + 60_000, quota_exceeded: true };
    await read_broadcast_blocks_after_request();
    spotify_rate_limit_block = { rate_limited_until_ms: NOW_MS + 61_000, quota_exceeded: true };
    await read_broadcast_blocks_after_request();
    spotify_rate_limit_block = null;
    expect((await read_broadcast_blocks_after_request()).slice(broadcast_count_at_start)).toEqual([
      { rate_limited_until_ms: NOW_MS + 60_000, quota_exceeded: false },
      { rate_limited_until_ms: NOW_MS + 60_000, quota_exceeded: true },
      { rate_limited_until_ms: NOW_MS + 61_000, quota_exceeded: true },
      null,
    ]);
  });

  it("a_rate_limit_block_stays_in_the_account_state_across_a_reconnect_and_a_disconnect", async () => {
    const rate_limited_until_ms = NOW_MS + 3_600_000;
    const spotify_rate_limit_block = { rate_limited_until_ms, quota_exceeded: true };
    const { owner, send_request, broadcast_events } = create_owner_with_fakes({
      spotify_web_api_rate_limit_gate: create_fake_spotify_web_api_rate_limit_gate(() => spotify_rate_limit_block),
      // Each new client gets the block only from the shared gate.
      create_spotify_web_api_client: () =>
        create_spotify_web_api_client_with_failing_current_user(
          [new SpotifyRateLimitedError(rate_limited_until_ms)],
          { now_ms: NOW_MS },
          null,
        ).spotify_web_api_client,
      authorize_spotify_with_pkce: async () => ({ access_token: "access_token_2", expires_in: 3600, refresh_token: "refresh_token_2" }),
    });
    await owner.start();
    expect(account_broadcasts(broadcast_events).at(-1)!.spotify_rate_limit_block).toEqual(spotify_rate_limit_block);
    await send_request("shelf_popup", { request_kind: "connect_spotify", spotify_client_id: "client_id_1" }).handled;
    expect(
      account_broadcasts(broadcast_events).every(
        (account_state) => account_state.spotify_rate_limit_block?.quota_exceeded === true,
      ),
    ).toBe(true);
    await send_request("shelf_popup", { request_kind: "disconnect_spotify" }).handled;
    expect(account_broadcasts(broadcast_events).at(-1)).toMatchObject({
      spotify_account_connected: false,
      spotify_rate_limit_block: spotify_rate_limit_block,
    });
  });

  it("start_completes_and_shows_the_stored_library_while_get_me_is_still_pending", async () => {
    let current_user_request_count = 0;
    const { owner, send_request, window_events, broadcast_events } = create_owner_with_fakes({
      load_saved_albums_library: async () => stale_library,
      create_spotify_web_api_client: () => ({
        ...create_spotify_web_api_client_with_failing_current_user([], { now_ms: NOW_MS }, null).spotify_web_api_client,
        get_json: <ResponseBody>() => {
          current_user_request_count += 1;
          return new Promise<ResponseBody>(() => {});
        },
      }),
    });
    await owner.start();
    expect(current_user_request_count).toBe(1);
    const snapshot = await request_state_snapshot(send_request, window_events);
    expect(snapshot.account).toMatchObject({ spotify_account_connected: true, connected_spotify_display_name: null });
    expect(snapshot.library.sorted_saved_albums.map((saved_album) => saved_album.spotify_album_id)).toEqual(["album_1"]);
    expect(account_broadcasts(broadcast_events).at(-1)!.spotify_account_connected).toBe(true);
  });

  it("disconnect_stops_a_pending_get_me_retry", async () => {
    const { owner, send_request, run_pending_timeouts, fake_client, read_sync_count } = create_owner_with_failing_current_user([
      new TypeError("Load failed"),
    ]);
    await owner.start();
    await settle_promises();
    await send_request("shelf_popup", { request_kind: "disconnect_spotify" }).handled;
    run_pending_timeouts();
    await settle_promises();
    expect(fake_client.read_current_user_request_count()).toBe(1);
    expect(read_sync_count()).toBe(0);
  });

  it("connecting_another_account_stops_a_pending_get_me_retry_of_the_old_account", async () => {
    const first_client = create_spotify_web_api_client_with_failing_current_user([new TypeError("Load failed")], { now_ms: NOW_MS }, null);
    const second_client = create_spotify_web_api_client_with_failing_current_user([], { now_ms: NOW_MS }, null);
    const created_clients = [first_client, second_client];
    const { owner, send_request, broadcast_events, run_pending_timeouts } = create_owner_with_fakes({
      create_spotify_web_api_client: () => created_clients.shift()!.spotify_web_api_client,
      authorize_spotify_with_pkce: async () => ({ access_token: "access_token_2", expires_in: 3600, refresh_token: "refresh_token_2" }),
    });
    await owner.start();
    await settle_promises();
    await send_request("shelf_popup", { request_kind: "connect_spotify", spotify_client_id: "client_id_1" }).handled;
    run_pending_timeouts();
    await settle_promises();
    expect(first_client.read_current_user_request_count()).toBe(1);
    expect(second_client.read_current_user_request_count()).toBe(1);
    expect(account_broadcasts(broadcast_events).at(-1)).toMatchObject({
      spotify_account_connected: true,
      connected_spotify_display_name: "User One",
    });
  });

  it("a_successful_get_me_at_start_syncs_a_stale_library_at_once", async () => {
    const { owner, timeout_delays, read_sync_count } = create_owner_with_failing_current_user([]);
    await owner.start();
    await settle_promises();
    expect(read_sync_count()).toBe(1);
    expect(timeout_delays).toEqual([]);
  });
});

/** A rate-limit gate that reports the block of `read_spotify_rate_limit_block`. */
function create_fake_spotify_web_api_rate_limit_gate(
  read_spotify_rate_limit_block: () => SpotifyRateLimitBlock | null,
): ShelfAppStateOwnerDependencies["spotify_web_api_rate_limit_gate"] {
  return {
    get_rate_limit_block: read_spotify_rate_limit_block,
    get_rate_limited_until_ms: () => read_spotify_rate_limit_block()?.rate_limited_until_ms ?? null,
  };
}

/**
 * A Web API client whose GET /me throws each of `current_user_errors` in turn, then answers "User One".
 * It reports a rate-limit block while `rate_limited_until_ms` is later than the fake clock.
 */
function create_spotify_web_api_client_with_failing_current_user(
  current_user_errors: unknown[],
  fake_clock: { now_ms: number },
  rate_limited_until_ms: number | null,
) {
  let current_user_request_count = 0;
  /** Every request but `GET /me`: player reads and Liked Songs or library checks. */
  let other_request_count = 0;
  const read_rate_limited_until_ms = () =>
    rate_limited_until_ms !== null && rate_limited_until_ms > fake_clock.now_ms ? rate_limited_until_ms : null;
  const spotify_web_api_client: ShelfSpotifyWebApiClient = {
    get_json: async <ResponseBody>(path: string) => {
      if (path !== "/me") {
        other_request_count += 1;
        return [false] as ResponseBody;
      }
      current_user_request_count += 1;
      const current_user_error = current_user_errors.shift();
      if (current_user_error) {
        throw current_user_error;
      }
      return { id: "user_1", display_name: "User One" } as ResponseBody;
    },
    get_json_or_null: async () => {
      other_request_count += 1;
      return null;
    },
    get_rate_limited_until_ms: read_rate_limited_until_ms,
    send_request: async () => new Response(null, { status: 204 }),
  };
  return {
    spotify_web_api_client,
    /** A plain rate limit, not an exceeded quota. */
    fake_spotify_web_api_rate_limit_gate: create_fake_spotify_web_api_rate_limit_gate(() => {
      const current_rate_limited_until_ms = read_rate_limited_until_ms();
      return current_rate_limited_until_ms === null
        ? null
        : { rate_limited_until_ms: current_rate_limited_until_ms, quota_exceeded: false };
    }),
    read_current_user_request_count: () => current_user_request_count,
    read_other_request_count: () => other_request_count,
  };
}

/** Sends `get_state_snapshot` and returns the snapshot of the reply. */
async function request_state_snapshot(
  send_request: (
    window_label: ShelfWindowLabel,
    request_body: ShelfAppStateRequestBody,
  ) => { request_id: string; handled: Promise<void> },
  window_events: RecordedEvent[],
): Promise<ShelfAppStateSnapshot> {
  const snapshot_request = send_request("shelf_popup", { request_kind: "get_state_snapshot" });
  await snapshot_request.handled;
  const snapshot_reply = window_events.find(
    (window_event) => (window_event.payload as ShelfAppStateReply).request_id === snapshot_request.request_id,
  )!.payload as ShelfAppStateReply & { reply_ok: true };
  return snapshot_reply.reply_value as ShelfAppStateSnapshot;
}

function account_broadcasts(broadcast_events: RecordedEvent[]): ShelfAccountState[] {
  return broadcast_events
    .filter((broadcast_event) => broadcast_event.event_name === SHELF_ACCOUNT_STATE_CHANGED_EVENT)
    .map((broadcast_event) => broadcast_event.payload as ShelfAccountState);
}

function count_now_playing_broadcasts(broadcast_events: RecordedEvent[]): number {
  return broadcast_events.filter((broadcast_event) => broadcast_event.event_name === SHELF_NOW_PLAYING_CHANGED_EVENT)
    .length;
}

/** Lets the promises that a request or an interval tick started finish. */
async function settle_promises(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) {
    await Promise.resolve();
  }
}

function window_message_texts(window_events: RecordedEvent[]): string[] {
  return window_events
    .filter((window_event) => window_event.event_name === SHELF_WINDOW_MESSAGE_EVENT)
    .map((window_event) => (window_event.payload as { message_text: string }).message_text);
}

/** Each guest that a now-playing broadcast sends, when it differs from the guest of the broadcast before. Null guests are left out. */
function now_playing_guest_album_changes(broadcast_events: RecordedEvent[]): GuestAlbum[] {
  const guest_albums = now_playing_broadcasts(broadcast_events).map((now_playing_state) => now_playing_state.now_playing_guest_album);
  return guest_albums.flatMap((guest_album, broadcast_index) =>
    guest_album && JSON.stringify(guest_album) !== JSON.stringify(guest_albums[broadcast_index - 1]) ? [guest_album] : [],
  );
}

function now_playing_broadcasts(broadcast_events: RecordedEvent[]): ShelfNowPlayingState[] {
  return broadcast_events
    .filter((broadcast_event) => broadcast_event.event_name === SHELF_NOW_PLAYING_CHANGED_EVENT)
    .map((broadcast_event) => broadcast_event.payload as ShelfNowPlayingState);
}

/** GET /me/player always plays track t1 of album a1 at 0:00. */
const PLAYER_STATE_WITH_TRACK_T1: SpotifyPlayerState = {
  is_playing: true,
  progress_ms: 0,
  item: {
    type: "track",
    id: "t1",
    uri: "spotify:track:t1",
    name: "Track t1",
    duration_ms: 200_000,
    artists: [{ name: "Artist" }],
    album: {
      id: "a1",
      uri: "spotify:album:a1",
      name: "Album a1",
      release_date: "2001",
      artists: [{ name: "Artist" }],
      images: [],
      total_tracks: 10,
    },
  },
};

const LIBRARY_ALBUM = create_saved_album("library_album", "2026-01-01T00:00:00Z");

/** GET /me/player has track `spotify_track_id` of album a1, playing or paused, `progress_ms` into the track. */
function create_player_state_of_track(spotify_track_id: string, is_playing: boolean, progress_ms: number): SpotifyPlayerState {
  return {
    is_playing,
    progress_ms,
    item: {
      ...PLAYER_STATE_WITH_TRACK_T1.item!,
      id: spotify_track_id,
      uri: `spotify:track:${spotify_track_id}`,
      name: `Track ${spotify_track_id}`,
    },
  };
}

/** GET /me/player plays track t1 of the album `spotify_album_id`. */
function create_player_state_of_album(spotify_album_id: string): SpotifyPlayerState {
  return {
    ...PLAYER_STATE_WITH_TRACK_T1,
    item: {
      ...PLAYER_STATE_WITH_TRACK_T1.item!,
      album: {
        ...PLAYER_STATE_WITH_TRACK_T1.item!.album!,
        id: spotify_album_id,
        uri: `spotify:album:${spotify_album_id}`,
      },
    },
  };
}

/** GET /me/player plays track t1 of the album `outside_album`, which has a 640 px cover. */
function create_player_state_of_guest_album_with_cover(): SpotifyPlayerState {
  const player_state = create_player_state_of_album("outside_album");
  player_state.item!.album!.images = [{ url: "https://i.scdn.co/image/ab67616d0000b273guest", width: 640, height: 640 }];
  return player_state;
}

/** A GET /me/albums item of the album `spotify_album_id`, saved at `added_at`, with track t1 of 10 tracks. */
function create_spotify_saved_album_item(spotify_album_id: string, added_at: string): SpotifySavedAlbumItem {
  return {
    added_at,
    album: {
      ...PLAYER_STATE_WITH_TRACK_T1.item!.album!,
      id: spotify_album_id,
      uri: `spotify:album:${spotify_album_id}`,
      name: `Album ${spotify_album_id}`,
      tracks: {
        items: [{ id: "t1", uri: "spotify:track:t1", name: "Track t1", duration_ms: 200_000 }],
        next: "https://api.spotify.com/v1/albums/outside_album/tracks?offset=1&limit=1",
        total: 10,
      },
    },
  };
}

/** The GET /me/albums item of `outside_album`, saved one minute before `NOW_MS`, with the cover of the guest. */
function create_spotify_saved_album_item_of_outside_album_with_cover(): SpotifySavedAlbumItem {
  const spotify_saved_album_item = create_spotify_saved_album_item("outside_album", "2026-12-07T11:59:00Z");
  spotify_saved_album_item.album.images = [{ url: "https://i.scdn.co/image/ab67616d0000b273guest", width: 640, height: 640 }];
  return spotify_saved_album_item;
}

/** GET /me/player has track t3 of album a1, paused 61 s into the track. */
const PAUSED_PLAYER_STATE_WITH_TRACK_T3_AT_61_SECONDS: SpotifyPlayerState = {
  is_playing: false,
  progress_ms: 61_000,
  item: { ...PLAYER_STATE_WITH_TRACK_T1.item!, id: "t3", uri: "spotify:track:t3", name: "Track t3" },
};

/**
 * A Web API client whose GET /me/player answers `player_state`. GET /me/library/contains answers `album_contains_answers`
 * for an album URI, and `contains_answers` for other URIs. For an album URI, null `album_contains_answers` never answers.
 * The first page of GET /me/albums holds `first_saved_albums_page_answer`, or fails with it when it is an error.
 * It records the contains paths, the GET /me/albums paths and every `send_request`.
 */
function create_spotify_web_api_client_with_player(
  contains_answers: boolean[],
  player_state: SpotifyPlayerState = PLAYER_STATE_WITH_TRACK_T1,
  album_contains_answers: boolean[] | null = [false],
  first_saved_albums_page_answer: SpotifySavedAlbumItem[] | Error = [],
) {
  const contains_request_paths: string[] = [];
  const saved_albums_request_paths: string[] = [];
  const sent_requests: { path: string; method: string | undefined; body: BodyInit | null | undefined }[] = [];
  const spotify_web_api_client: ShelfSpotifyWebApiClient = {
    get_json: async <ResponseBody>(path: string) => {
      if (path.startsWith("/me/albums")) {
        saved_albums_request_paths.push(path);
        if (first_saved_albums_page_answer instanceof Error) {
          throw first_saved_albums_page_answer;
        }
        return { items: first_saved_albums_page_answer, next: null, total: first_saved_albums_page_answer.length } as ResponseBody;
      }
      if (path.startsWith("/me/library/contains")) {
        contains_request_paths.push(path);
        if (!path.includes("spotify%3Aalbum%3A")) {
          return contains_answers as ResponseBody;
        }
        return album_contains_answers === null
          ? new Promise<ResponseBody>(() => {})
          : (album_contains_answers as ResponseBody);
      }
      return { id: "user_1", display_name: "User One" } as ResponseBody;
    },
    get_json_or_null: async <ResponseBody>() => player_state as ResponseBody,
    get_rate_limited_until_ms: () => null,
    send_request: async (path, request_init) => {
      sent_requests.push({ path, method: request_init.method, body: request_init.body });
      return new Response(null, { status: 200 });
    },
  };
  return { spotify_web_api_client, contains_request_paths, saved_albums_request_paths, sent_requests };
}
