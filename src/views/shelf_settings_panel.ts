import { SAVED_ALBUM_SORT_ORDER_LABELS, type SavedAlbumSortOrder } from "../library/saved_album_sort_order";
import { create_shelf_round_icon_button } from "./shelf_round_icon";

/** A drag to the right on the open panel closes it when it moves farther than this. */
export const SHELF_SETTINGS_PANEL_SWIPE_TO_CLOSE_DISTANCE_PX = 40;

export interface ShelfSettingsPanelOptions {
  saved_album_sort_order: SavedAlbumSortOrder;
  on_sort_order_change: (saved_album_sort_order: SavedAlbumSortOrder) => void;
  on_refresh_library: () => void;
  /** Shows the Settings view: in the popup at once, and from the Edge in the popup on the main display. */
  on_open_spotify_settings: () => void;
  on_quit: () => void;
  /** Receives each click on the settings icon, in the panel or on the layer that closes it. */
  on_settings_panel_interaction: () => void;
}

/** What a horizontal drag from a point on the shelf view moves. */
export type ShelfHorizontalDragTarget = "shelf" | "shelf_settings_panel" | "nothing";

export interface ShelfSettingsPanel {
  /** Marks the sort order that the library uses, also after a change in the other shelf. */
  show_sort_order(saved_album_sort_order: SavedAlbumSortOrder): void;
  show_album_count(album_count: number): void;
  show_sync_status(sync_status_text: string): void;
  /** Disables the sort choices and Refresh while a sync runs, because the library changes under them. */
  set_sync_in_progress(sync_in_progress: boolean): void;
  close(): void;
  /**
   * The settings icon, the open panel and the layer that closes it take a horizontal drag from the shelf.
   * Only a drag on the open panel acts: to the right, it closes the panel.
   * Returns null for an element that is not part of the settings.
   */
  find_horizontal_drag_target(touched_element: Element): ShelfHorizontalDragTarget | null;
  /** True for the settings icon, the panel, the layer that closes the panel, and each element in them. */
  contains_element(element: Element): boolean;
}

const SETTINGS_ICON_SVG = `
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor"
       stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="3.2"/>
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>
  </svg>`;

const SHELF_SETTINGS_PANEL_HTML = `
  <div class="shelf_settings_panel_dismiss_layer" hidden></div>
  <aside class="shelf_settings_panel" aria-label="Shelf settings" inert>
    <section class="shelf_settings_panel_sort_section">
      <h2 class="shelf_settings_panel_heading" id="shelf_settings_panel_sort_heading">Sort</h2>
      <div class="shelf_settings_panel_sort_choices" role="radiogroup"
           aria-labelledby="shelf_settings_panel_sort_heading"></div>
    </section>
    <section class="shelf_settings_panel_library_section">
      <p class="shelf_settings_panel_album_count"></p>
      <p class="shelf_settings_panel_sync_status" role="status"></p>
      <button type="button" class="shelf_settings_panel_button shelf_settings_panel_refresh_button">Refresh</button>
    </section>
    <section class="shelf_settings_panel_app_section">
      <button type="button" class="shelf_settings_panel_button shelf_settings_panel_spotify_settings_button">Spotify settings…</button>
      <button type="button" class="shelf_settings_panel_button shelf_settings_panel_quit_button">Quit</button>
    </section>
  </aside>`;

/**
 * The settings of a shelf view, the same in the popup and on the Edge: an icon at the top right,
 * and a panel that slides in from the right. The panel is HTML, because a native select menu cannot open from a touch.
 * A click outside the open panel closes it and does nothing else, because a layer covers the shelf.
 */
export function create_shelf_settings_panel(
  container: HTMLElement,
  options: ShelfSettingsPanelOptions,
): ShelfSettingsPanel {
  const panel_host_element = document.createElement("div");
  panel_host_element.className = "shelf_settings_panel_host";
  panel_host_element.innerHTML = SHELF_SETTINGS_PANEL_HTML;
  const settings_icon_button = create_shelf_round_icon_button(SETTINGS_ICON_SVG, "Settings");
  settings_icon_button.classList.add("shelf_settings_icon_button");
  settings_icon_button.setAttribute("aria-expanded", "false");
  panel_host_element.prepend(settings_icon_button);
  container.append(panel_host_element);

  const dismiss_layer_element = panel_host_element.querySelector<HTMLElement>(
    ".shelf_settings_panel_dismiss_layer",
  )!;
  const panel_element = panel_host_element.querySelector<HTMLElement>(".shelf_settings_panel")!;
  const sort_choices_element = panel_host_element.querySelector<HTMLElement>(
    ".shelf_settings_panel_sort_choices",
  )!;
  const album_count_element = panel_host_element.querySelector<HTMLElement>(".shelf_settings_panel_album_count")!;
  const sync_status_element = panel_host_element.querySelector<HTMLElement>(".shelf_settings_panel_sync_status")!;
  const refresh_button = panel_host_element.querySelector<HTMLButtonElement>(
    ".shelf_settings_panel_refresh_button",
  )!;

  const sort_choice_buttons = new Map<SavedAlbumSortOrder, HTMLButtonElement>();
  for (const [saved_album_sort_order, sort_order_label] of Object.entries(SAVED_ALBUM_SORT_ORDER_LABELS) as [
    SavedAlbumSortOrder,
    string,
  ][]) {
    const sort_choice_button = document.createElement("button");
    sort_choice_button.type = "button";
    sort_choice_button.className = "shelf_settings_panel_sort_choice";
    sort_choice_button.setAttribute("role", "radio");
    sort_choice_button.innerHTML = `<span class="shelf_settings_panel_sort_choice_mark" aria-hidden="true"></span>`;
    sort_choice_button.append(sort_order_label);
    sort_choice_button.addEventListener("click", () => {
      // A tap calls click() on the element under the finger, which can be the mark inside a disabled choice.
      if (sort_choice_button.disabled || saved_album_sort_order === marked_sort_order) {
        return;
      }
      mark_sort_order(saved_album_sort_order);
      options.on_sort_order_change(saved_album_sort_order);
    });
    sort_choices_element.append(sort_choice_button);
    sort_choice_buttons.set(saved_album_sort_order, sort_choice_button);
  }

  let marked_sort_order = options.saved_album_sort_order;
  const mark_sort_order = (saved_album_sort_order: SavedAlbumSortOrder) => {
    marked_sort_order = saved_album_sort_order;
    for (const [button_sort_order, sort_choice_button] of sort_choice_buttons) {
      sort_choice_button.setAttribute("aria-checked", String(button_sort_order === saved_album_sort_order));
    }
  };
  mark_sort_order(options.saved_album_sort_order);

  let panel_open = false;
  const set_panel_open = (open: boolean) => {
    panel_open = open;
    panel_host_element.classList.toggle("shelf_settings_panel_open", open);
    panel_element.inert = !open;
    dismiss_layer_element.hidden = !open;
    settings_icon_button.setAttribute("aria-expanded", String(open));
  };

  // The icon, the dismiss layer and the panel are all in the host, so one listener receives each of their clicks.
  panel_host_element.addEventListener("click", options.on_settings_panel_interaction);
  settings_icon_button.addEventListener("click", () => set_panel_open(true));
  dismiss_layer_element.addEventListener("click", () => set_panel_open(false));
  refresh_button.addEventListener("click", options.on_refresh_library);
  panel_host_element
    .querySelector(".shelf_settings_panel_spotify_settings_button")!
    .addEventListener("click", () => {
      set_panel_open(false);
      options.on_open_spotify_settings();
    });
  panel_host_element.querySelector(".shelf_settings_panel_quit_button")!.addEventListener("click", options.on_quit);
  listen_to_pointer_swipe_to_close(panel_element, () => set_panel_open(false));

  return {
    show_sort_order: mark_sort_order,
    show_album_count(album_count) {
      album_count_element.textContent = `${album_count.toLocaleString("en")} ${album_count === 1 ? "album" : "albums"}`;
    },
    show_sync_status(sync_status_text) {
      sync_status_element.textContent = sync_status_text;
    },
    set_sync_in_progress(sync_in_progress) {
      refresh_button.disabled = sync_in_progress;
      for (const sort_choice_button of sort_choice_buttons.values()) {
        sort_choice_button.disabled = sync_in_progress;
      }
    },
    close: () => set_panel_open(false),
    find_horizontal_drag_target(touched_element) {
      if (panel_open && panel_element.contains(touched_element)) {
        return "shelf_settings_panel";
      }
      if (settings_icon_button.contains(touched_element) || dismiss_layer_element.contains(touched_element)) {
        return "nothing";
      }
      return null;
    },
    contains_element: (element) => panel_host_element.contains(element),
  };
}

/** A mouse or trackpad drag to the right on the panel closes it, as a touch swipe does. */
function listen_to_pointer_swipe_to_close(panel_element: HTMLElement, close_panel: () => void): void {
  let pointer_down_x: number | null = null;
  panel_element.addEventListener("pointerdown", (pointer_event) => (pointer_down_x = pointer_event.clientX));
  panel_element.addEventListener("pointermove", (pointer_event) => {
    if (
      pointer_down_x !== null &&
      pointer_event.clientX - pointer_down_x > SHELF_SETTINGS_PANEL_SWIPE_TO_CLOSE_DISTANCE_PX
    ) {
      pointer_down_x = null;
      close_panel();
    }
  });
  for (const pointer_end_event_name of ["pointerup", "pointercancel", "pointerleave"]) {
    panel_element.addEventListener(pointer_end_event_name, () => (pointer_down_x = null));
  }
}
