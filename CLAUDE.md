# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Shelf is a Tauri 2 macOS menu bar app. It shows the user's saved Spotify albums as a shelf of CD jewel cases.
`README.md` has the setup, the user-facing behaviour, the data files and the project layout. Read it first.

## Commands

| Command | What it does |
|---|---|
| `pnpm tauri dev` | Runs the app with live reload. The first run compiles every Rust crate. |
| `pnpm tauri build` | Builds `src-tauri/target/release/bundle/macos/Shelf.app`. On macOS it then quits the installed Shelf and replaces `/Applications/Shelf.app` with the new build. `--debug` builds are not installed. |
| `pnpm test` | Runs the Vitest tests in `src/**/*.test.ts`. |
| `pnpm vitest run src/shelf/shelf_layout.test.ts` | Runs one TypeScript test file. Add `-t "<name>"` for one test. |
| `pnpm typecheck` | Runs `tsc --noEmit`. `pnpm build` runs it too. |
| `cargo test` (in `src-tauri`) | Runs the Rust tests. Add a test name to run one. |
| `VITE_SHELF_STRESS_TEST_ALBUM_COUNT=1200 pnpm tauri dev` | Repeats the library to 1,200 albums and shows frame times. Dev builds only. |
| `VITE_SHELF_EDGE_TOUCH_FRAME_TIMING=1 pnpm tauri dev` | Writes a `[shelf_edge_touch_frame_timing]` line of frame times to the terminal for each touch gesture on the XENEON EDGE. Dev builds only. |
| `VITE_SHELF_FAKE_SPOTIFY_RATE_LIMIT_SECONDS=300 pnpm tauri dev` | Blocks every Spotify request for 300 s at start, as a 429 does, so both shelves show the rate-limit panel. Dev builds only. |
| `VITE_SHELF_FAKE_SPOTIFY_RATE_LIMIT_QUOTA_EXCEEDED=1` | Added to the command above, it gives the fake block the reason `QUOTA_EXCEEDED`. Dev builds only. |

Use `pnpm tauri`, not `tauri` directly. `scripts/run_tauri_with_local_config.mjs` merges `src-tauri/tauri.local.conf.json` over `tauri.conf.json` for `dev` and `build`.
The local file holds the bundle identifier and signing identity, and is ignored by git. The committed identifier is `com.example.shelf`.
`src-tauri/.cargo/config.toml` starts every `cargo run` and `cargo test` binary through `scripts/sign_and_run_shelf_dev_binary.sh`.
The script signs it with that identity, so the Keychain keeps "Always Allow" across rebuilds.

## Architecture

The TypeScript frontend in `src/` holds almost all the logic: Spotify auth, Web API calls, library sync, layout and drawing.
The Rust side in `src-tauri/src/` does only what a webview cannot do. Each Rust file is one capability.

### The boundary between TypeScript and Rust

The frontend calls Rust through `invoke`. `src-tauri/src/lib.rs` registers every command in `generate_handler!`:

| Rust command | TypeScript caller |
|---|---|
| `hide_shelf_popup_command` | `src/shelf_popup_main.ts` |
| `quit_shelf_command` | `src/app_state/shelf_window_app_state_connection.ts` |
| `show_shelf_popup_settings_command` | `src/shelf_edge_main.ts` |
| `save_/load_/delete_spotify_refresh_token` | `src/spotify/spotify_access_token_session.ts`, `src/shelf_app_state_main.ts` |
| `run_spotify_oauth_loopback_authorization` | `src/spotify/spotify_pkce_auth.ts` |
| `write_album_cover_thumbnail_and_sample_colour` | `src/library/album_cover_cache.ts` |
| `launch_spotify_app_in_background` | `src/shelf_app_state_main.ts` |
| `get_xeneon_edge_display_state_command` | `src/shelf_edge_main.ts` |
| `get_xeneon_edge_touchscreen_status` | `src/shelf_edge_main.ts` |

Rust sends four events to the frontend from `tray_icon_and_shelf_popup_window.rs`: `shelf_popup_shown`, `shelf_popup_hidden`, `shelf_tray_icon_hovered` and `shelf_popup_settings_requested`.
`src/shelf_popup_main.ts` listens for the first two. It resumes or pauses the renderer and sends its visibility to `shelf_app_state`.
`show_shelf_popup_settings_command` sends `shelf_popup_settings_requested` to `shelf_popup` only, after `shelf_popup_shown`. `src/shelf_popup_main.ts` then shows Settings.
`src/shelf_app_state_main.ts` listens for `shelf_tray_icon_hovered` and reads Spotify's state before a click.

`xeneon_edge_display_and_window.rs` sends four events to `shelf_edge` only:
`shelf_edge_display_attached` and `shelf_edge_display_detached` when the Edge is connected or disconnected,
and `shelf_edge_display_asleep` and `shelf_edge_display_awake` when the Mac's displays sleep or wake.
`get_xeneon_edge_display_state_command` returns the same state, so the `shelf_edge` page knows it at load.
`src/shelf_edge_main.ts` listens for the four events. It pauses the renderer while the Edge is detached or asleep, and sends its visibility to `shelf_app_state`.

`xeneon_edge_touchscreen.rs` seizes the Edge's touch controller and sends two events to `shelf_edge` only:
`xeneon_edge_touch` with `{ touch_phase: "down" | "move" | "up", touch_x, touch_y }` in CSS pixels of `shelf_edge`,
and `xeneon_edge_touchscreen_status` with `"active"`, `"needs_input_monitoring"` or `"controller_missing"` when the status changes.
`get_xeneon_edge_touchscreen_status` returns the current status, so the `shelf_edge` page knows it at load.

`invoke` arguments are camelCase in TypeScript and snake_case in Rust, for example `spotifyRefreshToken`.

To add a command, change three places: the `#[tauri::command]` function, the `generate_handler!` list in `lib.rs`, and the `invoke` call.
To give the frontend a new plugin permission, add it to the window's capability in `src-tauri/capabilities/default.json`.
The `shelf_app_state` capability has every permission except `clipboard-manager:allow-write-text`. The `shelf_windows` capability has only those that a view needs.
`lib.rs` registers the clipboard-manager plugin. It adds no command to `generate_handler!`.
The share icon on the open cover calls the plugin's `writeText` from the window that was tapped, so only `shelf_windows` has `clipboard-manager:allow-write-text`.
The `shelf_edge` capability lets only `shelf_edge` open the Input Monitoring page of System Settings.
Capabilities do not limit the app's own commands, because no app manifest gates them. So the shelf windows can still invoke the Keychain commands.

### Window and process

The app uses `ActivationPolicy::Accessory`, so it has no Dock icon and no app menu. The tray icon is the only entry point.
Three windows exist. `tauri.conf.json` defines the first two:

- `shelf_app_state` loads `shelf_app_state.html`. It never shows. It has background throttling off, so its timers run while it is hidden.
- `shelf_popup` loads `shelf_popup.html`. It is hidden, borderless, transparent and always on top until the tray icon shows it.
  `tray_icon_and_shelf_popup_window.rs` places, shows and hides it.
- `shelf_edge` loads `shelf_edge.html`. `xeneon_edge_display_and_window.rs` creates it at start as a `tauri-nspanel` panel.
  The panel does not activate Shelf and cannot take keyboard focus. It has window level 25, above the menu bar, and shows on every Space.
  It covers the full frame of the monitor that macOS names `XENEON EDGE`, and it is hidden while that monitor is not attached.
  Tauri names each macOS monitor `Monitor #<model number>`, so the file reads the name from `NSScreen.localizedName`.

### Frontend flow

`src/app_state/shelf_app_state_owner.ts` holds the app state in the `shelf_app_state` window. It is the only code that creates a `SpotifyAccessTokenSession`.
At start it loads `app_settings.json`, then the token session and the stored library, or the demo library.
The session start reads only the Keychain. The first `GET /me` refreshes the access token.
The start does not wait for `GET /me`: the account counts as connected without a display name, and the stored library shows.
It syncs the library when the stored copy is older than 6 hours, after `GET /me` succeeds.
When the user saves the guest album, or the check finds it saved since the last sync, it reads only the first page of `GET /me/albums` and adds the album from it. Without the album on that page, it syncs.
After a rate limit, a 5xx or a network error of `GET /me` or of its token refresh, the account stays connected.
The owner then tries `GET /me` again when the rate-limit block ends, or 30 s later.
Until the first `GET /me` succeeds, the owner sends no now-playing poll, no Liked Songs check and no guest-album check. User commands still go through.
Any other error disconnects the account and sets `connection_status_message`. Only `SpotifyRefreshTokenRejectedError` deletes the refresh token.
At `connect_spotify`, the owner waits for the first `GET /me`, so such an error makes the request fail.
`shelf_app_state_main.ts` creates one `SpotifyWebApiRateLimitGate` and gives it to every Web API client, so a reconnect does not end a block.
The token requests in `spotify_pkce_auth.ts` use the same gate and the fetch of tauri-plugin-http, so a 429 of the token endpoint blocks too.
While the block lasts, `ShelfAccountState.spotify_rate_limit_block` carries its end, and whether a 429 with the reason `QUOTA_EXCEEDED` set that end.
The owner reads the block from the gate, and broadcasts a new end or reason after each request, each poll and each window that shows.
Both shelf views then show the panel of `views/shelf_spotify_rate_limit_panel.ts` over a dimmed shelf, through `ShelfView.set_spotify_rate_limit_block`.
While the panel shows, the shelf ignores every input. Only the settings icon and the settings panel work, and Esc still hides the popup.
It broadcasts each state change and answers the requests of the shelf windows. `app_state/shelf_app_state_protocol.ts` defines the events.

`src/shelf_popup_main.ts` asks for the state at start, then follows the broadcasts.
It switches between two views: `views/spotify_connection_view.ts` and `views/shelf_view.ts`. Its buttons send requests to `shelf_app_state`.

`src/shelf_edge_main.ts` asks `shelf_app_state` for the state at start, then follows the broadcasts. It has one view: the shelf view, at the full height of the Edge.
Without a connected account and without demo mode, it shows a line that says to connect Spotify in the menu bar window.
Both shelves follow the album Spotify plays: when a track of another album starts to play, the shelf scrolls to that album.
The popup shelf follows only while it shows. While it is hidden, it shows the current album at once.
A browse interaction stops the following: a scroll, a drag, a swipe, a click on a spine, a click on the settings icon, or a click or swipe in the settings panel.
`ShelfViewOptions.on_browse_interaction` reports each one. A click on another open album or on a track plays it, and the shelf follows that album. If the play fails, the shelf stays where it is, and 20 s later returns to the real current album, as after a browse interaction.
A click on the current album does nothing. A click on the heart or on a playback button of the now-playing strip is no browse interaction. Neither is a click on the "+" or on the share icon of the open cover.
20 seconds after the last browse interaction, the shelf closes the settings panel, scrolls back to the current album, playing or paused, and follows again.
Only a playing track counts. A pause, or a pause and a resume of the same album, does not move the shelf.
`ShelfNowPlayingFollowController` in `src/shelf/shelf_now_playing_follow.ts` holds this rule. Both entries use it.
The Edge page has no keyboard input and no Esc handler.

Both shelf windows use two shared modules:

- `app_state/shelf_window_app_state.ts`: `ShelfWindowAppState` holds the library, sync and now-playing state, applies each broadcast, and starts the window.
  It starts the listeners, then requests the snapshot. Each entry gives `ShelfWindowViewHooks` for what differs: its views, its now-playing behaviour and its own events.
- `app_state/shelf_window_app_state_connection.ts`: the request client, and the shelf view options that send each action to `shelf_app_state`.

Both windows show the same shelf view: the shelf at the full height, with the settings icon and panel of `views/shelf_settings_panel.ts` over it.
Only `on_open_settings` differs. The popup switches to its Settings view, and the Edge invokes `show_shelf_popup_settings_command`.

- `spotify/`: PKCE sign-in, token session, Web API client with 401 refresh, a 429 rate-limit block and 5xx retry, playback, now-playing poll.
- `library/`: the `SavedAlbum` record, sync, `albums.json` storage, cover download and cache, sort orders.
- `shelf/`: `shelf_layout.ts` is pure geometry and hit testing. `shelf_renderer.ts` draws with PixiJS.
  Only on-screen albums have display objects. Full covers load on demand into an LRU texture cache.
- `demo/`: a generated library of 240 albums with drawn covers, used without a Spotify account.

The app data directory holds `app_settings.json`, `albums.json` and `covers/`. The asset protocol scope allows only `$APPDATA/covers/*`.
The Keychain holds the refresh token. The access token stays in memory only.

### Invariants

- An Edge touch creates no DOM pointer events. `shelf_edge_main.ts` drives `ShelfView` through `ShelfEdgeTouchGestureRecogniser`.
  A tap calls `HTMLElement.click()` on the element under the finger. So a new control must act on `click`, not on `pointerdown` or `pointerup`.
- A new `ShelfView` method for an Edge touch gesture must go through `block_shelf_touch_gestures_while_spotify_rate_limited` in `views/shelf_spotify_rate_limit_shelf_input_block.ts`.
  Then it does nothing on the shelf during a rate-limit block.
- Every change to what the shelf shows must call `ShelfRenderer.request_frames()`. The ticker stops while the shelf is still, so without that call the change does not show.

### Testing

Tests sit next to their source as `*.test.ts`. They do not use `vi.mock`.
Functions that touch timers, the network or Tauri take those as parameters, for example `wait_milliseconds` and `launch_spotify_app` in `play_spotify_album`. Tests pass fakes.
Rust tests are `#[cfg(test)]` modules in `oauth_loopback_callback_server.rs`, `album_cover_thumbnail_and_colour.rs`, `xeneon_edge_display_and_window.rs` and `xeneon_edge_touchscreen.rs`.

## Conventions

- Names are long and say exactly what the thing is: `write_album_cover_thumbnail_and_sample_colour`, `saved_albums_library_store.ts`. Follow this.
- TypeScript uses snake_case for files, functions and variables, and PascalCase for types and classes.
- `[profile.dev]` in `Cargo.toml` sets `opt-level = 3`. Without it, the `image` crate decodes covers about 15 times slower.
- `vite.config.ts` forwards webview console output to the `pnpm tauri dev` terminal.
