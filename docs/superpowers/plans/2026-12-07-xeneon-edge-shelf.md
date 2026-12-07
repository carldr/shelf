# Shelf on the XENEON EDGE Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Shelf shows a touch-driven shelf permanently on the XENEON EDGE, beside the tray popup, with one shared app state.

**Architecture:** A hidden webview `shelf_app_state` owns settings, the Spotify session, the library, sync, playback and the now-playing poller. The `shelf_popup` and `shelf_edge` windows hold only views and renderers, and talk to the owner through Tauri events. Rust adds two capability files: one finds the Edge and places a non-activating panel on it, and one seizes the Edge's touch controller and sends touches to `shelf_edge`.

**Tech Stack:** Tauri 2, TypeScript, PixiJS 8, Vitest, Rust, `objc2-io-kit` 0.3.2, `tauri-nspanel` 2.1.

**Spec:** `docs/superpowers/specs/2026-12-07-xeneon-edge-shelf-design.md`

## Global Constraints

- Names follow `CLAUDE.md`: snake_case files, functions and variables in TypeScript; each name says the whole thing it is (`shelf_popup`, not `popup`).
- Comments and docs follow ASD-STE100 (see `~/.claude/CLAUDE.md`).
- Tests do not use `vi.mock`. Code that touches Tauri, timers or the network takes those as parameters.
- Touch controller: USB vendor `0x27C0` (10176), product `0x0859` (2137). Seize every interface it has.
- Edge display: the monitor whose name is `XENEON EDGE`, 2560×720.
- `shelf_edge` window level 25; collection behaviour `canJoinAllSpaces | stationary | fullScreenAuxiliary` (`(1 << 0) | (1 << 4) | (1 << 8)`).
- Exactly one `SpotifyAccessTokenSession` exists, in `shelf_app_state`.
- Never run `cargo` in `src-tauri/target` while the user's dev app may run. Use `CARGO_TARGET_DIR=/private/tmp/claude-501/s/851129258927/scratchpad/shelf_cargo_target cargo test` (memory: no cargo while dev app runs).
- The user runs the app. Each task ends with run steps for the user, not an app launch by the implementer.
- Commit each task when its tests pass. Stage files by name. Never push.
- Visual work (Tasks 7 and 11) loads the `frontend-design:frontend-design` skill first.

## Review Focus

1. **The Edge is unplugged and plugged in again while Shelf runs.** `shelf_edge` hides, then shows again on the Edge, and the touch controller is seized again. Test: Task 6 `find_xeneon_edge_monitor` returns `None` for a monitor list without the Edge; Task 9 `XeneonEdgeTouchContactTracker::reset` drops a finger that was down when the controller went away.
2. **Sync runs while both shelves are open.** Both show the sync overlay and both get the new library once. Test: Task 2 `ShelfAppStateOwner` broadcasts `shelf_sync_state_changed` with progress, then `shelf_library_changed` once, then `shelf_sync_state_changed` with `sync_progress_text: null`.
3. **A shelf window opens after the owner has state.** The window asks for a snapshot and gets the current library, sync state and now-playing track. Test: Task 2 `answers_state_snapshot_request_with_current_state`.
4. **A finger rests on the Edge without moving.** No tap fires after a long press, and no drag starts. Test: Task 10 `long_press_without_movement_is_not_a_tap`.
5. **Two touches in a row land faster than the momentum stops.** The second touch stops the momentum and holds the shelf. Test: Task 10 `down_during_momentum_stops_momentum`.

---

## File structure

| File | Responsibility |
|---|---|
| `shelf_app_state.html`, `shelf_popup.html`, `shelf_edge.html` (root) | One HTML entry per window. `index.html` is removed. |
| `src/app_state/shelf_app_state_protocol.ts` | Event names and payload types between the owner and the shelf windows. |
| `src/app_state/shelf_app_state_request_client.ts` | View side: sends requests, matches replies by id. |
| `src/app_state/shelf_app_state_owner.ts` | `ShelfAppStateOwner`: today's `main.ts` logic without views. |
| `src/shelf_app_state_main.ts` | Entry of `shelf_app_state`: builds the owner with real Tauri functions. |
| `src/shelf_popup_main.ts` | Entry of `shelf_popup`: the views that `main.ts` builds today. |
| `src/shelf_edge_main.ts` | Entry of `shelf_edge`. |
| `src/views/shelf_view.ts` | Gains the `shelf_view_controls` option: `"popup_toolbar"` or `"edge_settings_panel"`. |
| `src/views/shelf_edge_settings_panel.ts` | The Edge settings icon and slide-in panel. |
| `src/shelf/shelf_frame_stillness.ts` | Pure test for "nothing moves in this frame". |
| `src/shelf/shelf_edge_touch_gesture_recogniser.ts` | Pure: touch Down/Move/Up in, gesture actions out. |
| `src/shelf/shelf_edge_now_playing_follow.ts` | Pure: whether the Edge shelf moves to a new now-playing album. |
| `src-tauri/src/tray_icon_and_window.rs` | Window label `shelf_popup`; new command to open the popup on Settings. |
| `src-tauri/src/xeneon_edge_display_and_window.rs` | Finds the Edge, creates and places the `shelf_edge` panel, reports attach, detach, sleep and wake. |
| `src-tauri/src/xeneon_edge_touchscreen.rs` | Seizes the touch controller, tracks one finger, sends touches to `shelf_edge`. |
| `scripts/shelf_dev_binary_responsibility_disclaiming_launcher.c` | Dev-only launcher that makes the dev binary its own responsible process. |

`src/main.ts` is deleted at the end of Task 2.

---

### Task 1: Owner protocol and request client

**Files:**
- Create: `src/app_state/shelf_app_state_protocol.ts`, `src/app_state/shelf_app_state_request_client.ts`
- Test: `src/app_state/shelf_app_state_request_client.test.ts`

**Interfaces:**
- Produces, in `shelf_app_state_protocol.ts`:
  - `type ShelfWindowLabel = "shelf_popup" | "shelf_edge"`
  - Broadcast events (owner → all windows, `emit`; windows use global `listen`):
    - `SHELF_LIBRARY_CHANGED_EVENT = "shelf_library_changed"`, payload `ShelfLibraryState { sorted_saved_albums: SavedAlbum[]; saved_album_sort_order: SavedAlbumSortOrder; demo_mode_enabled: boolean; album_view_available: boolean }`. `album_view_available` is false when no account is connected and demo mode is off.
    - `SHELF_SYNC_STATE_CHANGED_EVENT = "shelf_sync_state_changed"`, payload `ShelfSyncState { sync_status_text: string; sync_progress_text: string | null }`
    - `SHELF_NOW_PLAYING_CHANGED_EVENT = "shelf_now_playing_changed"`, payload `ShelfNowPlayingState { now_playing_track: SpotifyNowPlayingTrack | null }` (playing or paused; views mark only `is_playing` ones, as `main.ts` does now)
    - `SHELF_ACCOUNT_STATE_CHANGED_EVENT = "shelf_account_state_changed"`, payload `ShelfAccountState { spotify_client_id: string | null; connected_spotify_display_name: string | null; demo_mode_enabled: boolean; start_at_login: boolean; connection_status_message: string | null }`
  - Request event (window → owner, `emitTo("shelf_app_state", ...)`): `SHELF_APP_STATE_REQUEST_EVENT = "shelf_app_state_request"`, payload `ShelfAppStateRequest = { request_id: string; window_label: ShelfWindowLabel } & ShelfAppStateRequestBody`, where `ShelfAppStateRequestBody` is a union on `request_kind`:
    `"get_state_snapshot"`, `"play_album" { spotify_album_id }`, `"play_album_track" { spotify_album_id; album_track: AlbumTrack }`, `"load_album_tracks" { spotify_album_id; start_offset: number }`, `"sync_library"`, `"change_sort_order" { saved_album_sort_order }`, `"connect_spotify" { spotify_client_id }`, `"disconnect_spotify"`, `"try_demo"`, `"change_start_at_login" { start_at_login }`, `"shelf_window_visibility_changed" { shelf_window_visible: boolean }`, `"poll_now_playing"`.
  - Reply event (owner → one window, `emitTo(window_label, ...)`; windows listen with `getCurrentWebviewWindow().listen`): `SHELF_APP_STATE_REPLY_EVENT = "shelf_app_state_reply"`, payload `ShelfAppStateReply = { request_id: string } & ({ reply_ok: true; reply_value: unknown } | { reply_ok: false; reply_error_message: string })`. Each request gets exactly one reply. `load_album_tracks { spotify_album_id, start_offset }` replies with the tracks from `start_offset` on.
  - `ShelfAppStateSnapshot { library: ShelfLibraryState; sync: ShelfSyncState; now_playing: ShelfNowPlayingState; account: ShelfAccountState }`, the reply value of `get_state_snapshot`.
  - Per-window message: `SHELF_WINDOW_MESSAGE_EVENT = "shelf_window_message"`, payload `{ message_text: string }`, sent with `emitTo` to the window that asked, for playback errors and the demo-mode notice.
- Produces, in `shelf_app_state_request_client.ts`:
  - `class ShelfAppStateRequestClient`, constructor `(window_label: ShelfWindowLabel, send_request: (request: ShelfAppStateRequest) => Promise<void>, listen_to_replies: (on_reply: (reply: ShelfAppStateReply) => void) => Promise<() => void>, create_request_id: () => string)`
  - `request<T>(body: ShelfAppStateRequestBody): Promise<T>`: resolves with `reply_value`, rejects with `Error(reply_error_message)`.
  - `request_album_tracks(saved_album: SavedAlbum): AlbumTracksLoad`: the view-side `load_album_tracks` of today's `main.ts:121`, without demo mode. It takes the stored tracks from `saved_album` at once. When they are incomplete, it sends `load_album_tracks` with `start_offset` = the stored count, and `remaining_album_tracks` is that request's promise. Demo tracks stay in the view (`generate_demo_album_tracks` is pure). The per-album cache of remaining tracks stays in the owner.

- [ ] **Step 1: Write the failing tests** in `shelf_app_state_request_client.test.ts`, with a fake `send_request` that records requests and a fake `listen_to_replies` that keeps the callback:
  - `resolves_request_with_reply_value`: `request({ request_kind: "sync_library" })` sends one request with `window_label: "shelf_popup"` and the fake id; delivering `{ request_id, reply_ok: true, reply_value: 7 }` resolves to `7`.
  - `rejects_request_with_reply_error_message`: a `reply_ok: false` reply with `"Spotify said no"` rejects with that message.
  - `ignores_replies_for_other_request_ids`: a reply with another id leaves the promise pending (assert with a resolved-sentinel race).
  - `album_tracks_load_reads_remaining_tracks_from_stored_count`: a saved album with 2 stored tracks and `album_track_count: 12` returns those 2 as `stored_album_tracks`, sends `load_album_tracks` with `start_offset: 2`, and `remaining_album_tracks` resolves to the reply's tracks.
  - `album_tracks_load_has_no_remaining_read_when_all_tracks_are_stored`: with 3 stored tracks and count 3, `remaining_album_tracks === null` and no request is sent.

- [ ] **Step 2: Run** `pnpm vitest run src/app_state/shelf_app_state_request_client.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement both files.**

- [ ] **Step 4: Run** the same command. Expected: PASS. Run `pnpm typecheck`. Expected: no errors.

- [ ] **Step 5: Commit** `src/app_state/shelf_app_state_protocol.ts`, `src/app_state/shelf_app_state_request_client.ts`, `src/app_state/shelf_app_state_request_client.test.ts`: "Add the event protocol between the shelf_app_state owner and the shelf windows".

### Task 2: Split `main.ts` into the `shelf_app_state` owner and the `shelf_popup` view

Behaviour does not change. After this task the popup works exactly as today, with the state in a hidden window.

**Files:**
- Create: `src/app_state/shelf_app_state_owner.ts`, `src/app_state/shelf_app_state_owner.test.ts`, `src/shelf_app_state_main.ts`, `src/shelf_popup_main.ts`, `shelf_app_state.html`, `shelf_popup.html`
- Delete: `src/main.ts`, `index.html`
- Modify: `vite.config.ts` (multi-page `build.rollupOptions.input` with the three HTML files; `shelf_edge.html` arrives in Task 7), `src-tauri/tauri.conf.json` (window `shelf` → `shelf_popup` with `"url": "shelf_popup.html"`; new window `shelf_app_state`, `"url": "shelf_app_state.html"`, `visible: false`, 1×1), `src-tauri/capabilities/default.json` (split per window, below), `src-tauri/src/tray_icon_and_window.rs` (`SHELF_WINDOW_LABEL` → `SHELF_POPUP_WINDOW_LABEL = "shelf_popup"`; events `shelf_window_shown`/`shelf_window_hidden` → `shelf_popup_shown`/`shelf_popup_hidden`), `CLAUDE.md` and `README.md` (window names, event names, the owner).

**Interfaces:**
- Consumes: Task 1 protocol and `ShelfAppStateRequestClient`.
- Produces: `class ShelfAppStateOwner`, constructor `(owner_dependencies: ShelfAppStateOwnerDependencies)`, where the dependencies are the side-effect functions `main.ts` calls today: `load_app_settings`, `save_app_settings`, `start_access_token_session_from_keychain`, `authorize_and_start_access_token_session`, `create_spotify_web_api_client`, `load_saved_albums_library`, `sync_saved_albums_library`, `play_spotify_album` (already parameterised), `apply_start_at_login_setting`, `delete_spotify_refresh_token`, `broadcast(event_name, payload)`, `emit_to_window(window_label, event_name, payload)`, `now_ms()`, `set_interval`/`clear_interval` (for the poller). Methods: `start(): Promise<void>`, `handle_request(request: ShelfAppStateRequest): Promise<void>`, `handle_tray_icon_hovered(): Promise<void>`.
- Poller rule: the owner keeps `visible_shelf_windows: Set<ShelfWindowLabel>`. The poller runs while the set is not empty. `shelf_window_visibility_changed` adds or removes the sender.
- Hover rule: `handle_tray_icon_hovered` polls once if `shelf_popup` is not visible and no hover poll started in the last 2,500 ms (`HOVER_NOW_PLAYING_POLL_REUSE_MS`, from `main.ts:59`), then broadcasts `shelf_now_playing_changed`. The popup, while hidden, applies it with `show_now_playing_album_at_once`, as `main.ts:73` does.
- Capabilities: `shelf_app_state` gets everything `default.json` has today. `shelf_popup` (and `shelf_edge` from Task 7) gets `core:default`, `fs:allow-appdata-read-recursive`, `fs:allow-appdata-meta-recursive` (cover reads), and the asset protocol. Check that `core:default` includes `core:event:allow-emit-to`; add it if not.

- [ ] **Step 1: Write the failing owner tests** in `shelf_app_state_owner.test.ts`, with fakes for every dependency:
  - `answers_state_snapshot_request_with_current_state`: after `start()` with a stored library of 2 albums, a `get_state_snapshot` request from `shelf_edge` gets one final reply, emitted to `shelf_edge`, whose `library.sorted_saved_albums` has 2 albums in `recently_added` order.
  - `sync_broadcasts_progress_then_library_then_end`: a `sync_library` request with a fake sync that reports one progress step leads to broadcasts in this order: `shelf_sync_state_changed` with `sync_progress_text: "Syncing…"`, `shelf_sync_state_changed` with the progress text, `shelf_library_changed` once, `shelf_sync_state_changed` with `sync_progress_text: null`.
  - `second_sync_request_during_sync_does_nothing`: two `sync_library` requests back to back call the fake sync once.
  - `poller_runs_while_any_shelf_window_is_visible`: visibility true from `shelf_popup` and `shelf_edge`, then false from `shelf_popup`: the interval is still set; then false from `shelf_edge`: the interval is cleared.
  - `play_album_error_goes_to_the_requesting_window_only`: a failing `play_spotify_album` leads to one `shelf_window_message` emitted to the requester with `describe_spotify_playback_error`'s text.
  - `play_album_in_demo_mode_sends_the_demo_notice`: the message is `"This is the demo library. Connect Spotify in Settings to play your own albums."`.
  - `only_one_access_token_session_starts`: `start()` calls `start_access_token_session_from_keychain` once, and requests from both windows reuse it.

- [ ] **Step 2: Run** `pnpm vitest run src/app_state`. Expected: FAIL.

- [ ] **Step 3: Implement `ShelfAppStateOwner`** by moving the state and functions of `main.ts` into it, replacing each `shelf_view?.x(...)` call with the matching broadcast or reply. Keep the comments that still hold.

- [ ] **Step 4: Run** `pnpm vitest run src/app_state`. Expected: PASS.

- [ ] **Step 5: Write `src/shelf_app_state_main.ts`** (builds the owner with real dependencies, listens for `shelf_app_state_request` on its own webview and for `shelf_tray_icon_hovered`) **and `src/shelf_popup_main.ts`** (the view half of `main.ts`: Esc handler, `shelf_popup_shown`/`shelf_popup_hidden`, the connection view and the shelf view, fed by the broadcasts and a snapshot at start; callbacks become requests). Create the two HTML files from `index.html`. Delete `src/main.ts` and `index.html`. Make the config, capability and Rust renames.

- [ ] **Step 6: Run** `pnpm test`, `pnpm typecheck`, and `CARGO_TARGET_DIR=… cargo test` in `src-tauri`. Expected: all pass.

- [ ] **Step 7: Commit** every file above by name: "Move app state into a hidden shelf_app_state window, so more than one shelf window can share it".

- [ ] **Step 8: Give the user run steps:** `pnpm tauri dev`; hover and click the tray icon; scroll, open, spin and play an album; Refresh; Settings → Done; Esc. Expected: the same behaviour as before the split.

### Task 3: Renderer stops drawing when nothing moves

**Files:**
- Create: `src/shelf/shelf_frame_stillness.ts`, `src/shelf/shelf_frame_stillness.test.ts`
- Modify: `src/shelf/shelf_renderer.ts`

**Interfaces:**
- Produces: `is_shelf_frame_still(shelf_frame_motion: ShelfFrameMotion): boolean`, with `ShelfFrameMotion { scroll_x: number; scroll_target_x: number; opening_album_open_amounts: readonly { open_amount: number; target_open_amount: number }[]; full_cover_opacities_fading: number; pending_texture_count: number }`.
- Produces on `ShelfRenderer`: `request_frames(): void` (starts the ticker unless paused). `pause()`/`resume()` keep their meaning; `resume()` draws at least one frame.

- [ ] **Step 1: Write the failing tests:** `still_when_scroll_reached_target_and_nothing_opens`; `not_still_while_scroll_eases`; `not_still_while_an_album_opens` (open amount 0.5, target 1); `not_still_while_a_full_cover_fades`; `not_still_while_a_texture_is_pending`.
- [ ] **Step 2: Run** `pnpm vitest run src/shelf/shelf_frame_stillness.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `is_shelf_frame_still`. In `ShelfRenderer.render_frame`, stop the ticker after a frame that is still. Call `request_frames()` from every method that changes what is drawn (`scroll_to`, `set_albums`, `set_now_playing_album`, `open_album`, `close_centre_album`, `set_hidden_album`, `jump_to_album`, a resize, a texture arrival in `ShelfCoverTextureCache` and `ShelfCoverThumbnailTextures`).
- [ ] **Step 4: Run** `pnpm test` and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** the three files: "Stop the shelf renderer's ticker when nothing moves".
- [ ] **Step 6: User run step:** `VITE_SHELF_STRESS_TEST_ALBUM_COUNT=1200 pnpm tauri dev` still sweeps smoothly; in a normal run, Activity Monitor shows Shelf's GPU use falling to near 0 when the open popup is still.

### Task 4: Add the crates and register `tauri-nspanel`

**Files:** Modify `src-tauri/Cargo.toml`, `src-tauri/src/lib.rs`.

- [ ] **Step 1:** Add `tauri-nspanel = "2.1"` and `objc2-io-kit = { version = "0.3.2", features = [...] }` under `[target.'cfg(target_os = "macos")'.dependencies]`. Enable the `objc2-io-kit` features that expose `IOHIDManager`, `IOHIDDevice`, `IOHIDValue`, `IOHIDElement`, `IOHIDCheckAccess`, `IOHIDRequestAccess` and `IOPMAssertionDeclareUserActivity` (read the crate's `Cargo.toml` feature list).
- [ ] **Step 2:** Add `.plugin(tauri_nspanel::init())` in `lib.rs`.
- [ ] **Step 3: Run** `CARGO_TARGET_DIR=… cargo test`. Expected: builds, tests pass.
- [ ] **Step 4: Commit** `Cargo.toml`, `Cargo.lock`, `lib.rs`: "Add objc2-io-kit and tauri-nspanel for the XENEON EDGE shelf".

### Task 5: Open the popup on the Settings view from another window

**Files:** Modify `src-tauri/src/tray_icon_and_window.rs`, `src-tauri/src/lib.rs`, `src/shelf_popup_main.ts`.

**Interfaces:**
- Produces: Rust command `show_shelf_popup_settings_command(app_handle)`: places the popup under the tray icon (use `TrayIcon::rect()`), shows it, and emits `shelf_popup_settings_requested` to `shelf_popup`. The popup shows the connection view on that event.

- [ ] **Step 1:** Implement the command and register it in `generate_handler!`.
- [ ] **Step 2:** In `shelf_popup_main.ts`, listen for `shelf_popup_settings_requested` and show the connection view.
- [ ] **Step 3: Run** `pnpm typecheck` and `CARGO_TARGET_DIR=… cargo test`. Expected: pass.
- [ ] **Step 4: Commit:** "Add a command that opens the popup shelf on its Settings view".

### Task 6: Find the Edge and place the `shelf_edge` panel

**Files:**
- Create: `src-tauri/src/xeneon_edge_display_and_window.rs`
- Modify: `src-tauri/src/lib.rs`

**Interfaces:**
- Produces: `pub const SHELF_EDGE_WINDOW_LABEL: &str = "shelf_edge"`; `pub fn install_xeneon_edge_shelf_window(app: &mut App) -> tauri::Result<()>`; pure `fn find_xeneon_edge_monitor(monitors: &[MonitorDescription]) -> Option<MonitorDescription>` with `struct MonitorDescription { name: Option<String>, position: PhysicalPosition<i32>, size: PhysicalSize<u32>, scale_factor: f64 }`.
- Emits to `shelf_edge`: `shelf_edge_display_attached`, `shelf_edge_display_detached`, `shelf_edge_display_asleep`, `shelf_edge_display_awake`.
- The panel: `PanelBuilder` with a `tauri_panel!` class whose config is `can_become_key_window: false`, non-activating style mask; URL `shelf_edge.html`; transparent; no shadow; level 25; collection behaviour from Global Constraints. Created at start whether or not the Edge is attached, hidden until it is.
- Display changes: observe `NSApplicationDidChangeScreenParametersNotification` on the main thread; on each, re-run `find_xeneon_edge_monitor` and show-and-place or hide. Sleep and wake: `NSWorkspaceScreensDidSleepNotification` and `NSWorkspaceScreensDidWakeNotification`.

- [ ] **Step 1: Write failing Rust tests** in the file's `#[cfg(test)]` module: `finds_monitor_named_xeneon_edge`; `returns_none_without_xeneon_edge` (two Studio Displays); `returns_none_for_unnamed_monitors`.
- [ ] **Step 2: Run** `CARGO_TARGET_DIR=… cargo test xeneon_edge`. Expected: FAIL.
- [ ] **Step 3: Implement** the file. Call `install_xeneon_edge_shelf_window` from `lib.rs` setup.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit:** "Find the XENEON EDGE and place a non-activating shelf_edge panel on it".

### Task 7: The `shelf_edge` window with mouse input

**Files:**
- Create: `shelf_edge.html`, `src/shelf_edge_main.ts`, `src/shelf/shelf_edge_now_playing_follow.ts`, `src/shelf/shelf_edge_now_playing_follow.test.ts`
- Modify: `vite.config.ts`, `src-tauri/capabilities/default.json`, `src/views/shelf_view.ts`, `src/styles.css`

**Interfaces:**
- Consumes: Task 1 client, Task 3 renderer, Task 5 command, Task 6 events.
- Produces: `ShelfViewOptions.shelf_view_controls: "popup_toolbar" | "edge_settings_panel"`. With `"edge_settings_panel"`, `create_shelf_view` renders no toolbar, gives the canvas host the full height, and mounts the panel from Task 11 (until then, nothing). `ShelfView` gains `put_cd_away(): void` (the Put CD away button's handler today).
- Produces: `should_edge_shelf_follow_now_playing_album(previous_now_playing_album_id: string | null, now_playing_album_id: string | null, last_touch_ms: number | null, now_ms: number): boolean`. True when the album id changed, is not null, and the last touch is null or at least `EDGE_SHELF_TOUCH_HOLD_MS = 30_000` ago.
- `shelf_edge_main.ts`: sends `shelf_window_visibility_changed` true on attach and wake, false on detach and sleep; pauses and resumes the view on the same events. On `shelf_now_playing_changed` it calls `jump_to_album` with animation (`open_album`) when `should_edge_shelf_follow_now_playing_album` is true. When `album_view_available` is false it shows "Connect Spotify in Shelf's menu bar window." in place of the shelf.

- [ ] **Step 1: Write failing tests:** `follows_new_album_without_touch`; `does_not_follow_same_album`; `does_not_follow_within_30_seconds_of_a_touch` (touch at 0, now 29_999); `follows_30_seconds_after_a_touch` (now 30_000); `does_not_follow_null_album`.
- [ ] **Step 2: Run** `pnpm vitest run src/shelf/shelf_edge_now_playing_follow.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the function, the `shelf_view_controls` option, `shelf_edge_main.ts`, `shelf_edge.html`, the vite input and the capability entry.
- [ ] **Step 4: Run** `pnpm test` and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit:** "Show the shelf permanently on the XENEON EDGE, with mouse input".
- [ ] **Step 6: User run steps:** with the Edge attached, `pnpm tauri dev` shows the shelf full screen on the Edge, above its menu bar. Click an album on the Edge with the mouse: it opens, and the app you were typing in keeps the keyboard. Open the popup from the tray: both shelves show, each with its own position. Play an album from the popup: the Edge shelf moves to it. Unplug the Edge's USB-C and plug it back: the shelf goes and comes back.

### Task 8: Dev launcher that disclaims responsibility

**Files:**
- Create: `scripts/shelf_dev_binary_responsibility_disclaiming_launcher.c`
- Modify: `scripts/sign_and_run_shelf_dev_binary.sh`, `README.md` (dev section: Input Monitoring asks for Shelf, not the terminal)

**Interfaces:**
- The launcher takes the binary path and its arguments, calls `posix_spawnattr_init`, `responsibility_spawnattrs_setdisclaim(&attr, 1)` (declare it `extern int responsibility_spawnattrs_setdisclaim(posix_spawnattr_t *, int);`), `posix_spawn`, waits for the child, forwards SIGINT and SIGTERM to it, and exits with its status.
- The script compiles the launcher with `clang -O2 -o "$launcher_binary_path"` into `src-tauri/target/shelf_dev_launcher/` when the binary is missing or older than the `.c` file, then runs `exec "$launcher_binary_path" "$shelf_binary_path" "$@"` in place of the current `exec`. If `clang` fails, the script prints a warning and falls back to the current `exec`.

- [ ] **Step 1:** Write the launcher and the script change.
- [ ] **Step 2: Verify:** `CARGO_TARGET_DIR=… cargo test` still runs its tests through the runner and passes. Expected: PASS.
- [ ] **Step 3: Commit:** "Start the dev binary as its own responsible process, so macOS asks for Input Monitoring for Shelf".

### Task 9: Seize the Edge's touch controller and send touches

**Files:**
- Create: `src-tauri/src/xeneon_edge_touchscreen.rs`
- Modify: `src-tauri/src/lib.rs`

**Interfaces:**
- Produces: `pub fn start_xeneon_edge_touchscreen(app_handle: AppHandle)`: runs an `IOHIDManager` on its own thread with its own run loop, matching vendor 10176, product 2137.
- Emits to `shelf_edge`: `xeneon_edge_touch` with payload `{ touch_phase: "down" | "move" | "up", touch_x: f64, touch_y: f64 }` in CSS pixels of the Edge (0..2560, 0..720 at scale 1; divide by the panel's scale factor). Emits `xeneon_edge_touchscreen_status` with `"active" | "needs_input_monitoring" | "controller_missing"`, and answers a `get_xeneon_edge_touchscreen_status` command with the current one.
- Pure, tested: `struct XeneonEdgeTouchContactTracker` with `apply(field: XeneonEdgeTouchField) -> Option<XeneonEdgeTouchEvent>` and `reset() -> Option<XeneonEdgeTouchEvent>`. `XeneonEdgeTouchField` is `ContactId(i64) | X { value: i64, logical_min: i64, logical_max: i64 } | Y {…} | TipSwitch(bool) | ReportEnd`. Events are `Down/Move/Up { x_fraction: f64, y_fraction: f64 }` in 0..1. One finger: the lowest contact id that is down. Events are produced at `ReportEnd`.
- Access: on start, `IOHIDCheckAccess(kIOHIDRequestTypeListenEvent)`; if unknown, `IOHIDRequestAccess`. On each Down, `IOPMAssertionDeclareUserActivity` with `kIOPMUserActiveLocal`.
- Seize: open every matched interface with `kIOHIDOptionsTypeSeizeDevice`. On `kIOReturnNotPermitted`, status `needs_input_monitoring`, retry every 3 seconds. On device removal, `reset()` and emit its Up if any; status `controller_missing` when none remain.

- [ ] **Step 1: Write failing tests:** `tip_down_then_report_end_emits_down_with_fractions` (X 2048 of 0..4095 → 0.5001…); `movement_emits_move`; `tip_up_emits_up_at_last_position`; `second_contact_is_ignored_while_first_is_down`; `reset_emits_up_for_a_finger_that_was_down`; `reset_without_finger_emits_nothing`.
- [ ] **Step 2: Run** `CARGO_TARGET_DIR=… cargo test xeneon_edge_touch`. Expected: FAIL.
- [ ] **Step 3: Implement** the tracker, then the IOKit thread with the `objc2-io-kit` bindings. Use Dashledge `src-tauri/src/touch.rs` (MIT) as reference for the call order and element usages (X `0x01/0x30`, Y `0x01/0x31`, tip switch `0x0D/0x42` or button `0x09/1`, contact id `0x0D/0x51`). Start it from `lib.rs` setup.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit:** "Seize the XENEON EDGE touch controller and send its touches to the shelf_edge window".

### Task 10: Touch gestures on the Edge shelf

**Files:**
- Create: `src/shelf/shelf_edge_touch_gesture_recogniser.ts`, `src/shelf/shelf_edge_touch_gesture_recogniser.test.ts`
- Modify: `src/shelf_edge_main.ts`, `src/shelf/shelf_renderer.ts`, `src/views/shelf_view.ts`

**Interfaces:**
- Produces: `class ShelfEdgeTouchGestureRecogniser`, `handle_touch(touch_phase, touch_x, touch_y, now_ms): ShelfEdgeTouchGestureAction[]` and `advance_momentum(now_ms): ShelfEdgeTouchGestureAction[]`. Actions: `{ action_kind: "tap", touch_x, touch_y }`, `{ action_kind: "drag_shelf_by", delta_x }`, `{ action_kind: "start_momentum", velocity_x_px_per_ms }`, `{ action_kind: "stop_momentum" }`, `{ action_kind: "swipe_vertical", direction: "down" | "up", touch_x, touch_y }`, `{ action_kind: "scroll_track_list_by", delta_y, touch_x, touch_y }`.
- Constants, tuned later by the user: `TAP_MAXIMUM_MOVEMENT_PX = 10`, `TAP_MAXIMUM_DURATION_MS = 500`, `SWIPE_MINIMUM_DISTANCE_PX = 40`, `MOMENTUM_MINIMUM_VELOCITY_PX_PER_MS = 0.3`. The first movement past 10 px decides the axis.
- Renderer additions: `drag_scroll_by(delta_x)` (moves at once, no easing), `start_momentum(velocity_x_px_per_ms)` (decays, then `snap_to_nearest_album`), `stop_momentum()`, `click_at_view_x(view_x)` (the canvas click path).
- `shelf_edge_main.ts` maps actions: `tap` → if `document.elementFromPoint` is the canvas, `click_at_view_x`; else `element.click()`. `swipe_vertical` over an album → the vertical scroll handler with `delta_y` +1 (down) or −1 (up), so the existing order applies: down opens then turns to the back; up on the back turns to the cover; up on the open cover puts the CD away (`shelf_view.ts:136`). `scroll_track_list_by` when the element under the finger is in the track list → `track_list.scrollTop += delta_y`, else a vertical swipe. Each Down records `last_touch_ms` for Task 7's follow rule.

- [ ] **Step 1: Write failing tests:** `short_still_touch_is_a_tap`; `long_press_without_movement_is_not_a_tap` (600 ms); `horizontal_drag_emits_drag_shelf_by`; `fast_release_starts_momentum`; `slow_release_does_not_start_momentum`; `down_during_momentum_stops_momentum`; `vertical_swipe_down_emits_swipe_vertical_down`; `vertical_swipe_up_emits_swipe_vertical_up`; `short_vertical_movement_below_swipe_distance_emits_nothing`; `axis_is_locked_after_first_movement` (horizontal start, then vertical movement, still emits `drag_shelf_by` only).
- [ ] **Step 2: Run** `pnpm vitest run src/shelf/shelf_edge_touch_gesture_recogniser.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the recogniser, the renderer additions and the mapping in `shelf_edge_main.ts` (listen to `xeneon_edge_touch` with `getCurrentWebviewWindow().listen`).
- [ ] **Step 4: Run** `pnpm test` and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit:** "Turn touches on the XENEON EDGE into shelf gestures".
- [ ] **Step 6: User run steps:** `pnpm tauri dev`; allow Input Monitoring for Shelf when macOS asks, then restart. On the Edge: drag and flick the shelf, tap a spine, tap the open album to play, swipe down to the track list, drag the track list, tap a track, swipe up to the cover, swipe up to put the CD away. The pointer stays where it was, and the app on the other display keeps the keyboard.

### Task 11: The Edge settings panel and the Input Monitoring notice

**Files:**
- Create: `src/views/shelf_edge_settings_panel.ts`
- Modify: `src/views/shelf_view.ts`, `src/shelf_edge_main.ts`, `src/styles.css`, `README.md` (the Edge section: what it does, Input Monitoring)

**Interfaces:**
- Produces: `create_shelf_edge_settings_panel(container: HTMLElement, options: ShelfEdgeSettingsPanelOptions): ShelfEdgeSettingsPanel`. Options: `saved_album_sort_order`, `on_sort_order_change`, `on_refresh_library`, `on_open_spotify_settings` (invokes `show_shelf_popup_settings_command`), `on_quit`. Methods: `show_album_count(album_count)`, `show_sync_status(text)`, `set_sync_in_progress(boolean)` (disables sort and Refresh), `close()`.
- Layout from the spec: a settings icon at the top right over the CDs; a tap slides the panel in from the right; contents top to bottom: four sort choices with the current one marked, album count, sync status, Refresh, Spotify settings, Quit. A tap outside the panel or a swipe right on it closes it (the recogniser's horizontal drag on the panel: a `drag_shelf_by` with positive total over 40 px while the panel is under the finger closes it, and does not move the shelf).
- Input Monitoring notice: when `get_xeneon_edge_touchscreen_status` is `needs_input_monitoring`, the Edge shows a line "Touch needs Input Monitoring. Open Settings" whose tap opens `x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent` (add that URL to the opener capability for `shelf_edge`).

- [ ] **Step 1:** Load `frontend-design:frontend-design`. Build the panel in the existing look of `styles.css`.
- [ ] **Step 2: Run** `pnpm test` and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 3:** Take screenshots of the panel closed and open with headless Chrome on the Vite dev server at 2560×720, using the demo library, and check them before handing over.
- [ ] **Step 4: Commit:** "Add the XENEON EDGE settings panel and the Input Monitoring notice".
- [ ] **Step 5: User run steps:** tap the settings icon; change the sort order (both shelves re-sort); Refresh; Spotify settings opens the popup on Settings; tap outside to close; swipe right to close; Quit.
