# Now-playing strip and guest album: design

## Intent

Both shelves, the popup and the XENEON EDGE, should show what Spotify plays, even when the album is not in the user's library.
While the playing album is open in the middle of a shelf, the album's cover shows the track, its progress, a heart to like or unlike it, and playback buttons.
The user decided every behaviour in this document on 2026-12-07 and 2026-12-08, except where a line says "designer's call".

## Goals

- Both shelves behave the same way. The follow rule that the Edge shelf has now applies to the popup too.
- When the playing album is not in the library, a guest CD for that album appears in the middle of the album list, and the shelf scrolls to it.
- While the playing album is open in the middle, the bottom third of its cover shows the now-playing strip: track name, artists, a progress bar, a heart, and the playback buttons.
- A long track name scrolls sideways.
- A tap on the heart likes or unlikes the track in Spotify.
- The strip's buttons skip to the previous track, pause or play, and skip to the next track. A tap on the current album does nothing. A tap on any other album plays it, as now.

## Non-goals

- Adding a guest album to the library.
- Volume or seek controls.

## Anti-goals

- The strip makes the shelf renderer draw frames while nothing on the shelf moves.
- A tap on the playing album restarts it from track 1.
- The heart shows a liked state that differs from Spotify's.

## Behaviour

### Following and browsing (both shelves)

The Edge shelf had this rule before this feature. `src/shelf/shelf_now_playing_follow.ts` holds it now, and both shelves use it.

- **Following:** when a track of another album starts to play, the shelf scrolls to that album and opens it. A pause, or a pause and a resume of the same album, does not move the shelf.
- **Browsing:** a browse interaction starts browsing. "Decisions after review" lists them. Album changes do not move the shelf.
- **Return:** 20 seconds after the last browse interaction, the shelf closes the settings panel, puts back a turned album, scrolls to the current album, playing or paused, and follows again. (20 s: user's decision, 2026-12-14; it was 30 s.) Without a current track it scrolls to the album of the resumable paused track. Without both, it stays where it is and follows again.
- **Popup opening:** opening the popup jumps to the current album, as now, and starts following. Without a current track it jumps to the album of the resumable paused track. While the popup is hidden, its shelf moves to the same album at once.
- **Edge start:** the Edge shelf opens the current album at start, as now, and follows. Without a current track it opens the album of the resumable paused track.

### The guest CD

- **When:** the album of the current track, playing or paused, is not in the library.
- **Where:** in the middle of the album list, at index `floor(album_count / 2)` of the sorted library. The neighbours depend on the sort order. While following, the shelf scrolls to the guest CD, as to any album.
- **What it shows:** a jewel case like the others. Its spine carries the album name and artist, and the colour sampled from its cover. A round "+" mark at the top right of the open cover shows that the album is not in the library. It has the style of the settings icon. The spine has no mark. (User's decision, 2026-12-11.)
- **Cover:** the insert shows a neutral colour until the cover arrives. The cover then fades in, as full covers do now.
- **Change:** when the current album becomes a library album, the guest leaves the list, and a following shelf scrolls to the library album. When the current album becomes another guest album, the new guest takes the same place. Its cover shows dark grey at once, and the new cover fades in over the grey when it loads, so the old guest's cover never shows under the new track. (User's request, 2026-12-10.)
- **No track:** the guest leaves the list. The guest stays while it is the album of the resumable paused track, so ▶ on its strip can resume that track. It leaves when another track plays or the resumable paused track clears.
- **While browsing:** the guest joins or leaves the list, and the albums after it move one place, but the shelf view stays on the album it shows.
- **The back:** a swipe down turns the guest to its track list, as for library albums. Shelf reads its tracks from Spotify.
- **The "+" adds the album.** The "+" on the open cover is a button with the label "Add the album to your library". A tap on it sends `save_guest_album` to `shelf_app_state`, which sends `PUT /me/library?uris=spotify:album:<id>` through the same rate-limit gate as every request. In the window that was tapped, the "+" shows a spinner in the same circle until the answer, and ignores taps meanwhile. On success, `shelf_app_state` marks the guest as saved, so both shelves hide the "+", and puts the album in its place as "Adding a saved guest album to the library" describes. On failure, or without an answer within 30 s, the "+" shows again, and the shelf shows "Spotify could not add the album to your library." or the rate-limit text. A tap on the "+" is no browse interaction and does not change following. During a rate-limit block, the "+" is blocked like the rest of the shelf. (User's decision, 2026-12-11.)
- **A tap** on the guest CD does nothing while the guest is the current album or the album of the resumable paused track, as for any album. The strip's buttons pause and play it.

### The now-playing strip

The shelf shows the now-playing strip when the strip's album is open in the middle and settled, while the shelf follows and while the user browses. The strip's album is the current album, or else the album of the resumable paused track. The strip hides while the shelf scrolls, and when the album turns to its back.

```
┌──────────────────────────────┐
│                              │
│            cover             │  two thirds
│                              │
├──────────────────────────────┤
│ Track name that is long… ♥   │
│ Artist, Artist               │  one third
│ ━━━━━━━━━━━━━━━──────────    │
│ 1:42     ⏮  ⏸  ⏭      3:58   │
└──────────────────────────────┘
```

- **Size:** the bottom third of the cover: about 235 px on the Edge and about 210 px in the popup. The type is large enough to read across a desk. The exact layout is the designer's call.
- **Track name:** one line. A name wider than the strip scrolls sideways in a loop, with a pause at each end.
- **Artists:** one line, separated by commas, cut with an ellipsis.
- **Progress bar:** the elapsed time and the duration. It moves smoothly between polls. While the track is paused, the bar stands still and play-pause shows ▶.
- **Heart:** filled when the track is in the user's Liked Songs, empty when not. A tap sends the change to Spotify, and the heart shows a spinner at its own size and colour until Spotify answers. It ignores taps meanwhile. When Spotify accepts, the heart shows the new state. If Spotify refuses, the heart shows its state from before the tap, and the shelf shows the error message. Without an answer within 30 s, the heart shows its state from before the tap. When the track changes, the heart shows the new track's state. (User's decision, 2026-12-11.)

### Playback buttons, and a tap on the playing album

This section replaces the first design, in which a tap on the playing album paused it. (User's decision, 2026-12-08.)

- **Buttons:** the strip shows previous track ⏮, play-pause and next track ⏭ between the elapsed time and the duration. Each button is a touch target of at least 66 px, in the strip's label colour.
- **Previous and next** send `POST /me/player/previous` and `POST /me/player/next`. When the current track has played for more than 5 seconds, previous sends `PUT /me/player/seek?position_ms=0` and restarts the track, as the Spotify app does. (User's decision, 2026-12-09.)
- **Play-pause** shows ⏸ while the track plays and ▶ while it is paused. It sends `PUT /me/player/pause`, or `PUT /me/player/play` with no body. When the resume answers 404, Shelf plays the album of the resumable paused track from that track and position, which starts Spotify.
- **Play-pause changes at once.** In the window that was tapped, a tap flips the glyph, its title and its label at once. The progress bar stops on a pause, and continues from the same place on a resume. The window keeps a provisional strip state with the opposite play state, and the progress at the tap. The poll 1 s later broadcasts Spotify's state, also when the poll finds no change, and that broadcast replaces the provisional state. When Spotify refuses, the poll at once broadcasts Spotify's state. When the request fails, the window message drops the provisional state, so the glyph and the bar show their state from before the tap, and the shelf shows the error message. The resume that plays the album after a 404 shows the playing state the same way. The heart, the "+" and previous and next do not change. (User's decision, 2026-12-14.)
- **Without a current track,** for example after Spotify quits, the strip shows the resumable paused track, paused, with the same visibility rules. The shelves open its album and return to it. So ▶ stays available to resume it.
- Each button polls now-playing 1 s after its command. A tap on a button keeps the shelf following.
- A tap on the cover of the current album, playing or paused, or of the resumable paused album, does nothing. It never starts the album again. A tap on an album that a tap just played does nothing too, until the poll reads the player.
- Taps on other albums play them from track 1, as now.

### Sharing the track

- **The share icon copies a link.** A round icon on the open cover copies `https://open.spotify.com/track/<id>` of the strip's track, playing or paused, to the clipboard. The id comes from the track's `spotify_track_uri`. The icon has the style of the "+", with a box and an up arrow, and the label "Copy a link to the track". (User's decision, 2026-12-22.)
- **Where it shows.** It sits 8 px in from the top right of the cover. While the "+" shows, it sits 8 px to the left of the "+". It shows only on the strip's album while that album is the settled open album, so the link matches the track on the strip. It hides while the album turns or shows its back, as the spin button does. It also hides for a track without a Spotify track link, such as a local file or a podcast episode. (User's decision, 2026-12-22.)
- **A tap.** The window that was tapped writes the link through the clipboard plugin. The icon then shows a tick and the label "Link copied" for 1.5 s, and then the share glyph and its label again. When the strip's track changes or the icon hides, the tick goes at once. A write that ends after that shows no tick. When the write fails, the shelf shows "Shelf could not copy the link." A tap is no browse interaction and does not change following. During a rate-limit block, the icon is blocked like the rest of the shelf. A scroll over the icon acts as a scroll over the cover, as on the "+". (User's decision, 2026-12-22.)

### Decisions after review (2026-12-08)

- **What starts browsing.** A scroll, a drag, a swipe, or a tap on a spine starts browsing. A tap on the heart, a tap on a playback button, and a tap on an open album that plays it keep the shelf following. After a tap that plays an album, the shelf follows that album. (User's decision.)
- **The strip appears at once on a tap that plays an album.** It shows the album's first track at 0:00, and the poll 1 s later corrects it. (Designer's call.)
- **The liked state follows Spotify.** Shelf checks whether the track is in Liked Songs once when a new track starts to play, and again every 30 s while it plays, counted from the last check. It never checks while nothing plays or the track is paused; the heart then keeps its last state. A pause, a resume or a seek of the same track within 30 s of the last check does not check again. A resume 30 s or more after the last check checks at once. A like or an unlike in Shelf sets the heart from Spotify's answer at once. So a like made in another app reaches the heart within 35 s. (User's decision, 2026-12-09.)
- **Resume without a device.** When a resume fails because Spotify has no active device, Shelf starts Spotify on this Mac and plays the same track from the same position, as play does now. (User approved.)
- **An album saved since the last sync.** When a guest appears, `shelf_app_state` checks with `GET /me/library/contains` whether the user saved the album. If the user did, the guest shows without the "not in library" mark, and `shelf_app_state` puts the album in its place as "Adding a saved guest album to the library" describes. (User approved. Changed by the user's decision, 2026-12-11.)
- **Adding a saved guest album to the library.** `shelf_app_state` reads only the first page of `GET /me/albums`, with one request, through the rate-limit gate. Spotify lists the most recently added albums first. When the page holds the album, Shelf adds that album record to `albums.json`, with Spotify's `added_at` and its first tracks, as a full sync stores it. The time of the last sync does not change. Both shelves get the library without the sync spinner, and the open CD stays open in the middle while the albums around it change to those of its sorted place. When the page does not hold the album, a full sync runs. After a 429 or another error, the guest stays saved without the "+", and the next sync adds the album. This replaces a full sync, which sent about 30 requests for 300 albums at once. (User's decision, 2026-12-11.)
- **The strip shows while the user browses.** The strip shows on its album whenever that album is the settled open album, while the shelf follows and while the user browses. Browsing still stops the shelf from moving by itself, and the shelf still returns to the current album 20 s after the last browse interaction. Only the strip's visibility changed. (User's decision, 2026-12-08.)
- **The guest joins at once.** The guest CD joins the list as soon as its track starts, with a neutral insert and spine. Its cover and spine colour fade in when the cover cache has them. So a following shelf can scroll to the guest at once. (Designer's call.)
- **The popup has the Edge's settings panel.** The popup has no toolbar. It has the same settings icon and panel as the Edge, so a click on the icon or in the panel starts browsing in both shelves, and the return closes the panel in both. (User's decision, 2026-12-09.)
- **The green bar marks only a closed spine.** The green bar on the ledge hides while the playing album opens, is open, or closes, because the strip marks the open album. It stays under the playing album's closed spine, so the user can find it while browsing. (User's request, 2026-12-09; the closed-spine rule is the controller's call.)

## Constraints

- **Spotify permission:** liking needs the `user-library-modify` scope. Shelf asks for `user-library-read`, `user-read-playback-state` and `user-modify-playback-state` now. Existing sign-ins lack the new scope, so the user reconnects Spotify once. Until then a tap on the heart shows "Reconnect Spotify in Settings to like tracks."
- **Spotify endpoints:** Spotify's February 2026 migration replaced `PUT /me/tracks` and `GET /me/tracks/contains` with `PUT /me/library`, `DELETE /me/library` and `GET /me/library/contains`, which take Spotify URIs. Use the new endpoints.
- **Player data:** `GET /me/player` returns the track's name, artists, duration and the progress at the time of the reply, and the album's id, name, artists, images, release date and total tracks. Pause is `PUT /me/player/pause`; resume is `PUT /me/player/play` with no body.
- **Poll:** the now-playing poll runs every 5 s while a shelf shows. A like, an unlike, a pause, a resume, a skip or a play polls once 1 s later, as play does now. The poll after a pause, a resume, a skip or a play broadcasts the now-playing state, also when it finds no change. (User's decision, 2026-12-14.)
- **Renderer:** the shelf renderer draws only when something on the shelf moves. Nothing in this feature may keep it drawing.
- **One app state:** `shelf_app_state` owns all Spotify calls. The shelf windows send requests and receive broadcasts.

## Approaches (designer's calls; the user left the implementation to the designer)

### Where the guest CD lives

1. **Picked.** The guest is an album record with a guest flag inside the album list the renderer draws. Opening, scrolling, hit-testing, the spin layer, the green bar and tap-to-play all work unchanged. When the guest joins or leaves, the list changes as it does after a sync, and the view keeps its centre album by id.
2. A separate object outside the list, with a gap in the layout. Every part of the shelf would need a special case.

### How the strip is drawn

1. **Picked.** An HTML layer over the settled open cover, placed the way the spin layer is placed. The scrolling name and the progress bar are CSS animations, so they cost the shelf renderer no frames. The heart is a button, so a touch reaches it through the existing tap path.
2. Pixi. Scrolling text and a moving bar would make the renderer draw every frame while music plays.

### Guest covers

1. **Picked.** The owner puts the guest cover through the existing cover cache: download, then the Rust thumbnail and colour sampling. The guest then loads like any library cover and gets a sampled spine colour.
2. Loading the image straight into each window. Each window would download it, and the spine would have no sampled colour.

## Design

### `shelf_app_state`

- The now-playing broadcast carries, besides today's ids and play state:
  - the track name, the artist names, the duration, and the progress with the time it was read;
  - whether the track is in Liked Songs, or unknown until checked;
  - for a guest album, a `SavedAlbum`-shaped record built from the player's album, with a guest flag and whether the user saved it in Spotify. A second broadcast adds the cached cover and the sampled colour.
- On a track change, `shelf_app_state` checks Liked Songs with `GET /me/library/contains` and broadcasts the answer.
- New requests: `like_track`, `unlike_track`, `pause_playback`, `resume_playback`, `skip_to_next_track`, `skip_to_previous_track`.
- When the current album is not in the library, `shelf_app_state` broadcasts the guest record at once, then caches the guest cover and broadcasts the record again with the cover and colour.
- Add `user-library-modify` to the requested scopes.

### Shelf windows

- `src/shelf/shelf_edge_now_playing_follow.ts` becomes `src/shelf/shelf_now_playing_follow.ts`, with `ShelfNowPlayingAlbumFollower` and `ShelfNowPlayingFollowController`. Both entries use `ShelfNowPlayingFollowController`, which holds the return timer. The popup's show handler starts following.
- `ShelfWindowAppState` inserts the guest record into the sorted list at `floor(album_count / 2)` before it calls `show_albums`, and removes it when the broadcast has none.
- `ShelfView` gains `show_now_playing_strip(now_playing_strip_state | null)`. The window passes the strip state while the shelf follows and while the user browses. The view shows the strip only over the settled open album of the strip state, while that album shows its cover.
- The strip is a new view file, `src/views/shelf_now_playing_strip.ts`, mounted over the canvas like the spin layer. `frontend-design` sets the strip's look.
- The canvas click path: a click on the open album does nothing when that album is the album of the current track, of the resumable paused track, or of the provisional strip. Other albums keep `play_album`. The strip's buttons send `skip_to_previous_track`, `pause_playback` or `resume_playback`, and `skip_to_next_track`.

### Order of work

1. Move the follow rule to a shared module and use it in the popup.
2. Extend the now-playing broadcast with track details, progress and Liked Songs state, and add the like, unlike, pause and resume requests and the scope.
3. Pause and resume. The first design used a tap on the playing album. The strip's playback buttons, with the two skip requests, replaced it.
4. The now-playing strip.
5. The guest CD.

Each step is a working app the user can run.

## Left to the builder

- Event payload names and types.
- The guest mark's look, the strip's layout and type sizes, and the scroll speed of long names (with `frontend-design`).
- How the view keeps its centre album when the guest joins or leaves.
- Where the guest cover file sits in `covers/`.
