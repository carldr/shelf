//! Finds the CORSAIR XENEON EDGE touchscreen and keeps the `shelf_edge` panel full screen on it.
//! The panel does not activate Shelf and does not take keyboard focus, so a touch leaves the frontmost app in front.

use std::cell::Cell;
use std::ptr::NonNull;

use block2::RcBlock;
use objc2_app_kit::{
    NSApplicationDidChangeScreenParametersNotification, NSScreen, NSWorkspace, NSWorkspaceScreensDidSleepNotification,
    NSWorkspaceScreensDidWakeNotification,
};
use objc2_foundation::{MainThreadMarker, NSNotification, NSNotificationCenter, NSNotificationName, NSOperationQueue};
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

    let app_handle = app.handle().clone();
    let xeneon_edge_attached = Cell::new(show_and_place_or_hide_shelf_edge_window(&app_handle));
    let main_queue = NSOperationQueue::mainQueue();

    let screen_parameters_app_handle = app_handle.clone();
    observe_notification(
        &NSNotificationCenter::defaultCenter(),
        unsafe { NSApplicationDidChangeScreenParametersNotification },
        &main_queue,
        move || {
            let attached = show_and_place_or_hide_shelf_edge_window(&screen_parameters_app_handle);
            if attached != xeneon_edge_attached.replace(attached) {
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
            let _ = sleep_app_handle.emit_to(SHELF_EDGE_WINDOW_LABEL, "shelf_edge_display_asleep", ());
        },
    );
    observe_notification(
        &workspace_notification_center,
        unsafe { NSWorkspaceScreensDidWakeNotification },
        &main_queue,
        move || {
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
    let Some(xeneon_edge_monitor) = find_xeneon_edge_monitor(&describe_screens()) else {
        shelf_edge_panel.hide();
        return false;
    };
    if let Some(shelf_edge_window) = app_handle.get_webview_window(SHELF_EDGE_WINDOW_LABEL) {
        // Logical units keep the frame right when the Edge and the window's current screen have different scale factors.
        let _ = shelf_edge_window.set_position(xeneon_edge_monitor.position.to_logical::<f64>(xeneon_edge_monitor.scale_factor));
        let _ = shelf_edge_window.set_size(xeneon_edge_monitor.size.to_logical::<f64>(xeneon_edge_monitor.scale_factor));
    }
    shelf_edge_panel.show();
    true
}

/// Describes each screen in the same units as `tauri::Monitor`: physical pixels, from the top left of the main screen.
/// Tauri names each macOS monitor "Monitor #<model number>", so the name comes from `NSScreen.localizedName`.
fn describe_screens() -> Vec<MonitorDescription> {
    let Some(main_thread_marker) = MainThreadMarker::new() else {
        return Vec::new();
    };
    let screens = NSScreen::screens(main_thread_marker);
    // AppKit measures frames up from the bottom of the main screen, which is the first screen in the list.
    let Some(main_screen_height) = screens.firstObject().map(|main_screen| main_screen.frame().size.height) else {
        return Vec::new();
    };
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
    fn returns_none_for_unnamed_monitors() {
        let monitors = [monitor_description(None, 0, 2560, 720), monitor_description(None, 2560, 2560, 720)];
        assert_eq!(find_xeneon_edge_monitor(&monitors), None);
    }
}
