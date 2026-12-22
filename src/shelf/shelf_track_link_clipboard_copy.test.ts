import { describe, expect, it } from "vitest";
import { ShelfTrackLinkClipboardCopy, TRACK_LINK_COPIED_MARK_DURATION_MS } from "./shelf_track_link_clipboard_copy";

/** A copy whose clipboard writes and timeouts the test controls. */
function create_track_link_clipboard_copy_with_fakes() {
  const written_clipboard_texts: string[] = [];
  const clipboard_write_answers: { resolve: () => void; reject: (write_error: Error) => void }[] = [];
  const copied_mark_changes: boolean[] = [];
  const copy_failures: unknown[] = [];
  const pending_timeouts = new Map<number, { callback: () => void; delay_ms: number }>();
  let next_timeout_handle = 1;
  const track_link_clipboard_copy = new ShelfTrackLinkClipboardCopy({
    write_text_to_clipboard: (clipboard_text) => {
      written_clipboard_texts.push(clipboard_text);
      return new Promise<void>((resolve, reject) => clipboard_write_answers.push({ resolve, reject }));
    },
    on_copied_mark_change: (shows_copied_mark) => copied_mark_changes.push(shows_copied_mark),
    on_copy_failed: (copy_error) => copy_failures.push(copy_error),
    set_timeout: (callback, delay_ms) => {
      const timeout_handle = next_timeout_handle++;
      pending_timeouts.set(timeout_handle, { callback, delay_ms });
      return timeout_handle as unknown as ReturnType<typeof setTimeout>;
    },
    clear_timeout: (timeout_handle) => pending_timeouts.delete(timeout_handle as unknown as number),
  });
  const run_pending_timeouts = () => {
    for (const [timeout_handle, { callback }] of [...pending_timeouts]) {
      pending_timeouts.delete(timeout_handle);
      callback();
    }
  };
  return {
    track_link_clipboard_copy,
    written_clipboard_texts,
    clipboard_write_answers,
    copied_mark_changes,
    copy_failures,
    pending_timeouts,
    run_pending_timeouts,
  };
}

const TRACK_LINK = "https://open.spotify.com/track/t1";
const OTHER_TRACK_LINK = "https://open.spotify.com/track/t2";

describe("ShelfTrackLinkClipboardCopy", () => {
  it("writes_the_link_and_shows_the_copied_mark_for_its_duration", async () => {
    const fakes = create_track_link_clipboard_copy_with_fakes();
    fakes.track_link_clipboard_copy.set_shown_track_link(TRACK_LINK);
    const copy_done = fakes.track_link_clipboard_copy.copy_track_link(TRACK_LINK);
    expect(fakes.written_clipboard_texts).toEqual([TRACK_LINK]);
    expect(fakes.copied_mark_changes).toEqual([]);
    fakes.clipboard_write_answers[0].resolve();
    await copy_done;
    expect(fakes.copied_mark_changes).toEqual([true]);
    expect([...fakes.pending_timeouts.values()].map((pending_timeout) => pending_timeout.delay_ms)).toEqual([
      TRACK_LINK_COPIED_MARK_DURATION_MS,
    ]);
    fakes.run_pending_timeouts();
    expect(fakes.copied_mark_changes).toEqual([true, false]);
    expect(TRACK_LINK_COPIED_MARK_DURATION_MS).toBe(1_500);
  });

  it("starts_the_duration_again_after_a_second_copy", async () => {
    const fakes = create_track_link_clipboard_copy_with_fakes();
    fakes.track_link_clipboard_copy.set_shown_track_link(TRACK_LINK);
    const first_copy_done = fakes.track_link_clipboard_copy.copy_track_link(TRACK_LINK);
    fakes.clipboard_write_answers[0].resolve();
    await first_copy_done;
    const second_copy_done = fakes.track_link_clipboard_copy.copy_track_link(TRACK_LINK);
    fakes.clipboard_write_answers[1].resolve();
    await second_copy_done;
    expect(fakes.pending_timeouts.size).toBe(1);
    expect(fakes.copied_mark_changes).toEqual([true, true]);
    fakes.run_pending_timeouts();
    expect(fakes.copied_mark_changes).toEqual([true, true, false]);
  });

  it("reports_a_failed_write_and_shows_no_copied_mark", async () => {
    const fakes = create_track_link_clipboard_copy_with_fakes();
    fakes.track_link_clipboard_copy.set_shown_track_link(TRACK_LINK);
    const copy_done = fakes.track_link_clipboard_copy.copy_track_link(TRACK_LINK);
    const write_error = new Error("clipboard refused");
    fakes.clipboard_write_answers[0].reject(write_error);
    await copy_done;
    expect(fakes.copy_failures).toEqual([write_error]);
    expect(fakes.copied_mark_changes).toEqual([]);
    expect(fakes.pending_timeouts.size).toBe(0);
  });

  it("removes_the_copied_mark_at_once_when_the_share_icon_hides", async () => {
    const fakes = create_track_link_clipboard_copy_with_fakes();
    fakes.track_link_clipboard_copy.set_shown_track_link(TRACK_LINK);
    const copy_done = fakes.track_link_clipboard_copy.copy_track_link(TRACK_LINK);
    fakes.clipboard_write_answers[0].resolve();
    await copy_done;
    fakes.track_link_clipboard_copy.set_shown_track_link(null);
    expect(fakes.copied_mark_changes).toEqual([true, false]);
    expect(fakes.pending_timeouts.size).toBe(0);
    fakes.track_link_clipboard_copy.set_shown_track_link(null);
    expect(fakes.copied_mark_changes).toEqual([true, false]);
  });

  it("removes_the_copied_mark_at_once_when_the_shown_track_changes", async () => {
    const fakes = create_track_link_clipboard_copy_with_fakes();
    fakes.track_link_clipboard_copy.set_shown_track_link(TRACK_LINK);
    const copy_done = fakes.track_link_clipboard_copy.copy_track_link(TRACK_LINK);
    fakes.clipboard_write_answers[0].resolve();
    await copy_done;
    fakes.track_link_clipboard_copy.set_shown_track_link(TRACK_LINK);
    expect(fakes.copied_mark_changes).toEqual([true]);
    fakes.track_link_clipboard_copy.set_shown_track_link(OTHER_TRACK_LINK);
    expect(fakes.copied_mark_changes).toEqual([true, false]);
    expect(fakes.pending_timeouts.size).toBe(0);
  });

  it("shows_no_copied_mark_for_a_write_that_ends_after_the_share_icon_hid", async () => {
    const fakes = create_track_link_clipboard_copy_with_fakes();
    fakes.track_link_clipboard_copy.set_shown_track_link(TRACK_LINK);
    const copy_done = fakes.track_link_clipboard_copy.copy_track_link(TRACK_LINK);
    fakes.track_link_clipboard_copy.set_shown_track_link(null);
    fakes.clipboard_write_answers[0].resolve();
    await copy_done;
    fakes.track_link_clipboard_copy.set_shown_track_link(TRACK_LINK);
    expect(fakes.copied_mark_changes).toEqual([]);
    expect(fakes.pending_timeouts.size).toBe(0);
  });

  it("shows_no_copied_mark_for_a_write_that_ends_after_the_shown_track_changed", async () => {
    const fakes = create_track_link_clipboard_copy_with_fakes();
    fakes.track_link_clipboard_copy.set_shown_track_link(TRACK_LINK);
    const copy_done = fakes.track_link_clipboard_copy.copy_track_link(TRACK_LINK);
    fakes.track_link_clipboard_copy.set_shown_track_link(OTHER_TRACK_LINK);
    fakes.clipboard_write_answers[0].resolve();
    await copy_done;
    expect(fakes.copied_mark_changes).toEqual([]);
  });

  it("reports_a_failed_write_that_ends_after_the_share_icon_hid", async () => {
    const fakes = create_track_link_clipboard_copy_with_fakes();
    fakes.track_link_clipboard_copy.set_shown_track_link(TRACK_LINK);
    const copy_done = fakes.track_link_clipboard_copy.copy_track_link(TRACK_LINK);
    fakes.track_link_clipboard_copy.set_shown_track_link(null);
    const write_error = new Error("clipboard refused");
    fakes.clipboard_write_answers[0].reject(write_error);
    await copy_done;
    expect(fakes.copy_failures).toEqual([write_error]);
  });
});
