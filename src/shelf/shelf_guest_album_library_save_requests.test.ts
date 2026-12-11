import { describe, expect, it } from "vitest";
import type { GuestAlbum } from "../library/guest_album";
import type { SavedAlbum } from "../library/saved_album";
import { shows_add_album_to_library_button } from "./shelf_add_album_to_library_button_visibility";
import { ShelfGuestAlbumLibrarySaveRequests } from "./shelf_guest_album_library_save_requests";

function create_library_album(spotify_album_id: string): SavedAlbum {
  return {
    spotify_album_id,
    spotify_album_uri: `spotify:album:${spotify_album_id}`,
    album_name: `Album ${spotify_album_id}`,
    artist_names: "Artist",
    release_year: 2000,
    added_at: "2024-01-01T00:00:00Z",
    cover_image_url: null,
    cover_dominant_colour: null,
    album_tracks: null,
    album_track_count: null,
  };
}

function create_guest_album(spotify_album_id: string, saved_in_spotify_library_since_sync: boolean | null): GuestAlbum {
  return {
    ...create_library_album(spotify_album_id),
    added_at: "",
    is_guest_album: true,
    guest_cover_cached: true,
    saved_in_spotify_library_since_sync,
  };
}

/** A save request whose answer the test gives with `answer_save_request`. */
function create_save_requests_with_fake_answers() {
  let save_requests_change_count = 0;
  const sent_save_request_answers: ((album_saved: boolean) => void)[] = [];
  const sent_save_request_failures: ((request_error: Error) => void)[] = [];
  const save_requests = new ShelfGuestAlbumLibrarySaveRequests(() => (save_requests_change_count += 1));
  const send_save_guest_album_request = () =>
    new Promise<boolean>((resolve, reject) => {
      sent_save_request_answers.push(resolve);
      sent_save_request_failures.push(reject);
    });
  return {
    save_requests,
    send_save_guest_album_request,
    sent_save_request_answers,
    sent_save_request_failures,
    save_requests_change_count: () => save_requests_change_count,
  };
}

async function settle_promises(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    await Promise.resolve();
  }
}

describe("ShelfGuestAlbumLibrarySaveRequests", () => {
  it("a_save_request_hides_the_plus_at_once_and_a_success_keeps_it_hidden", async () => {
    const fakes = create_save_requests_with_fake_answers();
    fakes.save_requests.request_save("guest", fakes.send_save_guest_album_request);
    expect(fakes.save_requests.is_save_requested("guest")).toBe(true);
    expect(fakes.save_requests_change_count()).toBe(1);
    fakes.sent_save_request_answers[0](true);
    await settle_promises();
    expect(fakes.save_requests.is_save_requested("guest")).toBe(true);
    expect(fakes.save_requests_change_count()).toBe(1);
  });

  it("a_refused_save_shows_the_plus_again", async () => {
    const fakes = create_save_requests_with_fake_answers();
    fakes.save_requests.request_save("guest", fakes.send_save_guest_album_request);
    fakes.sent_save_request_answers[0](false);
    await settle_promises();
    expect(fakes.save_requests.is_save_requested("guest")).toBe(false);
    expect(fakes.save_requests_change_count()).toBe(2);
  });

  it("a_request_that_fails_to_reach_the_owner_shows_the_plus_again", async () => {
    const fakes = create_save_requests_with_fake_answers();
    fakes.save_requests.request_save("guest", fakes.send_save_guest_album_request);
    fakes.sent_save_request_failures[0](new Error("The reply did not arrive."));
    await settle_promises();
    expect(fakes.save_requests.is_save_requested("guest")).toBe(false);
  });

  it("a_second_tap_while_the_save_is_pending_sends_nothing", () => {
    const fakes = create_save_requests_with_fake_answers();
    fakes.save_requests.request_save("guest", fakes.send_save_guest_album_request);
    fakes.save_requests.request_save("guest", fakes.send_save_guest_album_request);
    expect(fakes.sent_save_request_answers).toHaveLength(1);
  });

  it("a_succeeded_save_ends_when_the_shown_albums_confirm_it_so_a_later_unsaved_guest_shows_the_plus", async () => {
    const fakes = create_save_requests_with_fake_answers();
    fakes.save_requests.request_save("album_a", fakes.send_save_guest_album_request);
    fakes.sent_save_request_answers[0](true);
    await settle_promises();
    // The reply came before the broadcast: the shown guest is not saved yet, so the "+" stays hidden.
    fakes.save_requests.forget_succeeded_saves_that_shown_albums_confirm([create_guest_album("album_a", null)]);
    expect(fakes.save_requests.is_save_requested("album_a")).toBe(true);
    // The sync made album a a library album, and it stays the settled open album.
    fakes.save_requests.forget_succeeded_saves_that_shown_albums_confirm([create_library_album("album_a")]);
    expect(fakes.save_requests.is_save_requested("album_a")).toBe(false);
    // The user removed album a in Spotify, and a later sync made it an unsaved guest again.
    const unsaved_guest_album_a = create_guest_album("album_a", false);
    fakes.save_requests.forget_succeeded_saves_that_shown_albums_confirm([unsaved_guest_album_a]);
    expect(
      shows_add_album_to_library_button(
        unsaved_guest_album_a,
        false,
        fakes.save_requests.is_save_requested(unsaved_guest_album_a.spotify_album_id),
      ),
    ).toBe(true);
  });

  it("a_shown_guest_marked_saved_or_a_guest_that_left_the_shown_albums_ends_a_succeeded_save", async () => {
    const fakes = create_save_requests_with_fake_answers();
    fakes.save_requests.request_save("album_a", fakes.send_save_guest_album_request);
    fakes.save_requests.request_save("album_b", fakes.send_save_guest_album_request);
    fakes.sent_save_request_answers[0](true);
    fakes.sent_save_request_answers[1](true);
    await settle_promises();
    fakes.save_requests.forget_succeeded_saves_that_shown_albums_confirm([create_guest_album("album_a", true)]);
    expect(fakes.save_requests.is_save_requested("album_a")).toBe(false);
    expect(fakes.save_requests.is_save_requested("album_b")).toBe(false);
  });

  it("a_pending_save_stays_whatever_the_shown_albums_are", () => {
    const fakes = create_save_requests_with_fake_answers();
    fakes.save_requests.request_save("album_a", fakes.send_save_guest_album_request);
    fakes.save_requests.forget_succeeded_saves_that_shown_albums_confirm([create_library_album("album_a")]);
    expect(fakes.save_requests.is_save_requested("album_a")).toBe(true);
  });
});
