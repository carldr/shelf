# Now-Playing Strip and Guest CD Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Both shelves follow what Spotify plays, show a guest CD for an album outside the library, and show a now-playing strip with progress and a heart over the followed album's cover.

**Architecture:** The follow rule moves from the Edge entry to a shared module that both shelf windows use. `ShelfAppStateOwner` extends its now-playing broadcast with track details, progress, the Liked Songs state and a guest album record, and answers four new requests. Each shelf window inserts the guest record into its album list, and draws the strip as an HTML layer over the settled open cover, so the strip costs the Pixi renderer no frames.

**Tech Stack:** Tauri 2, TypeScript, PixiJS 8, Vitest, Web Animations API, Spotify Web API (February 2026 library endpoints).

**Spec:** `docs/superpowers/specs/2026-12-08-now-playing-strip-and-guest-album-design.md`. Its "Decisions after review" section overrides the sections above it.

## Global Constraints

- Names follow CLAUDE.md: snake_case files, functions and variables in TypeScript; each name says the whole thing it is.
- Comments and docs follow ASD-STE100 (see ~/.claude/CLAUDE.md "Writing code comments and documentation").
- Tests do not use vi.mock. Code that touches Tauri, timers or the network takes those as parameters.
- Never run cargo in src-tauri/target while the user's dev app may run. Use CARGO_TARGET_DIR=/private/tmp/claude-501/s/851129258927/scratchpad/shelf_cargo_target.
- The user runs the app. Each user-visible task ends with run steps for the user.
- Commit each task when its tests pass. Stage files by name. Never push. No Co-Authored-By lines.
- Visual work loads the frontend-design:frontend-design skill first.
- Spotify: use PUT/DELETE /me/library and GET /me/library/contains with Spotify URIs (Feb 2026 migration); add the user-library-modify scope; pause is PUT /me/player/pause, resume is PUT /me/player/play with no body.
- The shelf renderer draws only when something moves (Task 3 of the previous plan); nothing in this feature may keep it drawing. Edge touches create no DOM pointer events; new controls act on click (see CLAUDE.md Invariants).
- Do not add npm or cargo packages.

Values the spec pins, used across tasks:

- Return to the current album 30 s after the last browse interaction: `SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS = 30_000`.
- Now-playing poll every 5 s (`NOW_PLAYING_POLL_INTERVAL_MS`, unchanged). A like, pause, resume or play polls once 1 s later.
- Guest index: `Math.floor(album_count / 2)` of the sorted library.
- The strip covers the bottom third of the cover.
- Reconnect message: `Reconnect Spotify in Settings to like tracks.`
- `/me/library` endpoints take a `uris` query parameter: a comma-separated list of Spotify URIs, at most 40. `GET /me/library/contains` answers with an array of booleans in the same order.

## Review Focus

1. **Spotify reports no track, or a podcast episode, while a strip and a guest show.** The strip hides, the guest leaves the list, and the shelf does not move. Test: Task 6 `guest_leaves_when_the_track_ends`; Task 4 `strip_state_is_null_without_a_track`.
2. **The user taps the heart twice fast, or a poll arrives while a like is on its way.** The heart shows the last tap until Spotify answers, and shows the state from before the tap only if Spotify refuses. Test: Task 5 `broadcast_during_a_pending_change_does_not_move_the_heart`, `second_tap_before_the_answer_wins`.
3. **A guest joins or leaves while the user browses an album to the right of the middle index.** The view stays on the same album. Test: Task 6 `album_after_the_guest_index_keeps_its_place_on_screen`.
4. **The user pauses, quits Spotify, and taps the album again.** Shelf starts Spotify and plays the same track from the same position. Test: Task 3 `resume_without_a_device_plays_the_same_track_from_the_same_position`.
5. **A library sync runs while a guest shows.** The sync does not delete the guest's cached cover. Test: Task 7 `sync_keeps_the_guest_cover`.

---

## File structure

| File | Change | Responsibility |
|---|---|---|
| `src/shelf/shelf_now_playing_follow.ts` (+ test) | Rename of `shelf_edge_now_playing_follow.ts` | `ShelfNowPlayingAlbumFollower` (pure rule) and `ShelfNowPlayingFollowController` (rule plus the 30 s return timer). |
| `src/shelf_edge_main.ts`, `src/shelf_popup_main.ts` | Modify | Both use `ShelfNowPlayingFollowController`. |
| `src/views/shelf_view.ts` | Modify | Reports browse interactions; `show_albums_keeping_centre_album`; `show_now_playing_strip`. |
| `src/views/shelf_edge_settings_panel.ts` | Modify | Reports panel interactions as browse interactions. |
| `src/shelf/shelf_renderer.ts` | Modify | Reports a spine click; replaces the album list and keeps the centre album; guest mark; cover fade over the previous guest. |
| `src/shelf/shelf_album_list_change.ts` (+ test) | Create | Pure: maps album indexes from one album list to the next by album id. |
| `src/spotify/spotify_now_playing_poller.ts` (+ test) | Modify | Reads track name, artists, duration, progress and the player's album. |
| `src/spotify/spotify_library_items.ts` (+ test) | Create | `PUT`, `DELETE` and `GET contains` on `/me/library`. |
| `src/spotify/spotify_album_playback.ts` (+ test) | Modify | Pause, resume, and play from a position. |
| `src/spotify/spotify_pkce_auth.ts` (+ test) | Modify | Adds the `user-library-modify` scope. |
| `src/app_state/shelf_app_state_protocol.ts` | Modify | Extended `ShelfNowPlayingState`; four new requests. |
| `src/app_state/shelf_app_state_owner.ts` (+ test) | Modify | Liked Songs state, the four requests, the guest album and its cover. |
| `src/app_state/shelf_window_app_state.ts` (+ test) | Modify | Holds liked state and guest; inserts the guest; builds the strip state. |
| `src/app_state/shelf_window_app_state_connection.ts` | Modify | Click path chooses play, pause or resume; like requests; guest cover loaders. |
| `src/app_state/shelf_album_click_request.ts` (+ test) | Create | Pure: the request a click on the open album sends. |
| `src/views/shelf_now_playing_strip.ts` (+ test) | Create | The strip layer and its pure helpers. |
| `src/views/shelf_now_playing_track_like_toggle.ts` (+ test) | Create | Pure: the heart's shown state while a change is on its way. |
| `src/shelf/overflowing_text_scroll_animation.ts` | Create | The sideways loop of a long name, moved out of `shelf_album_spin_layer.ts` so the strip uses it too. |
| `src/library/guest_album.ts` (+ test) | Create | `GuestAlbum`, its conversion from the player's album, and its insertion into the sorted list. |
| `src/library/album_cover_cache.ts`, `src/library/saved_albums_sync.ts` | Modify | Cache one cover; keep named covers during a sync. |
| `src/shelf_app_state_main.ts` | Modify | Passes the new dependencies. |
| `src/styles.css` | Modify | Strip and heart styles. |
| `README.md`, `CLAUDE.md` | Modify | User-facing behaviour, the renamed module, the project layout. |

`src-tauri/src/album_cover_thumbnail_and_colour.rs` needs no change: the guest cover goes through `write_album_cover_thumbnail_and_sample_colour` as library covers do.

---

### Task 1: Shared follow rule, used by both shelves

**Files:**
- Rename: `src/shelf/shelf_edge_now_playing_follow.ts` → `src/shelf/shelf_now_playing_follow.ts`, and its test file (`git mv`)
- Modify: `src/shelf_edge_main.ts`, `src/shelf_popup_main.ts`, `src/views/shelf_view.ts`, `src/views/shelf_edge_settings_panel.ts`, `src/shelf/shelf_renderer.ts`, `src/app_state/shelf_window_app_state.ts` (+ test), `src/app_state/shelf_window_app_state_connection.ts`, `README.md`, `CLAUDE.md`

**Interfaces:**
- Produces in `src/shelf/shelf_now_playing_follow.ts`:
  - `SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS = 30_000` (replaces `SHELF_EDGE_RETURN_TO_NOW_PLAYING_AFTER_MS`).
  - `class ShelfNowPlayingAlbumFollower` with today's three methods, plus `start_following(spotify_album_id: string | null): void` (ends browsing; the album becomes the last playing album) and `is_following(): boolean`.
  - `interface ShelfNowPlayingFollowControllerDependencies { now_ms: () => number; set_timeout: (callback: () => void, delay_ms: number) => ReturnType<typeof setTimeout>; clear_timeout: (timeout_handle: ReturnType<typeof setTimeout>) => void; bring_album_to_middle_and_open: (spotify_album_id: string) => void; close_edge_settings_panel: () => void }`
  - `class ShelfNowPlayingFollowController { constructor(dependencies); apply_now_playing_track(now_playing_track: SpotifyNowPlayingTrack | null): void; note_browse_interaction(): void; start_following(spotify_album_id: string | null): void; is_following(): boolean }`
- Produces on `ShelfViewOptions`: `on_browse_interaction: () => void`.
- Produces on `ShelfRendererOptions`: `on_spine_click: () => void` (a click that opens an album other than the open centre album).
- Produces on `ShelfEdgeSettingsPanelOptions`: `on_settings_panel_interaction: () => void`.
- Produces on `ShelfWindowShelfViewOptionsParameters`: `on_browse_interaction: () => void; on_album_play_requested: (saved_album: SavedAlbum) => void`.
- Produces on `ShelfWindowViewHooks`: `after_album_list_reset?: () => void`, called after `show_albums` from a library broadcast.

What starts browsing, from the spec's "Decisions after review": a scroll, a drag, a swipe, a tap on a spine. Resolved here: a click in the Edge settings panel or on its icon, Put CD away, and a sort change also start browsing. A tap on the open album, on a track row, on the heart, or on the strip does not. After a tap that plays an album, the shelf follows that album.

- [ ] **Step 1: Rename the module and its test with `git mv`, rename the class to `ShelfNowPlayingAlbumFollower` and the constant to `SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS`, and add the failing tests**

```ts
// shelf_now_playing_follow.test.ts, describe("ShelfNowPlayingAlbumFollower start_following")
it("start_following_ends_browsing_and_does_not_follow_a_resume_of_that_album", () => {
  const follower = new ShelfNowPlayingAlbumFollower();
  follower.note_interaction(1_000);
  follower.start_following("album_1");
  expect(follower.is_following()).toBe(true);
  expect(follower.album_to_follow(track("album_1"))).toBeNull();
  expect(follower.album_to_follow(track("album_2"))).toBe("album_2");
});

// describe("ShelfNowPlayingFollowController"): fake timers are an array of { callback, delay_ms, cleared }.
it("browse_interaction_returns_to_the_current_album_after_30_seconds", () => {
  // apply album_1 playing, note_browse_interaction at now 1_000, apply album_2 playing,
  // set now to 31_000 and run the last timer.
  expect(brought_album_ids).toEqual(["album_1", "album_2"]);
  expect(close_edge_settings_panel_count).toBe(1);
  expect(timers.at(-1)!.delay_ms).toBe(SHELF_RETURN_TO_NOW_PLAYING_AFTER_MS);
});
it("each_browse_interaction_clears_the_previous_return_timer", () => {
  // two note_browse_interaction calls
  expect(timers[0].cleared).toBe(true);
  expect(timers[1].cleared).toBe(false);
});
it("start_following_clears_a_pending_return", () => {
  // note_browse_interaction, then start_following("album_1")
  expect(timers[0].cleared).toBe(true);
  expect(controller.is_following()).toBe(true);
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `pnpm vitest run src/shelf/shelf_now_playing_follow.test.ts`
Expected: FAIL: `start_following` and `ShelfNowPlayingFollowController` are not defined.

- [ ] **Step 3: Implement `start_following`, `is_following` and `ShelfNowPlayingFollowController`**

The controller holds one follower and one timer handle. `apply_now_playing_track` calls `bring_album_to_middle_and_open` for the album that `album_to_follow` returns. `note_browse_interaction` calls `note_interaction(now_ms())` and restarts the timer. The timer callback calls `album_to_return_to(now_ms())`; for an album id it calls `close_edge_settings_panel` and then `bring_album_to_middle_and_open`.

- [ ] **Step 4: Run the tests to see them pass**

Run: `pnpm vitest run src/shelf/shelf_now_playing_follow.test.ts`
Expected: PASS.

- [ ] **Step 5: Report browse interactions from the view**

- `ShelfRenderer.click_at_view_x` calls `options.on_spine_click()` before `open_album_at_index`.
- `create_shelf_view` calls `options.on_browse_interaction()` for: a `wheel` event in the canvas host (capture listener, passive), `on_spine_click`, `drag_shelf_by`, `swipe_vertically_at`, Put CD away, a sort change, and `on_settings_panel_interaction`.
- `create_shelf_edge_settings_panel` calls `on_settings_panel_interaction` on the icon click and on each click in the panel or its dismiss layer.
- In `shelf_edge_main.ts`, delete the `pointerdown`/`wheel` capture listeners and the `note_shelf_edge_interaction` call in `handle_xeneon_edge_touch`. The `scroll_track_list_by` action calls `note_browse_interaction`.

- [ ] **Step 6: Use the controller in both entries**

- `shelf_edge_main.ts`: replace the follower, the timer and `return_shelf_edge_to_now_playing_album` with one `ShelfNowPlayingFollowController`. Its `bring_album_to_middle_and_open` and `close_edge_settings_panel` call the shelf view.
- `shelf_popup_main.ts`: while `shelf_popup_visible`, `apply_now_playing_track` goes to the controller; while hidden, it keeps today's `show_now_playing_album_at_once`. `show_shelf_popup_contents` calls `start_following(polled_now_playing_track?.spotify_album_id ?? null)` after the jump. `shelf_popup_hidden` calls `start_following(current album id)`, which also clears a pending return.
- `create_shelf_window_shelf_view_options` calls `on_album_play_requested(saved_album)` with each `play_album` and `play_album_track` request. Both entries pass `(saved_album) => controller.start_following(saved_album.spotify_album_id)`.
- `ShelfWindowAppState.apply_shelf_library_state` calls `view_hooks.after_album_list_reset?.()` after `show_albums`. Both entries give it: while the controller follows and a current track exists, call `shelf_view.bring_album_to_middle_and_open(current album id)`. A sync then no longer leaves a following shelf at the middle with no album open.

- [ ] **Step 7: Add the window test**

```ts
// shelf_window_app_state.test.ts
it("library_change_calls_after_album_list_reset_after_show_albums", () => {
  // hooks record "after_album_list_reset"
  expect(calls).toEqual(["show_sort_order recently_added", "show_albums", "after_album_list_reset"]);
});
```

- [ ] **Step 8: Update the docs**

README "Use" and "On a XENEON EDGE": the follow rule now holds for both shelves; list what starts browsing. CLAUDE.md "Frontend flow" and README "Project layout": the module is `src/shelf/shelf_now_playing_follow.ts`, used by both entries.

- [ ] **Step 9: Run all checks**

Run: `pnpm test && pnpm typecheck`
Expected: PASS, no type errors.

- [ ] **Step 10: Commit**

```bash
git add src/shelf/shelf_now_playing_follow.ts src/shelf/shelf_now_playing_follow.test.ts src/shelf_edge_main.ts src/shelf_popup_main.ts src/views/shelf_view.ts src/views/shelf_edge_settings_panel.ts src/shelf/shelf_renderer.ts src/app_state/shelf_window_app_state.ts src/app_state/shelf_window_app_state.test.ts src/app_state/shelf_window_app_state_connection.ts README.md CLAUDE.md
git commit -m "Follow the playing album on both shelves with one shared follow rule"
```

(`git mv` has already staged the deletion of the old file names.)

- [ ] **Step 11: User run steps**

1. Run `pnpm tauri dev`. Open the popup while Spotify plays: the current album is open in the middle.
2. Leave the popup open and skip to a track of another album in Spotify: within 5 s the popup scrolls to that album and opens it.
3. Scroll the popup shelf, wait 30 s: it scrolls back to the current album.
4. Click the open album: it plays, and the shelf stays on it. Do the same on the Edge with a tap.

---

### Task 2: Track details, Liked Songs state, four requests and the scope

**Files:**
- Create: `src/spotify/spotify_library_items.ts`, `src/spotify/spotify_library_items.test.ts`
- Modify: `src/spotify/spotify_now_playing_poller.ts` (+ test), `src/spotify/spotify_album_playback.ts` (+ test), `src/spotify/spotify_pkce_auth.ts` (+ test), `src/app_state/shelf_app_state_protocol.ts`, `src/app_state/shelf_app_state_owner.ts` (+ test), `src/app_state/shelf_window_app_state.ts` (+ test), `src/shelf_app_state_main.ts`, `src/shelf/shelf_now_playing_follow.test.ts`, `README.md`

**Interfaces:**
- Produces in `spotify_now_playing_poller.ts`:
  - `SpotifyPlayerState { is_playing: boolean; progress_ms: number | null; item: { type: string; id?: string; uri?: string; name?: string; duration_ms?: number; artists?: { name: string }[]; album?: SpotifyPlayerAlbum } | null }`
  - `SpotifyPlayerAlbum { id: string; uri: string; name: string; release_date: string; artists: { name: string }[]; images: { url: string; width: number | null; height: number | null }[]; total_tracks: number }`
  - `SpotifyNowPlayingTrack` gains `spotify_track_uri: string; track_name: string; track_artist_names: string` (joined with `", "`) `; track_duration_ms: number; track_progress_ms: number; track_progress_read_at_ms: number; spotify_player_album: SpotifyPlayerAlbum`.
  - `read_now_playing_spotify_track(spotify_player_state: SpotifyPlayerState | null, read_at_ms: number): SpotifyNowPlayingTrack | null`
  - `NOW_PLAYING_PROGRESS_DRIFT_TOLERANCE_MS = 2_000`
  - `compute_now_playing_track_progress_ms(now_playing_track: Pick<SpotifyNowPlayingTrack, "is_playing" | "track_progress_ms" | "track_progress_read_at_ms" | "track_duration_ms">, now_ms: number): number`: the paused progress, or the read progress plus the time since the read, at most the duration.
  - `new SpotifyNowPlayingPoller(spotify_web_api_client, on_now_playing_track_change, now_ms: () => number)`. It reports a change when the album, the track or the play state changes, or when the read progress differs from the progress computed from the last report by more than `NOW_PLAYING_PROGRESS_DRIFT_TOLERANCE_MS` (a seek in another app).
- Produces in `spotify_library_items.ts`:
  - `check_spotify_library_contains_uris(spotify_web_api_client: Pick<SpotifyWebApiClient, "get_json">, spotify_uris: readonly string[]): Promise<boolean[]>`
  - `save_spotify_library_uris(spotify_web_api_client: Pick<SpotifyWebApiClient, "send_request">, spotify_uris: readonly string[]): Promise<void>` (PUT)
  - `remove_spotify_library_uris(spotify_web_api_client: Pick<SpotifyWebApiClient, "send_request">, spotify_uris: readonly string[]): Promise<void>` (DELETE)
  - `SPOTIFY_RECONNECT_TO_LIKE_TRACKS_MESSAGE = "Reconnect Spotify in Settings to like tracks."`
  - `describe_spotify_library_change_error(library_change_error: unknown): string`: the reconnect message for a `SpotifyWebApiError` with `http_status` 403 (a sign-in without `user-library-modify`), otherwise `Spotify could not change Liked Songs: <message>`.
- Produces in `spotify_album_playback.ts`:
  - `pause_spotify_playback(spotify_web_api_client: Pick<SpotifyWebApiClient, "send_request">): Promise<void>`: `PUT /me/player/pause`.
  - `resume_spotify_playback(spotify_web_api_client: Pick<SpotifyWebApiClient, "send_request">): Promise<void>`: `PUT /me/player/play`, no body.
  - `play_spotify_album(spotify_album_uri, dependencies, start_spotify_track_uri = null, start_position_ms = 0)`: the body gets `position_ms` when `start_position_ms > 0`.
  - `describe_spotify_playback_error(playback_error: unknown, failed_action_text = "play the album"): string`.
- Produces in the protocol:
  - `ShelfNowPlayingState { now_playing_track: SpotifyNowPlayingTrack | null; now_playing_track_in_liked_songs: boolean | null }`. Null means unknown or no track.
  - Request bodies: `{ request_kind: "like_track"; spotify_track_uri: string }`, `{ request_kind: "unlike_track"; spotify_track_uri: string }`, `{ request_kind: "pause_playback" }`, `{ request_kind: "resume_playback" }`.
- Produces on `ShelfAppStateOwnerDependencies`: `play_spotify_album` gains `start_position_ms: number` as its 4th parameter.
- Produces on `ShelfWindowAppState`: `now_playing_track_in_liked_songs: boolean | null`.

Owner behaviour:
- On a reported track change, set the liked state to null, broadcast, then check `spotify:track:<id>` with `check_spotify_library_contains_uris` and broadcast the answer if the track is still current.
- The 5 s interval poll also checks the liked state after `poll_now`, unless that poll reported a change: the change handler already checks it. This resolves "while the strip shows" as "while a shelf window is visible": the owner does not know whether a window shows its strip, and the poll runs only while a shelf window is visible.
- `like_track` / `unlike_track`: save or remove the URI. On success, set the liked state for the current track if the URI matches, broadcast, and poll 1 s later. On failure, throw `new Error(describe_spotify_library_change_error(error))`, so the reply carries the message to the window.
- `pause_playback` / `resume_playback`: Task 3 adds them. In this task the owner answers them with `null`, so the protocol is complete and type-checks.
- `handle_tray_icon_hovered` broadcasts the whole now-playing state.

- [ ] **Step 1: Write the failing tests**

```ts
// spotify_now_playing_poller.test.ts
it("reads_track_name_artists_duration_progress_and_album", () => {
  const now_playing_track = read_now_playing_spotify_track(player_state_with_track("t1", "a1", 42_000), 1_000_000);
  expect(now_playing_track).toMatchObject({
    spotify_track_uri: "spotify:track:t1", track_name: "Track t1", track_artist_names: "Artist A, Artist B",
    track_duration_ms: 238_000, track_progress_ms: 42_000, track_progress_read_at_ms: 1_000_000,
  });
  expect(now_playing_track!.spotify_player_album.total_tracks).toBe(12);
});
it("progress_of_a_playing_track_grows_and_stops_at_the_duration", () => {
  const playing = { is_playing: true, track_progress_ms: 10_000, track_progress_read_at_ms: 0, track_duration_ms: 20_000 };
  expect(compute_now_playing_track_progress_ms(playing, 4_000)).toBe(14_000);
  expect(compute_now_playing_track_progress_ms(playing, 60_000)).toBe(20_000);
  expect(compute_now_playing_track_progress_ms({ ...playing, is_playing: false }, 4_000)).toBe(10_000);
});
it("reports_a_seek_but_not_the_expected_progress", async () => {
  // polls at now 0 (progress 0), 5_000 (progress 5_000), 10_000 (progress 60_000)
  expect(reported_tracks.map((track) => track?.track_progress_ms)).toEqual([0, 60_000]);
});

// spotify_library_items.test.ts
it("contains_sends_the_uris_and_returns_the_answers", async () => {
  expect(await check_spotify_library_contains_uris(fake_client, ["spotify:track:t1"])).toEqual([true]);
  expect(requested_paths).toEqual(["/me/library/contains?uris=spotify%3Atrack%3At1"]);
});
it("save_puts_and_remove_deletes_the_uris", async () => {
  expect(sent_requests).toEqual([
    { path: "/me/library?uris=spotify%3Atrack%3At1", method: "PUT" },
    { path: "/me/library?uris=spotify%3Atrack%3At1", method: "DELETE" },
  ]);
});
it("missing_scope_asks_to_reconnect", () => {
  expect(describe_spotify_library_change_error(new SpotifyWebApiError(403, null, "Insufficient client scope")))
    .toBe("Reconnect Spotify in Settings to like tracks.");
});

// spotify_album_playback.test.ts
it("pause_and_resume_send_put_without_a_body", async () => {
  expect(sent_requests).toEqual([
    { path: "/me/player/pause", method: "PUT", body: undefined },
    { path: "/me/player/play", method: "PUT", body: undefined },
  ]);
});
it("play_from_a_position_sends_position_ms", async () => {
  expect(JSON.parse(play_body)).toEqual({ context_uri: "spotify:album:a1", offset: { uri: "spotify:track:t3" }, position_ms: 61_000 });
});

// spotify_pkce_auth.test.ts
it("authorize_url_asks_for_user_library_modify", () => {
  expect(new URL(build_spotify_authorize_url(request)).searchParams.get("scope")!.split(" ")).toContain("user-library-modify");
});

// shelf_app_state_owner.test.ts
it("track_change_broadcasts_unknown_then_the_liked_state", async () => {
  expect(now_playing_broadcasts.map((state) => state.now_playing_track_in_liked_songs)).toEqual([null, true]);
});
it("interval_poll_checks_the_liked_state_once", async () => {
  // one interval tick with an unchanged track
  expect(contains_request_count).toBe(1);
});
it("like_track_saves_the_uri_broadcasts_liked_and_polls_one_second_later", async () => {
  expect(sent_requests[0]).toMatchObject({ path: "/me/library?uris=spotify%3Atrack%3At1", method: "PUT" });
  expect(last_now_playing_broadcast.now_playing_track_in_liked_songs).toBe(true);
  expect(timeout_delays).toContain(1_000);
});
it("refused_like_replies_with_the_reconnect_message", async () => {
  expect(reply).toEqual({ request_id, reply_ok: false, reply_error_message: "Reconnect Spotify in Settings to like tracks." });
});
```

Update the fixtures in `shelf_now_playing_follow.test.ts`, `shelf_window_app_state.test.ts` and `spotify_now_playing_poller.test.ts` to the full `SpotifyNowPlayingTrack`, with one local helper per test file.

- [ ] **Step 2: Run the tests to see them fail**

Run: `pnpm vitest run src/spotify src/app_state`
Expected: FAIL: the new functions and fields do not exist.

- [ ] **Step 3: Implement** the poller changes, `spotify_library_items.ts`, pause, resume and `start_position_ms` in `spotify_album_playback.ts`, the scope, the protocol types, the owner behaviour above, and `ShelfWindowAppState.now_playing_track_in_liked_songs`. In `shelf_app_state_main.ts`, pass `start_position_ms` through to `play_spotify_album`.

- [ ] **Step 4: Run all checks**

Run: `pnpm test && pnpm typecheck`
Expected: PASS, no type errors.

- [ ] **Step 5: Update README** "Set up a Spotify app" / "Then connect Shelf": an existing sign-in must connect again once, so that Shelf can change Liked Songs.

- [ ] **Step 6: Commit**

```bash
git add src/spotify/spotify_library_items.ts src/spotify/spotify_library_items.test.ts src/spotify/spotify_now_playing_poller.ts src/spotify/spotify_now_playing_poller.test.ts src/spotify/spotify_album_playback.ts src/spotify/spotify_album_playback.test.ts src/spotify/spotify_pkce_auth.ts src/spotify/spotify_pkce_auth.test.ts src/app_state/shelf_app_state_protocol.ts src/app_state/shelf_app_state_owner.ts src/app_state/shelf_app_state_owner.test.ts src/app_state/shelf_window_app_state.ts src/app_state/shelf_window_app_state.test.ts src/shelf_app_state_main.ts src/shelf/shelf_now_playing_follow.test.ts README.md
git commit -m "Broadcast the track details and Liked Songs state, and add the like, unlike, pause and resume requests"
```

- [ ] **Step 7: User run steps**

1. Run `pnpm tauri dev`. Open Settings, click **Disconnect**, then **Connect**. Spotify's consent page lists the right to change your library.
2. Play an album. The shelves behave as after Task 1.

---

### Task 3: A tap on the playing album pauses it, the next tap resumes it

**Files:**
- Create: `src/app_state/shelf_album_click_request.ts`, `src/app_state/shelf_album_click_request.test.ts`
- Modify: `src/app_state/shelf_window_app_state_connection.ts`, `src/app_state/shelf_app_state_owner.ts` (+ test), `src/shelf_edge_main.ts`, `src/shelf_popup_main.ts`, `README.md`

**Interfaces:**
- Consumes: `pause_spotify_playback`, `resume_spotify_playback`, `play_spotify_album(..., start_position_ms)`, `compute_now_playing_track_progress_ms`, `describe_spotify_playback_error(error, failed_action_text)` (Task 2).
- Produces: `choose_album_click_request(saved_album: SavedAlbum, now_playing_track: SpotifyNowPlayingTrack | null): ShelfAppStateRequestBody`: `pause_playback` for the playing current album, `resume_playback` for the paused current album, else `play_album`.
- Produces on `ShelfWindowShelfViewOptionsParameters`: `get_now_playing_track: () => SpotifyNowPlayingTrack | null`. Both entries pass `() => shelf_window_app_state.now_playing_track`.

Owner behaviour:
- `pause_playback`: `pause_spotify_playback`, then poll 1 s later. On failure, send `describe_spotify_playback_error(error, "pause")` to the window.
- `resume_playback`: `resume_spotify_playback`, then poll 1 s later. When it throws a `SpotifyWebApiError` with `http_status` 404 (no active device), call `play_spotify_album(album uri, client, current track uri, compute_now_playing_track_progress_ms(current track, now_ms()))`. Other failures send `describe_spotify_playback_error(error, "resume")`.
- In demo mode both send the demo notice, as play does.

The connection's `on_album_click` sends the request from `choose_album_click_request`. It calls `on_album_play_requested` only for `play_album`. A pause or resume keeps the shelf following (Task 1 does not count a click on the open album as browsing).

- [ ] **Step 1: Write the failing tests**

```ts
// shelf_album_click_request.test.ts
it("click_on_the_playing_album_pauses", () => {
  expect(choose_album_click_request(album("a1"), track("a1", true))).toEqual({ request_kind: "pause_playback" });
});
it("click_on_the_paused_current_album_resumes", () => {
  expect(choose_album_click_request(album("a1"), track("a1", false))).toEqual({ request_kind: "resume_playback" });
});
it("click_on_another_album_plays_it", () => {
  expect(choose_album_click_request(album("a2"), track("a1", true))).toEqual({ request_kind: "play_album", spotify_album_id: "a2" });
  expect(choose_album_click_request(album("a2"), null)).toEqual({ request_kind: "play_album", spotify_album_id: "a2" });
});

// shelf_app_state_owner.test.ts
it("pause_sends_pause_and_polls_one_second_later", async () => {
  expect(sent_requests.map((request) => request.path)).toContain("/me/player/pause");
  expect(timeout_delays).toEqual([1_000]);
});
it("resume_without_a_device_plays_the_same_track_from_the_same_position", async () => {
  // current track t3 of album a1, paused at 61_000; PUT /me/player/play answers 404 NO_ACTIVE_DEVICE
  expect(play_calls).toEqual([{ spotify_album_uri: "spotify:album:a1", start_spotify_track_uri: "spotify:track:t3", start_position_ms: 61_000 }]);
});
it("pause_failure_goes_to_the_requesting_window", async () => {
  expect(window_messages).toEqual([{ window_label: "shelf_edge", event_name: SHELF_WINDOW_MESSAGE_EVENT, payload: { message_text: expect.stringContaining("pause") } }]);
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `pnpm vitest run src/app_state`
Expected: FAIL.

- [ ] **Step 3: Implement** `choose_album_click_request`, the owner requests, and the connection's click path.

- [ ] **Step 4: Run all checks**

Run: `pnpm test && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Update README** "Use": "Click the open album" plays it; on the album that plays, it pauses; on the paused current album, it resumes from the same place.

- [ ] **Step 6: Commit**

```bash
git add src/app_state/shelf_album_click_request.ts src/app_state/shelf_album_click_request.test.ts src/app_state/shelf_window_app_state_connection.ts src/app_state/shelf_app_state_owner.ts src/app_state/shelf_app_state_owner.test.ts src/shelf_edge_main.ts src/shelf_popup_main.ts README.md
git commit -m "Pause the playing album on a click, and resume it on the next click"
```

- [ ] **Step 7: User run steps**

1. Run `pnpm tauri dev`. Play an album from the popup. Click it again: Spotify pauses, and the green bar goes within about 1 s.
2. Click it again: Spotify plays on from the same place, not from track 1.
3. Pause, quit Spotify, tap the album on the Edge: Spotify starts and plays the same track from the same place.

---

### Task 4: The now-playing strip

**Files:**
- Create: `src/views/shelf_now_playing_strip.ts`, `src/views/shelf_now_playing_strip.test.ts`, `src/shelf/overflowing_text_scroll_animation.ts`
- Modify: `src/shelf/shelf_album_spin_layer.ts`, `src/views/shelf_view.ts`, `src/shelf/shelf_now_playing_follow.ts` (+ test), `src/app_state/shelf_window_app_state.ts` (+ test), `src/app_state/shelf_window_app_state_connection.ts`, `src/shelf_edge_main.ts`, `src/shelf_popup_main.ts`, `src/styles.css`, `README.md`

**Interfaces:**
- Consumes: `compute_now_playing_track_progress_ms`, `format_album_track_duration`, `ShelfWindowAppState.now_playing_track_in_liked_songs` (Task 2).
- Produces in `shelf_now_playing_strip.ts`:
  - `interface ShelfNowPlayingStripState { spotify_album_id: string; spotify_track_uri: string; track_name: string; track_artist_names: string; track_duration_ms: number; track_progress_ms: number; track_progress_read_at_ms: number; is_playing: boolean; track_in_liked_songs: boolean | null }`
  - `build_now_playing_strip_state(now_playing_track: SpotifyNowPlayingTrack | null, track_in_liked_songs: boolean | null): ShelfNowPlayingStripState | null`
  - `build_provisional_now_playing_strip_state(saved_album: SavedAlbum, now_ms: number): ShelfNowPlayingStripState | null`: the album's first stored track at 0:00, playing, liked state null; null when the album has no stored track.
  - `should_show_now_playing_strip(strip_state: ShelfNowPlayingStripState | null, settled_open_album_id: string | null, album_turned: boolean): boolean`
  - `class ShelfNowPlayingStrip { constructor(host_element: HTMLElement); set_settled_open_album(settled_open_album: SettledOpenAlbum | null): void; set_album_turned(album_turned: boolean): void; show_strip_state(strip_state: ShelfNowPlayingStripState | null): void; hide(): void }`
- Produces in `overflowing_text_scroll_animation.ts`: `start_overflowing_text_scroll_animation(text_element: HTMLElement, clip_element: HTMLElement): Animation | null`, with today's constants from `shelf_album_spin_layer.ts`. The spin layer uses it for the album name.
- Produces on `ShelfView`: `show_now_playing_strip(strip_state: ShelfNowPlayingStripState | null): void`.
- Produces on `ShelfNowPlayingFollowControllerDependencies`: `on_following_change: (following: boolean) => void`, called when `is_following()` changes.
- Produces on `ShelfWindowAppState`: `show_now_playing_strip_in_shelf_view(following: boolean): void` (null while browsing, else the state from the track and liked state; a provisional state wins until the next now-playing broadcast) and `show_provisional_now_playing_strip(saved_album: SavedAlbum): void`.

Strip rules:
- The strip shows only while `should_show_now_playing_strip` is true: a state exists, its album is the settled open album, and the album is not turning or turned. The view feeds it from `on_settled_open_album_change` and `on_spinning_album_change`, and hides it in `pause()`.
- The strip root has `pointer-events: none`. A mouse click on it then reaches the canvas and acts as a click on the open album. An Edge tap finds the canvas with `elementFromPoint`, so it does the same. The heart is the only element with `pointer-events: auto` (Task 5 wires it; in this task it shows the liked state only).
- Progress bar: one Web Animations API `transform: scaleX` animation from the current progress to 1 over the remaining time, linear. While paused, the bar stands still and the strip shows a pause mark. The elapsed text changes once a second from a timer that runs only while the strip shows and the track plays. Neither one calls `ShelfRenderer.request_frames()`.
- Track name: one line; it uses `start_overflowing_text_scroll_animation` when it is wider than the strip. Artists: one line, cut with an ellipsis.
- A tap that plays an album calls `show_provisional_now_playing_strip`, so the strip shows the first track at 0:00 at once. An album without stored tracks (a guest) shows the strip after the poll 1 s later.

- [ ] **Step 1: Load the `frontend-design:frontend-design` skill.** Set the strip's layout and type sizes for about 235 px of height on the Edge and about 210 px in the popup, readable across a desk. The design must not cover the spin button at the top left of the cover.

- [ ] **Step 2: Write the failing tests**

```ts
// shelf_now_playing_strip.test.ts
it("strip_state_is_null_without_a_track", () => {
  expect(build_now_playing_strip_state(null, null)).toBeNull();
});
it("strip_state_carries_the_track_and_liked_state", () => {
  expect(build_now_playing_strip_state(track("a1", "t1"), true)).toMatchObject({ spotify_album_id: "a1", spotify_track_uri: "spotify:track:t1", track_in_liked_songs: true });
});
it("provisional_state_is_the_first_track_at_zero", () => {
  expect(build_provisional_now_playing_strip_state(album_with_tracks("a1", ["First", "Second"]), 5_000))
    .toMatchObject({ track_name: "First", track_progress_ms: 0, track_progress_read_at_ms: 5_000, is_playing: true });
  expect(build_provisional_now_playing_strip_state(album_with_tracks("a1", []), 5_000)).toBeNull();
});
it("strip_shows_only_over_the_settled_open_current_album_while_not_turned", () => {
  const strip_state = build_now_playing_strip_state(track("a1", "t1"), null);
  expect(should_show_now_playing_strip(strip_state, "a1", false)).toBe(true);
  expect(should_show_now_playing_strip(strip_state, "a2", false)).toBe(false);
  expect(should_show_now_playing_strip(strip_state, null, false)).toBe(false);
  expect(should_show_now_playing_strip(strip_state, "a1", true)).toBe(false);
  expect(should_show_now_playing_strip(null, "a1", false)).toBe(false);
});

// shelf_now_playing_follow.test.ts
it("following_change_is_reported_on_browse_and_on_return", () => {
  expect(following_changes).toEqual([false, true]);
});

// shelf_window_app_state.test.ts
it("strip_is_null_while_browsing", () => {
  shelf_window_app_state.show_now_playing_strip_in_shelf_view(false);
  expect(calls).toEqual(["show_now_playing_strip null"]);
});
it("provisional_strip_holds_until_the_next_now_playing_broadcast", () => {
  // show_provisional_now_playing_strip(album a2 with first track "First"), then show_now_playing_strip_in_shelf_view(true),
  // then apply_shelf_now_playing_state for a2 track t9, then show_now_playing_strip_in_shelf_view(true)
  expect(strip_track_names).toEqual(["First", "Track t9"]);
});
```

- [ ] **Step 3: Run the tests to see them fail**

Run: `pnpm vitest run src/views src/shelf/shelf_now_playing_follow.test.ts src/app_state/shelf_window_app_state.test.ts`
Expected: FAIL.

- [ ] **Step 4: Implement** the pure helpers, `ShelfNowPlayingStrip`, the move of the name scroll into `overflowing_text_scroll_animation.ts`, `ShelfView.show_now_playing_strip`, `on_following_change`, and the `ShelfWindowAppState` methods. In both entries, call `show_now_playing_strip_in_shelf_view(controller.is_following())` from `on_following_change`, from `apply_now_playing_track`, and after a provisional strip. The connection's click path calls `show_provisional_now_playing_strip` for a `play_album` request.

- [ ] **Step 5: Run all checks**

Run: `pnpm test && pnpm typecheck`
Expected: PASS.

- [ ] **Step 6: Check by reading the diff that no strip code calls `request_frames()`, `resume()` or a Pixi method.** The user checks the GPU use in run step 6.

- [ ] **Step 7: Update README** "Use" and "On a XENEON EDGE": while the shelf follows, the bottom third of the playing album's cover shows the track, the artists, the progress and a heart.

- [ ] **Step 8: Commit**

```bash
git add src/views/shelf_now_playing_strip.ts src/views/shelf_now_playing_strip.test.ts src/shelf/overflowing_text_scroll_animation.ts src/shelf/shelf_album_spin_layer.ts src/views/shelf_view.ts src/shelf/shelf_now_playing_follow.ts src/shelf/shelf_now_playing_follow.test.ts src/app_state/shelf_window_app_state.ts src/app_state/shelf_window_app_state.test.ts src/app_state/shelf_window_app_state_connection.ts src/shelf_edge_main.ts src/shelf_popup_main.ts src/styles.css README.md
git commit -m "Show the now-playing strip over the followed album's cover"
```

- [ ] **Step 9: User run steps**

1. Run `pnpm tauri dev`. Play an album: the strip shows the track, the artists and a moving progress bar on both shelves.
2. Play a track with a long name: the name scrolls sideways and pauses at each end.
3. Pause in Spotify: within 5 s the bar stops and the pause mark shows.
4. Scroll the shelf: the strip hides. Wait 30 s: the shelf returns and the strip shows again.
5. Swipe down on the album: the strip hides while the album shows its back.
6. Activity Monitor: Shelf's GPU use falls to near 0 while the strip shows and nothing on the shelf moves.

---

### Task 5: The heart likes and unlikes the track

**Files:**
- Create: `src/views/shelf_now_playing_track_like_toggle.ts`, `src/views/shelf_now_playing_track_like_toggle.test.ts`
- Modify: `src/views/shelf_now_playing_strip.ts`, `src/views/shelf_view.ts`, `src/app_state/shelf_window_app_state_connection.ts`, `src/styles.css`, `README.md`

**Interfaces:**
- Consumes: the `like_track` and `unlike_track` requests, whose failed reply carries the message (Task 2).
- Produces: `class ShelfNowPlayingTrackLikeToggle { shown_track_in_liked_songs(spotify_track_uri: string, broadcast_track_in_liked_songs: boolean | null): boolean | null; start_change(spotify_track_uri: string, track_in_liked_songs_after_change: boolean): number; finish_change(change_number: number, change_succeeded: boolean): void }`. A pending change wins over the broadcast state for its track. A refused change returns the heart to its state from before the tap, unless a later tap started a newer change.
- Produces on `ShelfViewOptions`: `on_now_playing_track_like_change: (spotify_track_uri: string, track_in_liked_songs: boolean) => Promise<void>`. It rejects with the message to show.

Behaviour: a click on the heart (a `click` listener, so an Edge tap works) computes the new state from the shown state (null counts as not liked), calls `start_change`, redraws the heart, and calls `on_now_playing_track_like_change`. On rejection it calls `finish_change(change_number, false)`, redraws, and the view calls `show_message(error.message)`. The connection sends `like_track` or `unlike_track` with `request` (not the no-reply sender), so it gets the rejection. A heart tap does not start browsing.

- [ ] **Step 1: Write the failing tests**

```ts
it("pending_change_shows_at_once", () => {
  const like_toggle = new ShelfNowPlayingTrackLikeToggle();
  like_toggle.start_change("spotify:track:t1", true);
  expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(true);
});
it("broadcast_during_a_pending_change_does_not_move_the_heart", () => {
  const like_toggle = new ShelfNowPlayingTrackLikeToggle();
  like_toggle.start_change("spotify:track:t1", true);
  expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(true);
});
it("refused_change_shows_the_broadcast_state_again", () => {
  const like_toggle = new ShelfNowPlayingTrackLikeToggle();
  const change_number = like_toggle.start_change("spotify:track:t1", true);
  like_toggle.finish_change(change_number, false);
  expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", false)).toBe(false);
});
it("second_tap_before_the_answer_wins", () => {
  const like_toggle = new ShelfNowPlayingTrackLikeToggle();
  const first_change = like_toggle.start_change("spotify:track:t1", true);
  like_toggle.start_change("spotify:track:t1", false);
  like_toggle.finish_change(first_change, false);
  expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", true)).toBe(false);
});
it("pending_change_of_another_track_does_not_apply", () => {
  const like_toggle = new ShelfNowPlayingTrackLikeToggle();
  like_toggle.start_change("spotify:track:t1", true);
  expect(like_toggle.shown_track_in_liked_songs("spotify:track:t2", false)).toBe(false);
});
it("succeeded_change_gives_way_to_the_broadcast_state", () => {
  const like_toggle = new ShelfNowPlayingTrackLikeToggle();
  const change_number = like_toggle.start_change("spotify:track:t1", true);
  like_toggle.finish_change(change_number, true);
  expect(like_toggle.shown_track_in_liked_songs("spotify:track:t1", true)).toBe(true);
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `pnpm vitest run src/views/shelf_now_playing_track_like_toggle.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** the toggle, the heart's click handler in `ShelfNowPlayingStrip`, `on_now_playing_track_like_change` in `ShelfViewOptions` and the connection. Load `frontend-design:frontend-design` for the heart's filled, empty and pressed states.

- [ ] **Step 4: Run all checks**

Run: `pnpm test && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Update README** "Use": a click or tap on the heart adds the track to Liked Songs or removes it.

- [ ] **Step 6: Commit**

```bash
git add src/views/shelf_now_playing_track_like_toggle.ts src/views/shelf_now_playing_track_like_toggle.test.ts src/views/shelf_now_playing_strip.ts src/views/shelf_view.ts src/app_state/shelf_window_app_state_connection.ts src/styles.css README.md
git commit -m "Like or unlike the playing track with the heart on the now-playing strip"
```

- [ ] **Step 7: User run steps**

1. Run `pnpm tauri dev`. Tap the heart on the Edge: it fills at once, and the track is in Liked Songs in Spotify.
2. Tap it again: it empties, and the track leaves Liked Songs.
3. Like the track in the Spotify app: within 5 s the heart fills on both shelves.
4. With a sign-in from before Task 2, tap the heart: it goes back, and the shelf shows "Reconnect Spotify in Settings to like tracks."

---

### Task 6: The guest CD joins the album list

**Files:**
- Create: `src/library/guest_album.ts`, `src/library/guest_album.test.ts`, `src/shelf/shelf_album_list_change.ts`, `src/shelf/shelf_album_list_change.test.ts`
- Modify: `src/app_state/shelf_app_state_protocol.ts`, `src/app_state/shelf_app_state_owner.ts` (+ test), `src/app_state/shelf_window_app_state.ts` (+ test), `src/app_state/shelf_window_app_state_connection.ts`, `src/views/shelf_view.ts`, `src/shelf/shelf_renderer.ts`, `src/shelf_popup_main.ts`, `README.md`

**Interfaces:**
- Consumes: `SpotifyPlayerAlbum` and `SpotifyNowPlayingTrack.spotify_player_album` (Task 2).
- Produces in `guest_album.ts`:
  - `interface GuestAlbum extends SavedAlbum { is_guest_album: true; guest_cover_cached: boolean; saved_in_spotify_library_since_sync: boolean | null }`
  - `is_guest_album(saved_album: SavedAlbum): saved_album is GuestAlbum`
  - `convert_spotify_player_album_to_guest_album(spotify_player_album: SpotifyPlayerAlbum): GuestAlbum`: reuses `convert_spotify_saved_album_item` with `added_at: ""`; `album_tracks: null`; `album_track_count: total_tracks`; `cover_dominant_colour: null`; `guest_cover_cached: false`; `saved_in_spotify_library_since_sync: null`.
  - `insert_guest_album_into_sorted_albums(sorted_saved_albums: readonly SavedAlbum[], guest_album: GuestAlbum | null): readonly SavedAlbum[]`: inserts at `Math.floor(sorted_saved_albums.length / 2)`; returns the input array unchanged for null.
- Produces in `shelf_album_list_change.ts`: `find_album_index_in_next_album_list(previous_saved_albums: readonly SavedAlbum[], previous_album_index: number, next_album_indexes_by_spotify_album_id: ReadonlyMap<string, number>): number`: the album's new index, or `previous_album_index` clamped to the next list when the album left.
- Produces on the protocol: `ShelfNowPlayingState.now_playing_guest_album: GuestAlbum | null`.
- Produces on `ShelfView`: `show_albums_keeping_centre_album(sorted_saved_albums: readonly SavedAlbum[]): void`. Unlike `show_albums`, it does not put a turned album back: the turned album keeps its object and its place on screen, so the spin layer keeps it.
- Produces on `ShelfRenderer`: `replace_albums_keeping_centre_album(saved_albums: readonly SavedAlbum[]): void`. It keeps the centre album, its open amount, the hidden album and the now-playing mark by album id. It shifts `scroll_x` and `scroll_target_x` by `(next_index - previous_index) * spine_width`, so the shelf does not move on screen. It does not call `set_centre_album_open(false)`.

Owner behaviour:
- The guest is the album of the current track, playing or paused, when the library does not hold that album. It is null without a track, in demo mode, and for a library album.
- Recompute the guest on each reported track change, after each sync, after connect, disconnect and demo start. Broadcast the now-playing state when the guest's album id changes.
- `play_album`, `play_album_track` and `load_album_tracks` accept the guest's album id: the album lookup searches the library, then the guest.

Window behaviour (`ShelfWindowAppState`):
- The shown list is `insert_guest_album_into_sorted_albums(library sorted albums, guest)`. A library broadcast calls `show_albums(shown list)`. A now-playing broadcast whose guest differs from the last one (another object) calls `show_albums_keeping_centre_album(shown list)` before the green bars and before `apply_now_playing_track`, so a following shelf can scroll to the guest at once.
- `shelf_popup_main.ts`: the comments and the `close_centre_album` branch in `show_shelf_popup_contents` now cover only "no track".

- [ ] **Step 1: Write the failing tests**

```ts
// guest_album.test.ts
it("guest_goes_to_the_middle_index", () => {
  expect(ids(insert_guest_album_into_sorted_albums(albums("a", "b", "c", "d", "e"), guest("g")))).toEqual(["a", "b", "g", "c", "d", "e"]);
  expect(ids(insert_guest_album_into_sorted_albums(albums("a", "b", "c", "d"), guest("g")))).toEqual(["a", "b", "g", "c", "d"]);
  expect(ids(insert_guest_album_into_sorted_albums([], guest("g")))).toEqual(["g"]);
});
it("no_guest_returns_the_same_list", () => {
  const sorted_saved_albums = albums("a", "b");
  expect(insert_guest_album_into_sorted_albums(sorted_saved_albums, null)).toBe(sorted_saved_albums);
});
it("player_album_becomes_a_guest_with_its_track_count", () => {
  expect(convert_spotify_player_album_to_guest_album(player_album)).toMatchObject({
    spotify_album_id: "a1", album_name: "Album", artist_names: "Artist A, Artist B", release_year: 1997,
    album_tracks: null, album_track_count: 12, cover_dominant_colour: null, is_guest_album: true, guest_cover_cached: false,
  });
});

// shelf_album_list_change.test.ts
it("album_after_the_guest_index_keeps_its_place_on_screen", () => {
  // previous ["a","b","c","d"], centre index 3 ("d"); next ["a","b","g","c","d"]
  expect(find_album_index_in_next_album_list(previous, 3, next_indexes)).toBe(4);
});
it("album_before_the_guest_index_keeps_its_index", () => {
  expect(find_album_index_in_next_album_list(previous, 0, next_indexes)).toBe(0);
});
it("guest_that_left_keeps_the_index_within_the_list", () => {
  // previous ["a","g","b"], centre 1 ("g"); next ["a","b"]
  expect(find_album_index_in_next_album_list(previous, 1, new Map([["a", 0], ["b", 1]]))).toBe(1);
});

// shelf_app_state_owner.test.ts
it("track_of_an_album_outside_the_library_broadcasts_a_guest", async () => {
  expect(last_now_playing_broadcast.now_playing_guest_album?.spotify_album_id).toBe("outside_album");
});
it("track_of_a_library_album_broadcasts_no_guest", async () => {
  expect(last_now_playing_broadcast.now_playing_guest_album).toBeNull();
});
it("guest_leaves_when_the_track_ends", async () => {
  // poll returns the outside album, then null
  expect(last_now_playing_broadcast.now_playing_guest_album).toBeNull();
});
it("play_album_plays_the_guest", async () => {
  expect(played_album_uris).toEqual(["spotify:album:outside_album"]);
});

// shelf_window_app_state.test.ts
it("guest_joins_the_list_before_the_window_hook_runs", () => {
  expect(calls).toEqual(["show_albums_keeping_centre_album a,g,b", "set_now_playing_album g", "set_now_playing_track t1", "apply_now_playing_track g"]);
});
it("library_broadcast_shows_the_guest_in_its_place", () => {
  expect(calls).toContain("show_albums a,g,b");
});
it("now_playing_broadcast_with_the_same_guest_does_not_replace_the_list", () => {
  expect(calls.filter((call) => call.startsWith("show_albums"))).toEqual([]);
});
```

The fake shelf view records `show_albums` and `show_albums_keeping_centre_album` with the album ids joined by commas. Update the existing assertions that expect `"show_albums"`.

- [ ] **Step 2: Run the tests to see them fail**

Run: `pnpm vitest run src/library/guest_album.test.ts src/shelf/shelf_album_list_change.test.ts src/app_state`
Expected: FAIL.

- [ ] **Step 3: Implement** `guest_album.ts`, `shelf_album_list_change.ts`, `ShelfRenderer.replace_albums_keeping_centre_album`, `ShelfView.show_albums_keeping_centre_album`, the owner's guest, and the window's list. The renderer releases every display, so the guest draws with the default spine colour `0x808080` and no thumbnail. It calls `request_frames()` once.

- [ ] **Step 4: Run all checks**

Run: `pnpm test && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Update README** "Use": when Spotify plays an album that is not in your library, a CD for it stands in the middle of the shelf, and a following shelf scrolls to it. Replace "If that album is not on the shelf, or nothing plays, the shelf stays where you left it with no album open" with "If nothing plays, …".

- [ ] **Step 6: Commit**

```bash
git add src/library/guest_album.ts src/library/guest_album.test.ts src/shelf/shelf_album_list_change.ts src/shelf/shelf_album_list_change.test.ts src/app_state/shelf_app_state_protocol.ts src/app_state/shelf_app_state_owner.ts src/app_state/shelf_app_state_owner.test.ts src/app_state/shelf_window_app_state.ts src/app_state/shelf_window_app_state.test.ts src/app_state/shelf_window_app_state_connection.ts src/views/shelf_view.ts src/shelf/shelf_renderer.ts src/shelf_popup_main.ts README.md
git commit -m "Show a guest CD for a playing album that is not in the library"
```

- [ ] **Step 7: User run steps**

1. Run `pnpm tauri dev`. In Spotify, play an album that is not in your library. Within 5 s both shelves scroll to a CD in the middle of the shelf and open it. It has a neutral cover; Task 7 adds the cover.
2. Swipe down on it: its track list shows.
3. Scroll away and play another outside album in Spotify: the shelf stays where you scrolled.
4. Play an album from your library: the guest leaves, and the shelf scrolls to that album.

---

### Task 7: Guest cover, spine colour, the not-in-library mark, and a save since the last sync

**Files:**
- Modify: `src/library/album_cover_cache.ts`, `src/library/saved_albums_sync.ts`, `src/library/guest_album.ts` (+ test), `src/app_state/shelf_app_state_owner.ts` (+ test), `src/app_state/shelf_window_app_state_connection.ts`, `src/shelf/shelf_renderer.ts`, `src/shelf_app_state_main.ts`, `README.md`

**Interfaces:**
- Consumes: `GuestAlbum`, `replace_albums_keeping_centre_album` (Task 6); `check_spotify_library_contains_uris` (Task 2).
- Produces in `album_cover_cache.ts`:
  - `cache_one_album_cover(saved_album: SavedAlbum): Promise<SavedAlbum>`: creates `covers/` if needed, then runs today's `cache_album_cover`.
  - `cache_album_covers(saved_albums, on_progress, kept_cover_image_urls: readonly string[] = [])`: `delete_unused_cover_files` also keeps the files of `kept_cover_image_urls`.
- Produces in `saved_albums_sync.ts`: `sync_saved_albums_library(client, previous_library, on_progress, kept_cover_image_urls: readonly string[])`.
- Produces on `ShelfAppStateOwnerDependencies`: `sync_saved_albums_library` gains `kept_cover_image_urls`; new `cache_guest_album_cover: (guest_album: GuestAlbum) => Promise<GuestAlbum>`. `shelf_app_state_main.ts` gives `async (guest_album) => ({ ...(await cache_one_album_cover(guest_album)), is_guest_album: true, guest_cover_cached: true, saved_in_spotify_library_since_sync: guest_album.saved_in_spotify_library_since_sync })`.
- Produces in `guest_album.ts`: `shows_not_in_library_mark(saved_album: SavedAlbum): boolean`: true for a guest unless `saved_in_spotify_library_since_sync` is true.

Where the guest cover sits: in `covers/`, under the same file names as a library cover of the same image. So a guest that the user later saves reuses its cached files. The asset protocol scope `$APPDATA/covers/*` already allows them. A sync keeps the current guest's files, and the first sync after the guest leaves deletes them.

Owner behaviour:
- When a new guest appears: broadcast it at once (Task 6). Then, in parallel, cache its cover with `cache_guest_album_cover` and check `spotify:album:<id>` with `check_spotify_library_contains_uris`. After each answer, if that guest is still current, replace it with a new object holding the answer and broadcast.
- When the check answers true, start `sync_library()`. After the sync, the album is in the library and the guest leaves (Task 6 recomputes it).
- Pass `[guest.cover_image_url]` (when not null) as `kept_cover_image_urls` to each sync.

Window and renderer behaviour:
- The cover loaders in `create_shelf_window_shelf_view_options` return null for a guest with `guest_cover_cached: false`, so no window reads a file that is not there yet.
- The renderer draws the mark on a display whose album `shows_not_in_library_mark`: on the spine and on the open cover. Load `frontend-design:frontend-design` for its look.
- The cover fade: when `replace_albums_keeping_centre_album` changes the record at the open centre index (another album id, or `guest_cover_cached` from false to true), the renderer keeps, for that album, the previous full cover texture from `cover_texture_cache.get_loaded(previous id)` as the texture under the fade. It is null when the previous album had none; the face then shows `0x808080`. `position_display` draws that texture or colour on `cover_face` in place of the thumbnail until `full_cover_opacity` reaches 1, then forgets it. The fade ends through `full_cover_opacities_fading`, so the ticker stops after it.
- The spine colour changes at once when the colour arrives; only the cover fades. The spine of the open guest is hidden, so the change shows only on a closed guest spine.

- [ ] **Step 1: Write the failing tests**

```ts
// guest_album.test.ts
it("mark_shows_for_a_guest_unless_the_user_saved_it", () => {
  expect(shows_not_in_library_mark(guest("g", { saved_in_spotify_library_since_sync: null }))).toBe(true);
  expect(shows_not_in_library_mark(guest("g", { saved_in_spotify_library_since_sync: false }))).toBe(true);
  expect(shows_not_in_library_mark(guest("g", { saved_in_spotify_library_since_sync: true }))).toBe(false);
  expect(shows_not_in_library_mark(library_album("a"))).toBe(false);
});

// shelf_app_state_owner.test.ts
it("guest_broadcasts_again_with_its_cached_cover", async () => {
  expect(guest_broadcasts.map((guest) => guest?.guest_cover_cached)).toEqual([false, true]);
  expect(guest_broadcasts.at(-1)!.cover_dominant_colour).toBe("#336699");
});
it("guest_the_user_saved_since_the_sync_drops_the_mark_and_starts_a_sync", async () => {
  // GET /me/library/contains?uris=spotify%3Aalbum%3Aoutside_album answers [true]
  expect(guest_broadcasts.at(-1)!.saved_in_spotify_library_since_sync).toBe(true);
  expect(sync_call_count).toBe(1);
});
it("cover_of_a_guest_that_already_left_is_not_broadcast", async () => {
  // the track changes to a library album before cache_guest_album_cover resolves
  expect(last_now_playing_broadcast.now_playing_guest_album).toBeNull();
});
it("sync_keeps_the_guest_cover", async () => {
  expect(sync_kept_cover_image_urls).toEqual([["https://i.scdn.co/image/ab67616d0000b273guest"]]);
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `pnpm vitest run src/library/guest_album.test.ts src/app_state/shelf_app_state_owner.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** the cover cache changes, the owner behaviour, the loaders, the mark, and the cover fade. Load `frontend-design:frontend-design` before the mark.

- [ ] **Step 4: Run all checks**

Run: `pnpm test && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Update README** "Use" and "How it works" step 3: a guest CD carries a mark that says it is not in your library; Shelf caches its cover like a library cover and keeps it until the next sync after the album stops.

- [ ] **Step 6: Commit**

```bash
git add src/library/album_cover_cache.ts src/library/saved_albums_sync.ts src/library/guest_album.ts src/library/guest_album.test.ts src/app_state/shelf_app_state_owner.ts src/app_state/shelf_app_state_owner.test.ts src/app_state/shelf_window_app_state_connection.ts src/shelf/shelf_renderer.ts src/shelf_app_state_main.ts README.md
git commit -m "Give the guest CD its cover, spine colour and not-in-library mark"
```

- [ ] **Step 7: User run steps**

1. Run `pnpm tauri dev`. Play an album that is not in your library: the guest CD opens with a neutral cover, then its cover fades in, and the mark shows.
2. Play another outside album: the new cover fades in over the old one in the same place.
3. Save an album in Spotify, then play it before Shelf syncs: the guest shows without the mark, a sync starts, and the album then stands in its sorted place.
4. Click **Refresh** while a guest shows: its cover stays after the sync.
5. Activity Monitor: GPU use falls to near 0 after each cover fade.
