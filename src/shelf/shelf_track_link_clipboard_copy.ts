/** After a copy, the share icon shows the copied mark this long, then the share glyph again. */
export const TRACK_LINK_COPIED_MARK_DURATION_MS = 1_500;

export interface ShelfTrackLinkClipboardCopyOptions {
  /** Writes the text to the clipboard from this window. Rejects when the write fails. */
  write_text_to_clipboard: (clipboard_text: string) => Promise<void>;
  /** Receives true when the share icon must show the copied mark, and false when it must show the share glyph again. */
  on_copied_mark_change: (shows_copied_mark: boolean) => void;
  /** Receives the error of a failed write. */
  on_copy_failed: (copy_error: unknown) => void;
  set_timeout: (callback: () => void, delay_ms: number) => ReturnType<typeof setTimeout>;
  clear_timeout: (timeout_handle: ReturnType<typeof setTimeout>) => void;
}

/**
 * Copies the link to the current track after a tap on the share icon. After a write, the icon shows the copied mark
 * for `TRACK_LINK_COPIED_MARK_DURATION_MS`. A second copy in that time starts the duration again.
 */
export class ShelfTrackLinkClipboardCopy {
  private copied_mark_timer: ReturnType<typeof setTimeout> | null = null;
  /** The link that the shown copied mark is for, or null while the share glyph shows. */
  private copied_mark_track_link: string | null = null;
  /** The link of the track that the share icon copies now, or null while the icon hides. */
  private shown_track_link: string | null = null;

  constructor(private readonly options: ShelfTrackLinkClipboardCopyOptions) {}

  /**
   * Writes `track_link` to the clipboard. Resolves when the write has succeeded or failed.
   * When the icon hid or shows another track before the write ends, a successful write shows no copied mark.
   */
  async copy_track_link(track_link: string): Promise<void> {
    try {
      await this.options.write_text_to_clipboard(track_link);
    } catch (copy_error) {
      this.options.on_copy_failed(copy_error);
      return;
    }
    if (this.shown_track_link !== track_link) {
      return;
    }
    this.clear_copied_mark_timer();
    this.copied_mark_track_link = track_link;
    this.options.on_copied_mark_change(true);
    this.copied_mark_timer = this.options.set_timeout(() => {
      this.copied_mark_timer = null;
      this.copied_mark_track_link = null;
      this.options.on_copied_mark_change(false);
    }, TRACK_LINK_COPIED_MARK_DURATION_MS);
  }

  /**
   * Receives the link of the track that the share icon copies now, or null while the icon hides.
   * When the copied mark is for another link, the share glyph shows again at once.
   */
  set_shown_track_link(shown_track_link: string | null): void {
    this.shown_track_link = shown_track_link;
    if (this.copied_mark_track_link !== null && this.copied_mark_track_link !== shown_track_link) {
      this.remove_copied_mark();
    }
  }

  private remove_copied_mark(): void {
    this.clear_copied_mark_timer();
    this.copied_mark_track_link = null;
    this.options.on_copied_mark_change(false);
  }

  private clear_copied_mark_timer(): void {
    if (this.copied_mark_timer !== null) {
      this.options.clear_timeout(this.copied_mark_timer);
      this.copied_mark_timer = null;
    }
  }
}
