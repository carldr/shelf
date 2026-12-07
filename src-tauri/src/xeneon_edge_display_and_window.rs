//! Finds the CORSAIR XENEON EDGE touchscreen and keeps the `shelf_edge` panel full screen on it.
//! The panel does not activate Shelf and does not take keyboard focus, so a touch leaves the frontmost app in front.

use std::sync::atomic::{AtomicBool, Ordering};
use std::ptr::NonNull;

use block2::RcBlock;
use objc2_app_kit::{
    NSApplicationDidChangeScreenParametersNotification, NSScreen, NSWorkspace, NSWorkspaceScreensDidSleepNotification,
    NSWorkspaceScreensDidWakeNotification,
};
use objc2_foundation::{
    MainThreadMarker, NSArray, NSNotification, NSNotificationCenter, NSNotificationName, NSOperationQueue, NSPoint, NSRect,
    NSSize,
};
use serde::Serialize;
use tauri::{App, AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl};
use tauri_nspanel::{CollectionBehavior, ManagerExt, PanelBuilder, PanelLevel, StyleMask};

pub const SHELF_EDGE_WINDOW_LABEL: &str = "shelf_edge";

/// macOS reports the Edge under this name, in System Information and in `NSScreen.localizedName`.
const XENEON_EDGE_MONITOR_NAME: &str = "XENEON EDGE";

/// NSMainMenuWindowLevel is 24. Level 25 puts `shelf_edge` above the menu bar of the Edge.
const SHELF_EDGE_WINDOW_LEVEL: i32 = 25;

#[derive(Debug, Clone, PartialEq)]
struct MonitorDescription {
    name: Option<String>,
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    scale_factor: f64,
}

fn find_xeneon_edge_monitor(monitors: &[MonitorDescription]) -> Option<MonitorDescription> {
    monitors
        .iter()
        .find(|monitor| monitor.name.as_deref() == Some(XENEON_EDGE_MONITOR_NAME))
        .cloned()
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

/// Whether the Edge is attached and whether the Mac's displays sleep.
/// The AppKit observers write it on the main thread. `get_xeneon_edge_display_state_command` reads it on any thread.
#[derive(Default)]
struct XeneonEdgeDisplayStateStore {
    xeneon_edge_display_attached: AtomicBool,
    xeneon_edge_display_asleep: AtomicBool,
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
    PanelBuilder::<_, ShelfEdgePanel>::new(app.handle(), SHELF_EDGE_WINDOW_LABEL)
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
/// Returns whether the Edge is attached. Call this function on the main thread only.
fn show_and_place_or_hide_shelf_edge_window(app_handle: &AppHandle) -> bool {
    let Ok(shelf_edge_panel) = app_handle.get_webview_panel(SHELF_EDGE_WINDOW_LABEL) else {
        return false;
    };
    let Some(main_thread_marker) = MainThreadMarker::new() else {
        return false;
    };
    let screens = NSScreen::screens(main_thread_marker);
    // AppKit measures frames up from the bottom of the main screen, which is the first screen in the list.
    let Some(main_screen_height) = screens.firstObject().map(|main_screen| main_screen.frame().size.height) else {
        shelf_edge_panel.hide();
        return false;
    };
    let Some(xeneon_edge_monitor) = find_xeneon_edge_monitor(&describe_screens(&screens, main_screen_height)) else {
        shelf_edge_panel.hide();
        return false;
    };
    // setFrame:display: moves the panel at once. Tauri's set_position and set_size move it later, after the panel shows.
    shelf_edge_panel
        .as_panel()
        .setFrame_display(appkit_frame_of_monitor(&xeneon_edge_monitor, main_screen_height), true);
    shelf_edge_panel.show();
    true
}

/// Describes each screen in the same units as `tauri::Monitor`: physical pixels, from the top left of the main screen.
/// Tauri names each macOS monitor "Monitor #<model number>", so the name comes from `NSScreen.localizedName`.
fn describe_screens(screens: &NSArray<NSScreen>, main_screen_height: f64) -> Vec<MonitorDescription> {
    screens
        .iter()
        .map(|screen| {
            let frame = screen.frame();
            let scale_factor = screen.backingScaleFactor();
            let top = main_screen_height - (frame.origin.y + frame.size.height);
            MonitorDescription {
                name: Some(screen.localizedName().to_string()),
                position: PhysicalPosition::new(
                    (frame.origin.x * scale_factor).round() as i32,
                    (top * scale_factor).round() as i32,
                ),
                size: PhysicalSize::new(
                    (frame.size.width * scale_factor).round() as u32,
                    (frame.size.height * scale_factor).round() as u32,
                ),
                scale_factor,
            }
        })
        .collect()
}

/// Converts a monitor back to an AppKit frame: points, measured up from the bottom of the main screen.
fn appkit_frame_of_monitor(monitor: &MonitorDescription, main_screen_height: f64) -> NSRect {
    let position = monitor.position.to_logical::<f64>(monitor.scale_factor);
    let size = monitor.size.to_logical::<f64>(monitor.scale_factor);
    NSRect::new(
        NSPoint::new(position.x, main_screen_height - (position.y + size.height)),
        NSSize::new(size.width, size.height),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor_description(name: Option<&str>, x: i32, width: u32, height: u32) -> MonitorDescription {
        MonitorDescription {
            name: name.map(str::to_string),
            position: PhysicalPosition::new(x, 0),
            size: PhysicalSize::new(width, height),
            scale_factor: 1.0,
        }
    }

    #[test]
    fn finds_monitor_named_xeneon_edge() {
        let studio_display = monitor_description(Some("Studio Display"), 0, 5120, 2880);
        let xeneon_edge = monitor_description(Some("XENEON EDGE"), 5120, 2560, 720);
        let monitors = [studio_display, xeneon_edge.clone()];
        assert_eq!(find_xeneon_edge_monitor(&monitors), Some(xeneon_edge));
    }

    #[test]
    fn returns_none_without_xeneon_edge() {
        let monitors = [
            monitor_description(Some("Studio Display"), 0, 5120, 2880),
            monitor_description(Some("Studio Display"), 5120, 5120, 2880),
        ];
        assert_eq!(find_xeneon_edge_monitor(&monitors), None);
    }

    #[test]
    fn appkit_frame_of_monitor_measures_up_from_the_bottom_of_the_main_screen() {
        let xeneon_edge_below_main_screen = MonitorDescription {
            name: Some("XENEON EDGE".to_string()),
            position: PhysicalPosition::new(1280, 1440),
            size: PhysicalSize::new(2560, 720),
            scale_factor: 1.0,
        };
        let appkit_frame = appkit_frame_of_monitor(&xeneon_edge_below_main_screen, 1440.0);
        assert_eq!(appkit_frame, NSRect::new(NSPoint::new(1280.0, -720.0), NSSize::new(2560.0, 720.0)));
    }

    #[test]
    fn appkit_frame_of_monitor_is_in_points_on_a_retina_screen() {
        let retina_monitor = MonitorDescription {
            name: None,
            position: PhysicalPosition::new(-5120, 0),
            size: PhysicalSize::new(5120, 2880),
            scale_factor: 2.0,
        };
        let appkit_frame = appkit_frame_of_monitor(&retina_monitor, 1440.0);
        assert_eq!(appkit_frame, NSRect::new(NSPoint::new(-2560.0, 0.0), NSSize::new(2560.0, 1440.0)));
    }

    #[test]
    fn returns_none_for_unnamed_monitors() {
        let monitors = [monitor_description(None, 0, 2560, 720), monitor_description(None, 2560, 2560, 720)];
        assert_eq!(find_xeneon_edge_monitor(&monitors), None);
    }
}
