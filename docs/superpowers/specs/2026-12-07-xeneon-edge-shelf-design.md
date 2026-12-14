# Shelf on the XENEON EDGE: design

## Intent

The user has a CORSAIR XENEON EDGE: a 2560×720 touchscreen monitor on this Mac.
Shelf shows the shelf on the Edge permanently while the Edge is attached.
The user scrolls and plays albums with a finger on the Edge.
A touch on the Edge does not move the mouse pointer and does not take keyboard focus from the app the user works in.
The tray icon stays, and opens the popup shelf on the main display as now.

## Goals

- Shelf finds the Edge at start and when the Edge is connected, and shows the Edge shelf on it full screen.
- The Edge shelf stays visible. It does not hide when it loses focus.
- The Edge shelf covers the Edge's menu bar, shows on every Space, and Mission Control does not move it.
- Touches on the Edge go to the Edge shelf only. macOS does not turn them into pointer events.
- A touch or a mouse click on the Edge shelf does not take keyboard focus from the current app.
- The tray icon opens and closes the popup shelf on the main display, as now. The Edge shelf stays up while the popup is open.
- The two shelves show the same library, sort order, sync state and now-playing state.
- Each shelf keeps its own scroll position, open album and spin state.

## Non-goals

- Support for other touchscreens or for more than one Edge.
- Rotated Edge orientation. The touch mapping assumes the default landscape rotation.
- Touch on the popup shelf.
- A setting to turn the Edge shelf off. The Edge shelf shows whenever the Edge is attached. Add a setting later if needed.

## Anti-goals

These make the feature a failure even if the Edge shelf works:

- A touch moves the pointer, clicks on another display, or takes focus from the current app.
- Two copies of the Spotify token session refresh the token, so one copy holds a revoked refresh token.
- The Edge shelf draws 60 frames a second while nothing moves, all day.
- Without the Input Monitoring permission, the touchscreen stops working everywhere.

## Constraints

- The touch controller is `wch.cn TouchScreen`, USB vendor `0x27C0`, product `0x0859`.
  It has several HID interfaces: digitizer (page `0x0D`, usage `0x04`), generic-desktop mouse (`0x01`/`0x02`) and vendor (`0xFF0A`).
  The mouse interface moves the pointer. Shelf must seize every interface.
- Seizing with `kIOHIDOptionsTypeSeizeDevice` needs the Input Monitoring permission. Without it, `IOHIDDeviceOpen` returns `kIOReturnNotPermitted`.
- macOS names the Edge display `XENEON EDGE` (`system_profiler SPDisplaysDataType`). Its size is 2560×720 at scale 1.
- Spotify rotates the refresh token on each refresh. Exactly one token session can run.
- `ShelfRenderer` runs the PixiJS ticker continuously between `resume()` and `pause()` (`shelf_renderer.ts:267`, `:405`).
- The project rule: Rust does only what a webview cannot do. Each Rust file is one capability.
- The popup shelf is 640 px high and the width of its monitor (`tray_icon_and_window.rs:124`). The Edge shelf is 720 px high, so the same layout fits.

## Approaches

### App state shared by the two shelves (decided: 1)

1. **Picked.** A hidden webview window, `shelf_app_state`, owns all app state. It never shows.
   The shelf windows hold only views and renderers. They talk to `shelf_app_state` through Tauri events.
   Everything stays in TypeScript. Cost: a typed message protocol between the owner and the views.
2. Move the app state to Rust. Rejected: it rewrites the auth, the Web API client and sync, and breaks the project rule.
3. The Edge window owns the state and the popup is a view. Rejected: the owner would exist only while the Edge is attached.

### Reading the touchscreen (decided: 1)

1. **Picked.** The `objc2-io-kit` crate (0.3.2, feature for HID).
   `IOHIDManager` matches the controller and reports connects and disconnects.
   `IOHIDDeviceOpen(device, kIOHIDOptionsTypeSeizeDevice)` seizes each interface.
   `IOHIDDeviceRegisterInputValueCallback` delivers X, Y and tip switch values, parsed by macOS from the report descriptor.
   Dashledge (`dgruhin-hrizn/dashledge`, MIT, `src-tauri/src/touch.rs`) uses the same calls through a hand-written `extern` block. Use it as reference.
2. The `hidapi` crate. It seizes by default on macOS, but it returns raw report bytes. Shelf would need its own WCH report parser and would have to poll for connects.

### Mouse clicks on the Edge shelf (decided: 1)

1. **Picked.** The `tauri-nspanel` crate (2.1.1). It makes the Edge window a non-activating `NSPanel`, so a mouse click leaves focus where it is.
2. A plain window. A mouse click activates Shelf and takes keyboard focus.

## Design

### Windows

| Label | Shows | Holds |
|---|---|---|
| `shelf_app_state` | Never | Settings, Spotify token session, Web API client, library, sync, track loads, playback, now-playing poller |
| `shelf_popup` | On a tray icon click, under the menu bar of the monitor that holds the tray icon | Shelf view or Spotify connection view; one renderer |
| `shelf_edge` | While the Edge is attached, full screen on the Edge | Shelf view; one renderer |

The current `shelf` window becomes `shelf_popup`. Its behaviour does not change: it hides on blur, on Esc and on a second tray icon click.

### `shelf_app_state`

- It runs the code that `src/main.ts` runs today, except the views.
- It is the only code that creates a `SpotifyAccessTokenSession`.
- It sends state to the shelf windows as Tauri events. A shelf window that starts asks for the current state, and `shelf_app_state` replies with it.
- It answers requests from the shelf windows: play album, play track, load album tracks, sync now, change sort order, connect, disconnect, try demo, change start at login, quit.
- `load_album_tracks` returns stored tracks at once and the remaining tracks later. Over events this becomes a request with an id, one reply with the stored tracks, and a second reply with the remaining tracks or an error.
- The now-playing poller runs while one or more shelf windows is visible. The popup tells `shelf_app_state` when it shows and hides. The Edge shelf counts as visible while the Edge is attached and the Mac's displays are awake.

### Shelf windows

- Each shelf window loads its own cover bitmaps from `$APPDATA/covers/` and keeps its own texture cache. Demo covers are drawn in the window.
- The popup keeps today's behaviour on show: it opens the now-playing album in the middle.
- The Edge shelf moves to the now-playing album when a new album starts to play, unless it was touched in the last 20 seconds. (Builder's call on 30 seconds; the user changed it to 20 seconds on 2026-12-14.)
- The Spotify connection view (Settings) shows only in the popup, because it needs keyboard input. Without a connected account and without demo mode, the Edge shelf shows a line that says to connect in the menu bar.

### The Edge shelf's settings panel

The user decided this layout on 2026-12-07.

- The Edge shelf has no toolbar. The CDs use the full 720 px height.
- A settings icon floats at the top right, over the CDs. A tap on it slides a panel in from the right.
- The panel holds, from top to bottom:
  - the sort order as four choices, with the current one marked
  - the album count and the sync status
  - Refresh
  - Spotify settings, which opens the popup on the main display on the Settings view
  - Quit
- A tap outside the panel, or a swipe to the right on the panel, closes it.
- The panel is HTML, because a native `<select>` menu cannot open from a touch. Touches reach the page as script-created events (`isTrusted: false`), and the native menu follows only the real pointer.
- The popup has the same settings icon and panel, and no toolbar. In the popup, Spotify settings shows the Settings view at once. (User's decision, 2026-12-09: the two shelves should be identical.)

```
┌──────────────────────────────────────────────────────────────────────┐
│                                                            [⚙]        │
│  ▌▌▌▌▌▌▌▌▌▌▌ ┌──────────┐ ▌▌▌▌▌▌▌▌▌▌▌▌▌▌▌▌    ┌───────────────────────┐ │
│  ▌▌▌▌▌▌▌▌▌▌▌ │  open CD │ ▌▌▌▌▌▌▌▌▌▌▌▌▌▌▌▌    │ Sort                  │ │
│  ▌▌▌▌▌▌▌▌▌▌▌ │          │ ▌▌▌▌▌▌▌▌▌▌▌▌▌▌▌▌    │  ● Recently added     │ │
│  ▌▌▌▌▌▌▌▌▌▌▌ └──────────┘ ▌▌▌▌▌▌▌▌▌▌▌▌▌▌▌▌    │  ○ Artist A–Z         │ │
│                                                │  ○ Album A–Z          │ │
│                                                │  ○ Release year       │ │
│                                                │ 1,214 albums          │ │
│                                                │ Synced 07/12 09:14    │ │
│                                                │ [Refresh]             │ │
│                                                │ [Spotify settings…]   │ │
│                                                │ [Quit]                │ │
│                                                └───────────────────────┘ │
└──────────────────────────────────────────────────────────────────────┘
```

### Renderer
- The renderer draws only while something moves: a scroll, momentum, an album opening or spinning, a texture arriving. When everything is still, the ticker stops. This applies to both shelves.

### Finding the Edge and placing `shelf_edge`

- New Rust capability file `xeneon_edge_display_and_window.rs`.
- It finds the Edge as the monitor named `XENEON EDGE`.
- It creates `shelf_edge` as a non-activating panel with `tauri-nspanel`. It sets window level 25 (above the menu bar) and collection behaviour `canJoinAllSpaces | stationary | fullScreenAuxiliary`.
- It places the panel over the full Edge frame.
- It watches for display changes (`NSApplicationDidChangeScreenParametersNotification`). When the Edge appears, it shows and places `shelf_edge`. When the Edge goes, it hides `shelf_edge`. Rust emits `shelf_edge_display_attached` and `shelf_edge_display_detached`.
- It pauses the Edge renderer when the displays sleep and resumes it when they wake. Rust emits `shelf_edge_display_asleep` and `shelf_edge_display_awake`.

### Touch input

- New Rust capability file `xeneon_edge_touchscreen.rs`.
- It runs an `IOHIDManager` on its own thread with its own run loop, matching vendor `0x27C0`, product `0x0859`.
- On a connect, it seizes every interface of the controller. If the result is `kIOReturnNotPermitted`, it reports that Input Monitoring is missing and tries again every few seconds, so touch starts as soon as the user grants it.
- On each touch Down, `xeneon_edge_touchscreen.rs` calls `IOPMAssertionDeclareUserActivity` (`objc2-io-kit`, `pwr_mgt` module). A seized controller sends macOS no pointer events, so without this call a touch does not wake the displays. (Designer's call, 2026-12-07.)
- It tracks one finger: the lowest contact id that is down.
- It sends Down, Move and Up with the position in `shelf_edge` CSS pixels, scaled from the logical range of the X and Y elements.
- It delivers each event to `shelf_edge` only, with `emit_to("shelf_edge", ...)` or `eval`. (Builder's call; measure the latency of `emit_to` first.)
- Without the Input Monitoring permission, Shelf does not seize the controller. The touchscreen then works as it does without Shelf. The Edge shelf shows a line that opens System Settings › Privacy & Security › Input Monitoring.

### Touch gestures in `shelf_edge`

A TypeScript gesture recogniser turns Down, Move and Up into the existing shelf actions.
It is pure: it takes events and a clock, and returns actions, so tests drive it without a webview.

| Touch | Action |
|---|---|
| Tap: movement under about 10 px | A click on the element under the finger |
| Horizontal drag | Moves the shelf with the finger. A flick continues with momentum. |
| Swipe down over a spine or the open album | The same as a scroll down: opens the album, then turns it to the back |
| Swipe up on the back | The same as a scroll up: turns it to the cover |
| Swipe up on the open album's cover | Puts the CD away, as a scroll up in the popup does (user's decision, 2026-12-07) |
| Vertical drag in the track list | Scrolls the list |

A swipe down goes spine → open cover → back, and a swipe up goes back → cover → put away.
In the popup, one more scroll up with no album open hides the popup, as Esc does. On the Edge, that swipe does nothing, because the Edge shelf has no window to hide. (User's decision, 2026-12-09.)
The user tunes the thresholds after testing on the Edge.

### Input Monitoring in dev builds

macOS gives Input Monitoring to the responsible process.
`scripts/sign_and_run_shelf_dev_binary.sh` ends with `exec "$shelf_binary_path"`, so under `pnpm tauri dev` the terminal app is responsible.
A dev-only launcher starts the signed dev binary with `responsibility_spawnattrs_setdisclaim`, so macOS asks for the permission for Shelf.
`sign_and_run_shelf_dev_binary.sh` runs the binary through this launcher. The user approved this private-API launcher on 2026-12-07.

### New crates

- `objc2-io-kit` 0.3.2, for the HID calls.
- `tauri-nspanel` 2.1.1, for the non-activating panel.

The user approved both on 2026-12-07.

### Permissions and configuration

- `src-tauri/capabilities/default.json` lists `shelf_app_state`, `shelf_popup` and `shelf_edge`. Each window gets only the permissions it needs. For example, only `shelf_app_state` needs the keychain commands and `fs` write.
- `xeneon_edge_touchscreen.rs` calls `IOHIDCheckAccess(kIOHIDRequestTypeListenEvent)`, and `IOHIDRequestAccess` when access is unknown. macOS then shows its Input Monitoring prompt once. `objc2-io-kit` provides both functions (`hidsystem` module). Dashledge does the same and has no Input Monitoring usage string in its `Info.plist`.

## Order of work

1. Split `src/main.ts` into `shelf_app_state` and the `shelf_popup` view, with no change in behaviour. Rename the `shelf` window to `shelf_popup`.
2. Make the renderer stop its ticker when nothing moves.
3. Add `shelf_edge`: find the Edge, place the panel, follow connects and disconnects. Mouse input only.
4. Add touch: `xeneon_edge_touchscreen.rs` and the gesture recogniser.

Each step is a working app the user can run.

## Left to the builder

- The event names and payload types of the protocol between `shelf_app_state` and the shelf windows.
- Whether `shelf_app_state` is defined in `tauri.conf.json` or created in Rust at start.
- Whether the HTML entry points are separate files or one `index.html` that branches on the window label.
- The momentum curve and gesture thresholds.
- Delivery of touch events to the webview: `emit_to` or `eval`.
