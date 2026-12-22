# Shelf

Shelf is a macOS menu bar app that shows your saved Spotify albums as a shelf of CD jewel cases.
Click the tray icon and a shelf opens under the menu bar, across the width of the screen.
Scroll left and right to flick through your albums. Click a spine to open that album and show its cover.
While an album is open, the album in the middle turns to show its cover as you scroll.
Click the open album to play it in Spotify.
With a Corsair XENEON EDGE attached, Shelf also shows the shelf permanently on it, and you flick through it with your finger.

The idea comes from the Spine Music wall display.

![Shelf showing a row of CD spines with the playing album open, and the now-playing strip with the track, progress and playback buttons over its cover](docs/shelf_album_front_with_now_playing_strip_screenshot.png)

![The open album turned round, showing its track list with the playing track marked](docs/shelf_album_back_track_list_screenshot.png)

## Requirements

- macOS 11 or later. The code builds on Windows and Linux, but only macOS is tested.
- Rust 1.90 or later, and the Xcode Command Line Tools.
- Node.js 22.12 or later, and pnpm.
- A Spotify account. Playing, pausing, resuming and skipping tracks from Shelf needs Spotify Premium; browsing the shelf does not.

You can try Shelf without a Spotify account: click **Try the demo** on the first screen.
The demo shows 240 made-up albums with generated covers.

## Use

| Action | Result |
|---|---|
| Click the tray icon | Opens or closes the shelf. |
| Scroll or swipe sideways | Moves along the shelf. It settles with one album in the middle. While an album is open, the album in the middle opens. |
| Click a spine, or scroll down over it | Brings that album to the middle and opens it. |
| Click the open album | Plays it in Spotify from its first track. A click on the album that plays or is paused does nothing. So does a click on the album of the track that ▶ on the strip resumes. |
| Click ↻ on the open album, or scroll down over it | Turns the album round to show its track list. |
| Scroll up over the open album | Puts it away. |
| Scroll up over a spine while no album is open | Closes the shelf. |
| Scroll up over the back of the album | Turns it back to its cover. Over a track list that scrolls, it scrolls the list instead. |
| Click a track | Plays the album from that track in Spotify. |
| Click the heart on the now-playing strip | Adds the track to your Liked Songs, or removes it. |
| Click "+" on the open cover of an album that is not in your library | Adds the album to your Spotify library. |
| Click the share icon on the open cover | Copies a link to the current track, such as `https://open.spotify.com/track/…`, to the clipboard. |
| Click ⏮ or ⏭ on the now-playing strip | Skips to the previous or the next track. After the first 5 seconds of a track, ⏮ restarts the track, as in the Spotify app. |
| Click ⏸ or ▶ on the now-playing strip | Pauses the track, or resumes it from the same place. If Spotify quit while it was paused, ▶ starts Spotify and plays the same track from the same place. |
| Click the small cover on the back | Turns the album back to its cover. |
| Click another spine, or scroll sideways, while an album shows its back | Puts that album back at once, then opens the clicked spine or scrolls the shelf. |
| Esc, or click elsewhere | Closes the shelf. |
| Click the settings icon at the top right | Opens the settings panel. |
| Click outside the settings panel, or drag right on it | Closes the panel. |
| Start Shelf at login | A checkbox in Settings, on by default. Builds from `pnpm tauri dev` do not register at login. |

The settings panel holds the four sort orders, the album count and sync status, **Refresh**, **Spotify settings…** and **Quit**.
In the popup, **Spotify settings…** shows the Settings view.

When the shelf opens, the album of Spotify's current track is open in the middle, playing or paused.
While it plays, a green bar on the ledge marks its closed spine, so you can find it while you browse. The bar hides while the album is open, because the now-playing strip marks it there.
On the back of the album, a green bar marks the playing track.
If Spotify quit while a track was paused, the album of that track is open, so that ▶ on the strip can resume it.
If nothing plays, the shelf stays where you left it with no album open.

While the shelf is open, it follows what Spotify plays: when a track of another album starts to play, the shelf moves to that album.
A pause, or a pause and a resume of the same album, does not move the shelf.
A scroll, a drag, a swipe, a click on a spine, or a click on the settings icon or in the settings panel starts browsing: the shelf stays where you put it.
20 seconds after the last of these, the shelf closes the settings panel, goes back to the current album, playing or paused, and follows again.
Without a current track, it goes back to the album of the track that ▶ resumes.
A click on the open album, on a track, on the heart, on a playback button, on the "+" or on the share icon does not start browsing. The shelf follows the album that you play.
When Spotify plays an album that is not in your library, a CD for it stands in the middle of the shelf, and a following shelf scrolls to it, as to any album.
A round "+" button at the top right of its open cover, in the style of the settings icon, shows that the album is not in your library. Its cover fades in once Shelf has cached it.
A click or a tap on the "+" adds the album to your Spotify library. The "+" shows a spinner until Spotify answers, and ignores clicks and taps meanwhile.
When Spotify adds the album, the "+" goes, and Shelf puts the album in its place in your library.
A following shelf keeps the CD open in the middle, at its new sorted place. A browsing shelf stays where you left it. No sync spinner shows.
If Spotify refuses, or does not answer within 30 seconds, the "+" shows again and the shelf shows "Spotify could not add the album to your library.", or the time until which Spotify asked Shelf to wait.
If Spotify quits while a track of that album is paused, the CD stays, so that ▶ can resume the track.
If you saved the album in Spotify after the last sync, the CD has no "+", and Shelf puts the album in its place in the same way.

While the current album is open in the middle, the bottom third of its cover shows the now-playing strip.
The strip shows while the shelf follows and while you browse.
The strip shows the track name, the artists, a heart, a progress bar, and the elapsed time and the length.
Between the two times are three buttons: previous track ⏮, play-pause, and next track ⏭.
Play-pause shows ⏸ while the track plays and ▶ while it is paused.
A click or a tap on play-pause changes the button at once, in that window. The bar stops at once on a pause, and moves on from the same place on a resume.
About a second later, Shelf reads Spotify's state, and the strip shows that state. If Spotify did not pause or resume, the button changes back.
If the pause or the resume fails, the button and the bar go back to their state before the click, and the shelf shows the reason.
If Spotify quits while a track is paused, the strip keeps that track, paused, so ▶ can start it again.
A filled heart means that the track is in your Liked Songs.
A click or a tap on the heart adds the track to your Liked Songs or removes it. The heart shows a spinner until Spotify answers, and ignores clicks and taps meanwhile.
When Spotify accepts the change, the heart shows the new state.
If Spotify refuses the change, or does not answer within 30 seconds, the heart shows its old state. If Spotify refuses, the shelf also shows the reason.
A sign-in from before Shelf could like tracks shows "Reconnect Spotify in Settings to like tracks." Connect Spotify again in Settings.
A track name too long for the strip scrolls sideways and back. While the track is paused, the bar stops and dims.
The strip hides while the shelf scrolls, while another album is open, and while the album shows its track list.
A click on the strip outside its buttons acts as a click on the album, so it does nothing.

A round share icon at the top right of the open cover copies a link to the current track, playing or paused, to the clipboard.
It shows only on the album of the now-playing strip, so the link is always to the track on the strip. While the "+" shows, the share icon sits to its left.
It hides for a track without a Spotify track link, such as a local file or a podcast episode.
After a click or a tap, the icon shows a tick for 1.5 seconds, or until the track changes. If Shelf cannot write the link, the shelf shows "Shelf could not copy the link."

When Spotify asks Shelf to wait because Shelf sent too many requests, the shelf dims, and a panel in the middle shows "Shelf can't use Spotify until 14:05".
Under it, the panel says "Spotify asked Shelf to wait, because Shelf sent it too many requests. You can still play music in the Spotify app." and shows the time left, such as "32 min left". The time left goes down each minute.
Until that time, the shelf ignores clicks, scrolls, swipes and keys. The settings icon and the settings panel still work, and Esc still closes the shelf.
Shelf sends no request to Spotify until that time, and then tries again by itself. The panel then goes, and the shelf works again.

### On a XENEON EDGE

![Shelf running full screen on a Corsair XENEON EDGE on a desk, with the playing album open and the now-playing strip over its cover](docs/shelf_on_xeneon_edge_photo.jpg)

While a Corsair XENEON EDGE is attached, Shelf also shows a second shelf on it, full screen and above the macOS menu bar.
The Edge shelf keeps its own position. The CDs use the full height of the screen, as in the popup.
A mouse click on the Edge shelf works as on the popup, and the app you type in keeps the keyboard.
The Edge shelf follows what Spotify plays by the same rule as the popup shelf.
A tap on a spine, a drag, a flick, a swipe, or a tap or swipe on the settings icon or in the settings panel starts browsing.
A tap on the open album, on a track, on the heart, on a playback button, on the "+" or on the share icon does not.
The Edge shelf shows the now-playing strip on the current album's cover, as the popup shelf does.
A tap on the strip outside its buttons acts as a tap on the album, so it does nothing.
Without a connected Spotify account and without demo mode, the Edge shows "Connect Spotify in Shelf's menu bar window."
While Spotify blocks Shelf, the Edge shelf shows the same panel, and it ignores taps, drags and swipes on the shelf. The settings icon and panel still work.

The Edge shelf has the same settings icon and panel as the popup.
There, **Spotify settings…** opens the popup on the main display on the Settings view.

With the Input Monitoring permission, the Edge shelf takes these touch gestures:

| Gesture | Result |
|---|---|
| Tap | Acts as a click: on a spine, on the open album, on a track, or on a button. |
| Drag sideways | Moves the shelf with your finger. When you lift it, the shelf settles with one album in the middle. |
| Flick sideways | The shelf moves on after you lift your finger, slows down, and stops with one album exactly in the middle. A touch stops it. |
| Swipe down over a spine | Brings that album to the middle and opens it. |
| Swipe down over the open album | Turns the album round to show its track list. |
| Swipe up over the back of the album | Turns it back to its cover. |
| Swipe up over the open album | Puts it away. |
| Swipe up over a spine while no album is open | Does nothing: the Edge shelf stays on screen. |
| Drag up or down in a track list that scrolls | Scrolls the list. |
| Tap outside the settings panel, or swipe right on it | Closes the panel. |

Shelf reads the Edge's touches only with the Input Monitoring permission.
Without it, the touchscreen works as macOS makes it work, and the Edge shows "Touch needs Input Monitoring. Open Settings".
A tap on that line opens System Settings › Privacy & Security › Input Monitoring. Turn on Shelf there; touch starts within a few seconds.

## Set up a Spotify app

Shelf uses your own Spotify app, because Spotify only lets an app in Development Mode serve users that its owner lists.
There is no client secret: Shelf uses the Authorization Code flow with PKCE.

1. Open the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) and log in.
2. Click **Create app**.
3. Enter any app name and description.
4. Add this Redirect URI: `http://127.0.0.1:43821/callback`.
5. Select **Web API** among the APIs the app uses.
6. Accept the terms and click **Save**.
7. Open the app's **Settings** and copy the **Client ID**.
8. To let someone else use your app, add their name and Spotify email under **User Management**.

Then connect Shelf:

1. Start Shelf and click its tray icon.
2. Paste the Client ID and click **Connect**.
3. Approve access in the browser that opens.

Shelf then syncs your library. The first sync downloads every cover, so it takes longer than later syncs.

If you connected Shelf before it could like tracks, connect it again once: click **Disconnect** in Settings, then **Connect**.
The new sign-in gives Shelf the right to change your Liked Songs.

## Build and run

Install the tools, if you do not have them:

1. Install the Xcode Command Line Tools: `xcode-select --install`.
2. Install Rust with [rustup](https://rustup.rs): `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`.
3. Install Node.js 22.12 or later from [nodejs.org](https://nodejs.org), or with `brew install node`.
4. Turn on pnpm, which ships with Node.js: `corepack enable pnpm`.

Set your own bundle identifier. The repository uses `com.example.shelf`; your copy keeps its own in a file that git ignores:

1. Copy `src-tauri/tauri.local.conf.example.json` to `src-tauri/tauri.local.conf.json`.
2. Change `identifier` to a reverse domain name you own, such as `com.yourname.shelf`.
3. Change `signingIdentity` to a code signing certificate of yours. `security find-identity -v -p codesigning` lists them. Remove the `bundle` block if you have none.

`pnpm tauri dev` and `pnpm tauri build` merge that file over `src-tauri/tauri.conf.json`.
`pnpm tauri dev` also signs each dev build with `signingIdentity`, so that the Keychain remembers "Always Allow" across rebuilds.
Without it, the Keychain asks for the refresh token again after each Rust rebuild.
`pnpm tauri dev` also starts Shelf through a small launcher, so that macOS asks for Input Monitoring for the Shelf dev binary, not for your terminal app.
The script compiles the launcher with `clang` on first use. If `clang` fails, the script starts Shelf directly.

Then install the project's packages and start Shelf:

```sh
pnpm install
pnpm tauri dev
```

The first `pnpm tauri dev` compiles every Rust crate, so it takes a few minutes.
Shelf appears as an icon in the menu bar, not in the Dock.
Quit the installed Shelf while `pnpm tauri dev` runs, because both use the same Spotify app and share its rate limit.

| Command | What it does |
|---|---|
| `pnpm tauri dev` | Runs Shelf with live reload. |
| `pnpm tauri build` | Builds `src-tauri/target/release/bundle/macos/Shelf.app`. On macOS it then quits the installed Shelf and replaces `/Applications/Shelf.app` with the new build. `--debug` builds are not installed. |
| `pnpm test` | Runs the TypeScript tests. |
| `pnpm typecheck` | Checks the TypeScript types. |
| `cargo test` (in `src-tauri`) | Runs the Rust tests. |
| `VITE_SHELF_STRESS_TEST_ALBUM_COUNT=1200 pnpm tauri dev` | Repeats the library to 1,200 albums, sweeps the shelf, and shows frame times in the settings panel. |
| `VITE_SHELF_EDGE_TOUCH_FRAME_TIMING=1 pnpm tauri dev` | Writes the frame times of each touch gesture on the XENEON EDGE to the terminal: duration, frames per second, median and slowest frames. |

## How it works

1. **Sign-in.** Shelf opens Spotify's consent page in your browser. A small server on `127.0.0.1:43821` receives the redirect. Shelf exchanges the code for tokens, stores the refresh token in the macOS Keychain, and keeps the access token in memory only. At launch, the shelf shows your stored library at once, while Shelf reads your account in the background. A refresh token that Spotify rejects disconnects Shelf and deletes the token. Any other HTTP error disconnects Shelf and shows the error, but keeps the token. An example is a 403 for an account outside the app's Development Mode allowlist. After a rate limit, a server error or a network error, Shelf stays connected. It tries again when the rate-limit block ends, or 30 seconds after a server or network error. Until it reads your account, Shelf sends no now-playing poll and no Liked Songs check. A new sign-in follows the same rules, but an HTTP error makes **Connect** fail with the error.
2. **Library sync.** Shelf reads your saved albums from `GET /me/albums`, 10 at a time, because Development Mode allows no more per page. It syncs on launch when the stored library is older than 6 hours, and when you click **Refresh**. When you save the album of the guest CD, or Shelf finds that you saved it since the last sync, Shelf reads only the first page, with one request, and adds the album from it. It runs the full sync only when that page does not hold the album. After a failed request, the album joins at the next sync. When Spotify answers 429, Shelf sends no request until the time in `Retry-After` ends, or for 30 seconds without it. A 429 from the Web API and a 429 from the token endpoint set the same block. A new sign-in or a disconnect does not end the block. Shelf waits for a block of up to 10 seconds. For a longer block, or when Spotify reports the account quota as exceeded, the request fails at once. Both shelves then show the rate-limit panel until the block ends.
3. **Cover cache.** Shelf downloads each cover once. It asks Spotify's image server for the 2000 px version, and falls back to the 640 px version that the Web API lists. The Rust side then decodes each new cover once, writes a 256 px thumbnail, and samples the dominant colour for the spine. Shelf caches the cover of a playing album that is not in your library in the same way, and keeps it until the first sync after the album stops. While a sync runs, a spinner covers the shelf.
4. **The shelf.** PixiJS draws the shelf with WebGL. Only the albums on screen have display objects, so a library of 1,000 albums scrolls at 60 frames per second. An opening album shows its thumbnail at once. When an album stays in the middle for 100 ms, its full cover loads and fades in over the thumbnail.
5. **Playing.** A click sends `PUT /me/player/play` with the album. Shelf picks the active Spotify device, or else the Spotify app on this Mac. If neither is available, Shelf opens the album in Spotify, waits for this Mac to appear as a device, and then plays.
6. **Now playing.** While the popup shelf is open, or the XENEON EDGE is attached and awake, Shelf reads `GET /me/player` every 5 seconds. Shelf also reads it 1 second after a Shelf command, when the popup opens, and when the pointer moves over the menu bar icon. Shelf checks with `GET /me/library/contains` whether the track is in your Liked Songs when a new track starts, and again every 30 seconds while it plays. While the track is paused, Shelf does not check, and the heart keeps its last state. A resume within 30 seconds of the last check does not check again; a later resume checks at once. So a like made in another app reaches the shelf within 35 seconds. The poll stops when neither shelf shows. After a 429, Shelf sends no request until the time in Spotify's `Retry-After` ends.
7. **One app state, two shelves.** A hidden window, `shelf_app_state`, holds the Spotify session, the library, sync and the now-playing poll. The popup shelf and the Edge shelf each draw their own shelf and send their clicks to it. So both shelves show the same library, and only one copy refreshes the Spotify token.
8. **Touch on the XENEON EDGE.** macOS treats the Edge's touchscreen as a mouse and moves the pointer on the main display. Shelf takes the touch controller over exclusively, reads each finger's position itself, and sends it only to the Edge shelf. The pointer does not move, and the app you type in keeps the keyboard.
9. **Drawing only on change.** Both shelves stop drawing when nothing on them moves, so the Edge shelf uses almost no GPU while you are not using it.

Shelf keeps its data in `~/Library/Application Support/<bundle identifier>/`:

| File | Contents |
|---|---|
| `app_settings.json` | Your Client ID, sort order, whether demo mode is on, and whether Shelf starts at login. |
| `albums.json` | The synced library, with each album's track list. |
| `covers/` | The cached covers and their thumbnails. |

The Keychain item has the bundle identifier as its service, and the account `spotify_refresh_token`.
To sign out, click **Disconnect** in Settings; Shelf then deletes the Keychain item.

## Project layout

```
src/                                   TypeScript frontend
  shelf_app_state_main.ts              Starts the app state owner in the hidden shelf_app_state window
  shelf_popup_main.ts                  The shelf_popup window: view switching, fed by the app state owner
  shelf_edge_main.ts                   The shelf_edge window on the XENEON EDGE: the shelf, fed by the app state owner
  app_state/
    shelf_app_state_owner.ts           Settings, Spotify session, library, sync, playback, now-playing poll
    shelf_app_state_protocol.ts        Events and requests between the owner and the shelf windows
    shelf_app_state_request_client.ts  Sends a shelf window's requests and matches the replies
    shelf_window_visibility_reporter.ts  Counts a shelf window as visible while it shows its shelf view
    shelf_window_app_state.ts          The library, sync and now-playing state of one shelf window, the guest in its list, its strip, and its start
    shelf_window_app_state_connection.ts  The request client, follow controller and shelf view options that both shelf windows use
    shelf_album_click_request.ts       Whether a click on the open album plays it, or does nothing because it is the current album
  app_settings_store.ts                app_settings.json
  start_at_login.ts                    Registers or removes the login item
  spotify/
    spotify_pkce_auth.ts               PKCE sign-in and token requests
    spotify_access_token_session.ts    Access token in memory, background refresh
    spotify_web_api_client.ts          Web API requests, 401 refresh, 429 rate-limit block, 5xx retry
    spotify_album_playback.ts          Device choice, play, pause, resume and skip
    spotify_library_items.ts           Liked Songs checks and changes through /me/library
    spotify_now_playing_poller.ts      GET /me/player while the shelf is open
    spotify_open_track_link.ts         The open.spotify.com link of a track URI
  library/
    saved_album.ts                     The album record stored in albums.json
    guest_album.ts                     The playing album outside the library, in the middle of the album list
    saved_albums_sync.ts               Fetches the library and caches covers, or reads the first page for one album
    saved_albums_library_store.ts      albums.json and its 6-hour staleness
    album_cover_cache.ts               Cover downloads and loading
    album_tracks.ts                    Tracks past the first 50, from GET /albums/{id}/tracks
    saved_album_sort_order.ts          Recently added, artist A–Z, album A–Z, release year
  shelf/
    shelf_layout.ts                    Spine and cover positions, scrolling, hit testing
    shelf_renderer.ts                  PixiJS drawing of the jewel cases
    shelf_album_list_change.ts         Where the centre album goes when the album list changes
    shelf_album_spin_layer.ts          The open album turned round in 3D HTML, with its track list
    shelf_album_spin_turned_album_keeping.ts  Whether a turned album stays turned when the album list changes
    overflowing_text_scroll_animation.ts  Scrolls a name too long for its space sideways and back
    album_back_track_list_layout.ts    Track row height for 15, 18 and more tracks
    shelf_spine_label.ts               Spine label fitting and contrast
    shelf_cover_texture_cache.ts       Full cover textures, most recent first
    shelf_centre_cover_fade_base.ts    The cover under a new guest's cover while that cover fades in
    shelf_add_album_to_library_button_visibility.ts  When the "+" shows on the open cover
    shelf_guest_album_library_save_requests.ts  The guests whose "+" this window tapped: a spinner until Spotify answers, then hidden or shown again
    shelf_copy_track_link_button_visibility.ts  When the share icon shows on the open cover
    shelf_copy_track_link_button_appearance.ts  The share icon's glyph and label, with and without the tick
    shelf_track_link_clipboard_copy.ts  Writes the link to the current track to the clipboard, and shows the tick for 1.5 seconds
    shelf_now_playing_follow.ts        When the popup shelf and the XENEON EDGE shelf move to the now-playing album
    shelf_edge_touch_gesture_recogniser.ts  Turns XENEON EDGE touches into taps, drags, flicks and swipes
    shelf_frame_stillness.ts           Whether the next frame draws the same picture, so the renderer stops drawing
    shelf_frame_timing_summary.ts      Frame-time figures for the stress test and the XENEON EDGE touch log
    shelf_edge_touch_gesture_frame_timing_recorder.ts  Writes one line of frame times for each XENEON EDGE touch gesture
    vertical_scroll_gesture_gate.ts    Lets one trackpad swipe or wheel turn act once
    shelf_vertical_swipe_action.ts     What a swipe up or down over an album does, and when a swipe up closes the popup
    shelf_cover_thumbnail_textures.ts  Thumbnail textures for every album
  views/
    shelf_view.ts                      Shelf, with the settings icon and panel over it, in the popup and on the XENEON EDGE
    shelf_settings_panel.ts            The settings icon and panel of both shelves
    shelf_round_icon.ts                The round icons: settings, spin, turn, the "+" that adds an album to the library, and the share icon
    shelf_spotify_rate_limit_panel.ts  The panel over the dimmed shelf while Spotify's rate limit blocks Shelf, and its countdown
    shelf_spotify_rate_limit_shelf_input_block.ts  Which clicks, keys and Edge gestures the shelf ignores while that panel shows
    shelf_now_playing_strip.ts         The track, artists, progress, heart and playback buttons over the open cover
    shelf_now_playing_track_like_toggle.ts  The heart's state: a spinner until Spotify answers, then the new state until a broadcast shows it
    spotify_connection_view.ts         First-run screen and Settings
  demo/                                Generated demo library, covers and track lists
src-tauri/src/                         Rust
  tray_icon_and_shelf_popup_window.rs  Tray icon, window placement and hiding, Quit
  xeneon_edge_display_and_window.rs    Finds the XENEON EDGE and keeps the shelf_edge panel full screen on it
  xeneon_edge_touchscreen.rs           Seizes the XENEON EDGE touch controller and sends its touches to shelf_edge
  spotify_app_launcher.rs              Starts Spotify hidden when no device is available
  oauth_loopback_callback_server.rs    Receives the sign-in redirect
  spotify_refresh_token_keychain.rs    Keychain storage of the refresh token
  album_cover_thumbnail_and_colour.rs  Cover thumbnails and spine colours
src-tauri/tauri.conf.json              App and window configuration
src-tauri/tauri.local.conf.example.json  Template for your own bundle identifier and signing identity
src-tauri/.cargo/config.toml           Starts dev and test binaries through the signing script
scripts/run_tauri_with_local_config.mjs  Adds your local config to pnpm tauri dev and build
scripts/sign_and_run_shelf_dev_binary.sh  Signs each dev build with your identity, then starts it
scripts/shelf_dev_binary_responsibility_disclaiming_launcher.c  Makes the dev binary its own responsible process for macOS permissions
```

## Licence

MIT. See [LICENSE](LICENSE).
