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
  /** The timeouts that did not run or clear yet. */
  const pending_timeouts = new Map<number, { callback: () => void; delay_ms: number }>();
  let next_timeout_handle = 1;
  const save_requests = new ShelfGuestAlbumLibrarySaveRequests({
    on_save_requests_change: () => (save_requests_change_count += 1),
    set_timeout: (callback, delay_ms) => {
      const timeout_handle = next_timeout_handle++;
      pending_timeouts.set(timeout_handle, { callback, delay_ms });
      return timeout_handle as unknown as ReturnType<typeof setTimeout>;
    },
    clear_timeout: (timeout_handle) => pending_timeouts.delete(timeout_handle as unknown as number),
  });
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
    pending_timeouts,
    /** Runs every pending timeout once. */
    run_pending_timeouts: () => {
      const timeouts_to_run = [...pending_timeouts.values()];
      pending_timeouts.clear();
      timeouts_to_run.forEach((pending_timeout) => pending_timeout.callback());
    },
  };
}

async function settle_promises(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    await Promise.resolve();
  }
}

describe("ShelfGuestAlbumLibrarySaveRequests", () => {
  it("a_save_request_shows_the_spinner_until_the_answer_and_a_success_hides_the_plus", async () => {
    const fakes = create_save_requests_with_fake_answers();
    fakes.save_requests.request_save("guest", fakes.send_save_guest_album_request);
    expect(fakes.save_requests.is_save_pending("guest")).toBe(true);
    expect(fakes.save_requests.is_save_succeeded("guest")).toBe(false);
    expect(fakes.save_requests_change_count()).toBe(1);
    fakes.sent_save_request_answers[0](true);
    await settle_promises();
    expect(fakes.save_requests.is_save_pending("guest")).toBe(false);
    expect(fakes.save_requests.is_save_succeeded("guest")).toBe(true);
    expect(fakes.save_requests_change_count()).toBe(2);
  });

  it("a_refused_save_shows_the_plus_again", async () => {
    const fakes = create_save_requests_with_fake_answers();
    fakes.save_requests.request_save("guest", fakes.send_save_guest_album_request);
    fakes.sent_save_request_answers[0](false);
    await settle_promises();
    expect(fakes.save_requests.is_save_pending("guest")).toBe(false);
    expect(fakes.save_requests.is_save_succeeded("guest")).toBe(false);
    expect(fakes.save_requests_change_count()).toBe(2);
  });

  it("a_request_that_fails_to_reach_the_owner_shows_the_plus_again", async () => {
    const fakes = create_save_requests_with_fake_answers();
    fakes.save_requests.request_save("guest", fakes.send_save_guest_album_request);
    fakes.sent_save_request_failures[0](new Error("The reply did not arrive."));
    await settle_promises();
    expect(fakes.save_requests.is_save_pending("guest")).toBe(false);
    expect(fakes.save_requests.is_save_succeeded("guest")).toBe(false);
  });

  it("a_second_tap_while_the_spinner_shows_sends_nothing", () => {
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
    expect(fakes.save_requests.is_save_succeeded("album_a")).toBe(true);
    // The sync made album a a library album, and it stays the settled open album.
    fakes.save_requests.forget_succeeded_saves_that_shown_albums_confirm([create_library_album("album_a")]);
    expect(fakes.save_requests.is_save_succeeded("album_a")).toBe(false);
    // The user removed album a in Spotify, and a later sync made it an unsaved guest again.
    const unsaved_guest_album_a = create_guest_album("album_a", false);
    fakes.save_requests.forget_succeeded_saves_that_shown_albums_confirm([unsaved_guest_album_a]);
    expect(
      shows_add_album_to_library_button(
        unsaved_guest_album_a,
        false,
        fakes.save_requests.is_save_succeeded(unsaved_guest_album_a.spotify_album_id),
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
    expect(fakes.save_requests.is_save_succeeded("album_a")).toBe(false);
    expect(fakes.save_requests.is_save_succeeded("album_b")).toBe(false);
  });

  it("a_pending_save_stays_whatever_the_shown_albums_are", () => {
    const fakes = create_save_requests_with_fake_answers();
    fakes.save_requests.request_save("album_a", fakes.send_save_guest_album_request);
    fakes.save_requests.forget_succeeded_saves_that_shown_albums_confirm([create_library_album("album_a")]);
    expect(fakes.save_requests.is_save_pending("album_a")).toBe(true);
  });

  it("a_spinner_without_an_answer_shows_the_plus_again_after_30_seconds_and_ignores_a_late_answer", async () => {
    const fakes = create_save_requests_with_fake_answers();
    fakes.save_requests.request_save("guest", fakes.send_save_guest_album_request);
    expect([...fakes.pending_timeouts.values()].map((pending_timeout) => pending_timeout.delay_ms)).toEqual([30_000]);
    fakes.run_pending_timeouts();
    expect(fakes.save_requests.is_save_pending("guest")).toBe(false);
    expect(fakes.save_requests_change_count()).toBe(2);
    fakes.sent_save_request_answers[0](true);
    await settle_promises();
    expect(fakes.save_requests.is_save_pending("guest")).toBe(false);
    expect(fakes.save_requests.is_save_succeeded("guest")).toBe(false);
    expect(fakes.save_requests_change_count()).toBe(2);
  });

  it("an_answer_within_30_seconds_clears_the_limit", async () => {
    const fakes = create_save_requests_with_fake_answers();
    fakes.save_requests.request_save("guest", fakes.send_save_guest_album_request);
    fakes.sent_save_request_answers[0](true);
    await settle_promises();
    expect(fakes.pending_timeouts.size).toBe(0);
  });
});
