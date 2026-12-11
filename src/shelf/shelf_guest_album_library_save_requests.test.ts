import { describe, expect, it } from "vitest";
import { ShelfGuestAlbumLibrarySaveRequests } from "./shelf_guest_album_library_save_requests";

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

  it("a_succeeded_save_is_forgotten_when_another_album_settles_but_a_pending_save_stays", async () => {
    const fakes = create_save_requests_with_fake_answers();
    fakes.save_requests.request_save("saved_guest", fakes.send_save_guest_album_request);
    fakes.sent_save_request_answers[0](true);
    await settle_promises();
    fakes.save_requests.request_save("pending_guest", fakes.send_save_guest_album_request);
    fakes.save_requests.forget_succeeded_saves_of_other_albums("saved_guest");
    expect(fakes.save_requests.is_save_requested("saved_guest")).toBe(true);
    fakes.save_requests.forget_succeeded_saves_of_other_albums("other_album");
    expect(fakes.save_requests.is_save_requested("saved_guest")).toBe(false);
    expect(fakes.save_requests.is_save_requested("pending_guest")).toBe(true);
  });
});
