import { describe, expect, it } from "vitest";
import { ShelfWindowVisibilityReporter } from "./shelf_window_visibility_reporter";

function create_reporter_with_fake() {
  const sent_visibilities: boolean[] = [];
  const reporter = new ShelfWindowVisibilityReporter((shelf_window_visible) => sent_visibilities.push(shelf_window_visible));
  return { reporter, sent_visibilities };
}

describe("ShelfWindowVisibilityReporter", () => {
  it("reports_visible_only_while_the_window_and_its_shelf_view_both_show", () => {
    const { reporter, sent_visibilities } = create_reporter_with_fake();
    reporter.set_shelf_view_shown(true);
    expect(sent_visibilities).toEqual([]);
    reporter.set_window_shown(true);
    expect(sent_visibilities).toEqual([true]);
    reporter.set_shelf_view_shown(false);
    expect(sent_visibilities).toEqual([true, false]);
    reporter.set_shelf_view_shown(true);
    reporter.set_window_shown(false);
    expect(sent_visibilities).toEqual([true, false, true, false]);
  });

  it("does_not_report_while_settings_show_in_a_shown_window", () => {
    const { reporter, sent_visibilities } = create_reporter_with_fake();
    reporter.set_shelf_view_shown(false);
    reporter.set_window_shown(true);
    reporter.set_window_shown(false);
    expect(sent_visibilities).toEqual([]);
  });

  it("reports_each_change_once", () => {
    const { reporter, sent_visibilities } = create_reporter_with_fake();
    reporter.set_shelf_view_shown(true);
    reporter.set_window_shown(true);
    reporter.set_shelf_view_shown(true);
    reporter.set_window_shown(true);
    expect(sent_visibilities).toEqual([true]);
  });
});
