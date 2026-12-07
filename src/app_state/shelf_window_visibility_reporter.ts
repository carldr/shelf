/**
 * Tells `shelf_app_state` whether a shelf window counts as visible for the now-playing poller.
 * The window counts as visible only while it is shown and its shelf view is the view that shows.
 * The reporter sends each change once.
 */
export class ShelfWindowVisibilityReporter {
  private window_shown = false;
  private shelf_view_shown = false;
  private reported_visible = false;

  constructor(private readonly send_shelf_window_visibility: (shelf_window_visible: boolean) => void) {}

  set_window_shown(window_shown: boolean): void {
    this.window_shown = window_shown;
    this.report_change();
  }

  set_shelf_view_shown(shelf_view_shown: boolean): void {
    this.shelf_view_shown = shelf_view_shown;
    this.report_change();
  }

  private report_change(): void {
    const shelf_window_visible = this.window_shown && this.shelf_view_shown;
    if (shelf_window_visible !== this.reported_visible) {
      this.reported_visible = shelf_window_visible;
      this.send_shelf_window_visibility(shelf_window_visible);
    }
  }
}
