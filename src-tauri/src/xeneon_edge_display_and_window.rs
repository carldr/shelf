//! Finds the CORSAIR XENEON EDGE touchscreen and keeps the `shelf_edge` panel full screen on it.
//! The panel does not activate Shelf and does not take keyboard focus, so a touch leaves the frontmost app in front.

use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use block2::RcBlock;
use serde::Serialize;
use tauri::{App, AppHandle, Emitter, Manager, WebviewUrl};
use tauri_nspanel::objc2_app_kit::{
    NSApplicationDidChangeScreenParametersNotification, NSScreen, NSWorkspace, NSWorkspaceScreensDidSleepNotification,
    NSWorkspaceScreensDidWakeNotification,
};
use tauri_nspanel::objc2_foundation::{
    MainThreadMarker, NSNotification, NSNotificationCenter, NSNotificationName, NSOperationQueue,
};
use tauri_nspanel::{CollectionBehavior, ManagerExt, PanelBuilder, PanelLevel, StyleMask};

pub const SHELF_EDGE_WINDOW_LABEL: &str = "shelf_edge";

/// macOS reports the Edge under this name, in System Information and in `NSScreen.localizedName`.
const XENEON_EDGE_MONITOR_NAME: &str = "XENEON EDGE";

/// NSMainMenuWindowLevel is 24. Level 25 puts `shelf_edge` above the menu bar of the Edge.
const SHELF_EDGE_WINDOW_LEVEL: i32 = 25;

/// Returns the index of the screen named `XENEON EDGE` in `screen_names`, the `NSScreen.localizedName` of each screen.
/// Tauri names each macOS monitor "Monitor #<model number>", so the names come from `NSScreen`.
fn find_xeneon_edge_screen_index(screen_names: &[String]) -> Option<usize> {
    screen_names.iter().position(|screen_name| screen_name == XENEON_EDGE_MONITOR_NAME)
}

/// `tauri_panel!` imports AppKit names into its module, so it has a module of its own.
mod shelf_edge_panel_class {
    tauri_nspanel::tauri_panel! {
        panel!(ShelfEdgePanel {
            config: {
                can_become_key_window: false,
                can_become_main_window: false
            }
        })
    }
}
use shelf_edge_panel_class::ShelfEdgePanel;

/// Whether the Edge is attached, whether the Mac's displays sleep, and the size of the Edge.
/// The AppKit observers write it on the main thread. `get_xeneon_edge_display_state_command` reads it on any thread.
#[derive(Default)]
struct XeneonEdgeDisplayStateStore {
    xeneon_edge_display_attached: AtomicBool,
    xeneon_edge_display_asleep: AtomicBool,
    xeneon_edge_display_size_in_points: Mutex<Option<XeneonEdgeDisplaySizeInPoints>>,
}

/// The size of the Edge screen frame in AppKit points. The CSS pixels of the `shelf_edge` page equal these points.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct XeneonEdgeDisplaySizeInPoints {
    pub width_in_points: f64,
    pub height_in_points: f64,
}

/// Returns the size of the Edge in points, or `None` when the Edge is not attached. Call it on any thread.
/// `xeneon_edge_touchscreen.rs` uses it to convert touch fractions into CSS pixels of `shelf_edge`.
pub fn xeneon_edge_display_size_in_points(app_handle: &AppHandle) -> Option<XeneonEdgeDisplaySizeInPoints> {
    let xeneon_edge_display_state_store = app_handle.try_state::<XeneonEdgeDisplayStateStore>()?;
    let xeneon_edge_display_size_in_points =
        xeneon_edge_display_state_store.xeneon_edge_display_size_in_points.lock().ok()?;
    *xeneon_edge_display_size_in_points
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct XeneonEdgeDisplayState {
    xeneon_edge_display_attached: bool,
    xeneon_edge_display_asleep: bool,
}

/// Gives the `shelf_edge` page the display state at load. The four `shelf_edge_display_*` events give later changes.
#[tauri::command]
pub fn get_xeneon_edge_display_state_command(app_handle: AppHandle) -> XeneonEdgeDisplayState {
    let xeneon_edge_display_state_store = app_handle.state::<XeneonEdgeDisplayStateStore>();
    XeneonEdgeDisplayState {
        xeneon_edge_display_attached: xeneon_edge_display_state_store.xeneon_edge_display_attached.load(Ordering::SeqCst),
        xeneon_edge_display_asleep: xeneon_edge_display_state_store.xeneon_edge_display_asleep.load(Ordering::SeqCst),
    }
}

/// Creates the hidden `shelf_edge` panel, shows it on the Edge if the Edge is attached,
/// and observes display changes, display sleep and display wake.
/// Tauri runs `setup` on the main thread, so this function registers the AppKit observers there.
pub fn install_xeneon_edge_shelf_window(app: &mut App) -> tauri::Result<()> {
    let shelf_edge_panel = PanelBuilder::<_, ShelfEdgePanel>::new(app.handle(), SHELF_EDGE_WINDOW_LABEL)
        .url(WebviewUrl::App("shelf_edge.html".into()))
        .title("Shelf on the XENEON EDGE")
        .with_window(|window_builder| window_builder.visible(false).decorations(false).transparent(true).resizable(false))
        .no_activate(true)
        .style_mask(StyleMask::empty().nonactivating_panel())
        .level(PanelLevel::Custom(SHELF_EDGE_WINDOW_LEVEL))
        .collection_behavior(CollectionBehavior::new().can_join_all_spaces().stationary().full_screen_auxiliary())
        // NSPanel hides when its app deactivates. The panel must stay on the Edge when another app takes focus.
        .hides_on_deactivate(false)
        .has_shadow(false)
        .transparent(true)
        .build()?;
    // The popup hides Shelf with `[NSApp hide:]`, which hides every window that can hide, so the Edge panel must not.
    shelf_edge_panel.as_panel().setCanHide(false);

    app.manage(XeneonEdgeDisplayStateStore::default());
    let app_handle = app.handle().clone();
    let xeneon_edge_display_attached = show_and_place_or_hide_shelf_edge_window(&app_handle);
    app_handle
        .state::<XeneonEdgeDisplayStateStore>()
        .xeneon_edge_display_attached
        .store(xeneon_edge_display_attached, Ordering::SeqCst);
    let main_queue = NSOperationQueue::mainQueue();

    let screen_parameters_app_handle = app_handle.clone();
    observe_notification(
        &NSNotificationCenter::defaultCenter(),
        unsafe { NSApplicationDidChangeScreenParametersNotification },
        &main_queue,
        move || {
            let attached = show_and_place_or_hide_shelf_edge_window(&screen_parameters_app_handle);
            let previously_attached = screen_parameters_app_handle
                .state::<XeneonEdgeDisplayStateStore>()
                .xeneon_edge_display_attached
                .swap(attached, Ordering::SeqCst);
            if attached != previously_attached {
                let event_name =
                    if attached { "shelf_edge_display_attached" } else { "shelf_edge_display_detached" };
                let _ = screen_parameters_app_handle.emit_to(SHELF_EDGE_WINDOW_LABEL, event_name, ());
            }
        },
    );

    let workspace_notification_center = NSWorkspace::sharedWorkspace().notificationCenter();
    let sleep_app_handle = app_handle.clone();
    observe_notification(
        &workspace_notification_center,
        unsafe { NSWorkspaceScreensDidSleepNotification },
        &main_queue,
        move || {
            sleep_app_handle
                .state::<XeneonEdgeDisplayStateStore>()
                .xeneon_edge_display_asleep
                .store(true, Ordering::SeqCst);
            let _ = sleep_app_handle.emit_to(SHELF_EDGE_WINDOW_LABEL, "shelf_edge_display_asleep", ());
        },
    );
    observe_notification(
        &workspace_notification_center,
        unsafe { NSWorkspaceScreensDidWakeNotification },
        &main_queue,
        move || {
            app_handle.state::<XeneonEdgeDisplayStateStore>().xeneon_edge_display_asleep.store(false, Ordering::SeqCst);
            let _ = app_handle.emit_to(SHELF_EDGE_WINDOW_LABEL, "shelf_edge_display_awake", ());
        },
    );

    Ok(())
}

/// Runs `on_notification` on the main queue each time `notification_center` posts `notification_name`.
/// The notification center keeps the observer for the life of the app, so the function drops the returned token.
fn observe_notification(
    notification_center: &NSNotificationCenter,
    notification_name: &NSNotificationName,
    main_queue: &NSOperationQueue,
    on_notification: impl Fn() + 'static,
) {
    let notification_block = RcBlock::new(move |_notification: NonNull<NSNotification>| on_notification());
    unsafe {
        notification_center.addObserverForName_object_queue_usingBlock(
            Some(notification_name),
            None,
            Some(main_queue),
            &notification_block,
        );
    }
}

/// Places `shelf_edge` over the full frame of the Edge and shows it, or hides it when the Edge is not attached.
/// Records the size of the Edge for `xeneon_edge_display_size_in_points`.
/// Returns whether the Edge is attached. Call this function on the main thread only.
fn show_and_place_or_hide_shelf_edge_window(app_handle: &AppHandle) -> bool {
    let Ok(shelf_edge_panel) = app_handle.get_webview_panel(SHELF_EDGE_WINDOW_LABEL) else {
        return false;
    };
    let Some(main_thread_marker) = MainThreadMarker::new() else {
        return false;
    };
    let screens = NSScreen::screens(main_thread_marker);
    let screen_names: Vec<String> = screens.iter().map(|screen| screen.localizedName().to_string()).collect();
    let Some(xeneon_edge_screen_index) = find_xeneon_edge_screen_index(&screen_names) else {
        record_xeneon_edge_display_size_in_points(app_handle, None);
        shelf_edge_panel.hide();
        return false;
    };
    let xeneon_edge_screen_frame = screens.objectAtIndex(xeneon_edge_screen_index).frame();
    record_xeneon_edge_display_size_in_points(
        app_handle,
        Some(XeneonEdgeDisplaySizeInPoints {
            width_in_points: xeneon_edge_screen_frame.size.width,
            height_in_points: xeneon_edge_screen_frame.size.height,
        }),
    );
    // setFrame:display: moves the panel before show brings it to the front.
    shelf_edge_panel.as_panel().setFrame_display(xeneon_edge_screen_frame, true);
    shelf_edge_panel.show();
    true
}

fn record_xeneon_edge_display_size_in_points(
    app_handle: &AppHandle,
    xeneon_edge_display_size_in_points: Option<XeneonEdgeDisplaySizeInPoints>,
) {
    if let Some(xeneon_edge_display_state_store) = app_handle.try_state::<XeneonEdgeDisplayStateStore>() {
        if let Ok(mut recorded_size_in_points) = xeneon_edge_display_state_store.xeneon_edge_display_size_in_points.lock() {
            *recorded_size_in_points = xeneon_edge_display_size_in_points;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn screen_names(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| name.to_string()).collect()
    }

    #[test]
    fn finds_screen_named_xeneon_edge() {
        let names = screen_names(&["Studio Display", "XENEON EDGE", "Studio Display"]);
        assert_eq!(find_xeneon_edge_screen_index(&names), Some(1));
    }

    #[test]
    fn returns_none_without_xeneon_edge() {
        let names = screen_names(&["Studio Display", "Studio Display"]);
        assert_eq!(find_xeneon_edge_screen_index(&names), None);
    }
}
