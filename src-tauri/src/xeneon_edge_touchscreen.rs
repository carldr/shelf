//! Seizes the touch controller of the CORSAIR XENEON EDGE and sends its touches to the `shelf_edge` window.
//! A seized controller sends macOS no pointer events, so a touch on the Edge does not move the pointer or take focus.
//! The controller has several HID interfaces: a digitizer, a vendor interface and a mouse.
//! This file seizes every interface, because the mouse interface alone moves the pointer.

use std::collections::BTreeMap;
use std::ffi::c_void;
use std::ptr::NonNull;
use std::sync::Mutex;
use std::time::Duration;

use objc2_core_foundation::{
    kCFRunLoopDefaultMode, CFArray, CFDictionary, CFIndex, CFNumber, CFRetained, CFRunLoop, CFRunLoopRunResult,
    CFString,
};
use objc2_io_kit::{
    kIOHIDMaxInputReportSizeKey, kIOHIDOptionsTypeNone, kIOHIDOptionsTypeSeizeDevice, kIOHIDProductIDKey,
    kIOHIDVendorIDKey, kIOReturnNotPermitted, kIOReturnSuccess, IOHIDAccessType, IOHIDCheckAccess, IOHIDDevice,
    IOHIDElement, IOHIDElementType, IOHIDManager, IOHIDReportType, IOHIDRequestAccess, IOHIDRequestType, IOHIDValue,
    IOPMAssertionDeclareUserActivity, IOPMAssertionID, IOPMUserActiveType, IOReturn,
};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::xeneon_edge_display_and_window::{xeneon_edge_display_size_in_points, SHELF_EDGE_WINDOW_LABEL};

/// USB vendor `0x27C0` and product `0x0859`: the `wch.cn TouchScreen` controller in the Edge.
const XENEON_EDGE_TOUCH_CONTROLLER_VENDOR_ID: i64 = 10176;
const XENEON_EDGE_TOUCH_CONTROLLER_PRODUCT_ID: i64 = 2137;

/// The HID thread tries again to seize each interface that it could not seize, at this interval.
const SEIZE_RETRY_INTERVAL_SECONDS: f64 = 3.0;

/// The size of the input report buffer when the interface does not report `MaxInputReportSize`.
const DEFAULT_INPUT_REPORT_BUFFER_LENGTH: usize = 64;

// HID usage pages and usages of the elements that carry a touch.
const HID_PAGE_GENERIC_DESKTOP: u32 = 0x01;
const HID_USAGE_X: u32 = 0x30;
const HID_USAGE_Y: u32 = 0x31;
const HID_PAGE_BUTTON: u32 = 0x09;
const HID_USAGE_BUTTON_1: u32 = 0x01;
const HID_PAGE_DIGITIZER: u32 = 0x0D;
const HID_USAGE_TIP_SWITCH: u32 = 0x42;
const HID_USAGE_CONTACT_IDENTIFIER: u32 = 0x51;

/// One value that the touch controller reports, in the order of the report.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum XeneonEdgeTouchField {
    ContactId(i64),
    X { value: i64, logical_min: i64, logical_max: i64 },
    Y { value: i64, logical_min: i64, logical_max: i64 },
    TipSwitch(bool),
    ReportEnd,
}

/// A touch of the tracked finger. The fractions are 0..1 across the width and the height of the Edge.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum XeneonEdgeTouchEvent {
    Down { x_fraction: f64, y_fraction: f64 },
    Move { x_fraction: f64, y_fraction: f64 },
    Up { x_fraction: f64, y_fraction: f64 },
}

#[derive(Debug, Default, Clone, Copy)]
struct XeneonEdgeTouchContact {
    x_fraction: f64,
    y_fraction: f64,
    tip_down: bool,
}

/// The finger that the tracker follows, and the position of the last event it produced for that finger.
#[derive(Debug, Clone, Copy)]
struct XeneonEdgeTrackedTouchContact {
    contact_id: i64,
    last_x_fraction: f64,
    last_y_fraction: f64,
}

/// Turns the fields of the controller's reports into Down, Move and Up of one finger: the lowest contact id that is down.
/// Each report can carry several contacts. A `ContactId` field selects the contact that the next fields describe.
/// A report without a `ContactId`, such as a report of the mouse interface, describes contact 0.
/// The tracker produces at most one event, at `ReportEnd`.
#[derive(Debug, Default)]
pub struct XeneonEdgeTouchContactTracker {
    touch_contacts: BTreeMap<i64, XeneonEdgeTouchContact>,
    contact_id_in_report: i64,
    tracked_touch_contact: Option<XeneonEdgeTrackedTouchContact>,
}

impl XeneonEdgeTouchContactTracker {
    pub fn apply(&mut self, field: XeneonEdgeTouchField) -> Option<XeneonEdgeTouchEvent> {
        match field {
            XeneonEdgeTouchField::ContactId(contact_id) => self.contact_id_in_report = contact_id,
            XeneonEdgeTouchField::X { value, logical_min, logical_max } => {
                self.touch_contact_in_report().x_fraction = fraction_of_logical_range(value, logical_min, logical_max)
            }
            XeneonEdgeTouchField::Y { value, logical_min, logical_max } => {
                self.touch_contact_in_report().y_fraction = fraction_of_logical_range(value, logical_min, logical_max)
            }
            XeneonEdgeTouchField::TipSwitch(tip_down) => self.touch_contact_in_report().tip_down = tip_down,
            XeneonEdgeTouchField::ReportEnd => {
                self.contact_id_in_report = 0;
                return self.touch_event_at_report_end();
            }
        }
        None
    }

    /// Forgets every contact. Returns an Up at the last position when a finger was down.
    pub fn reset(&mut self) -> Option<XeneonEdgeTouchEvent> {
        let tracked_touch_contact = self.tracked_touch_contact;
        *self = Self::default();
        tracked_touch_contact.map(|tracked_touch_contact| XeneonEdgeTouchEvent::Up {
            x_fraction: tracked_touch_contact.last_x_fraction,
            y_fraction: tracked_touch_contact.last_y_fraction,
        })
    }

    fn touch_contact_in_report(&mut self) -> &mut XeneonEdgeTouchContact {
        self.touch_contacts.entry(self.contact_id_in_report).or_default()
    }

    fn touch_event_at_report_end(&mut self) -> Option<XeneonEdgeTouchEvent> {
        let Some(tracked_touch_contact) = self.tracked_touch_contact.as_mut() else {
            // BTreeMap iterates in ascending order, so the first contact that is down has the lowest contact id.
            let (&contact_id, touch_contact) =
                self.touch_contacts.iter().find(|(_, touch_contact)| touch_contact.tip_down)?;
            self.tracked_touch_contact = Some(XeneonEdgeTrackedTouchContact {
                contact_id,
                last_x_fraction: touch_contact.x_fraction,
                last_y_fraction: touch_contact.y_fraction,
            });
            return Some(XeneonEdgeTouchEvent::Down {
                x_fraction: touch_contact.x_fraction,
                y_fraction: touch_contact.y_fraction,
            });
        };
        let touch_contact = self.touch_contacts.get(&tracked_touch_contact.contact_id).copied().unwrap_or_default();
        if !touch_contact.tip_down {
            // The controller can report a different position in the report that lifts the finger.
            // The Up uses the last position of a Down or a Move.
            let touch_event = XeneonEdgeTouchEvent::Up {
                x_fraction: tracked_touch_contact.last_x_fraction,
                y_fraction: tracked_touch_contact.last_y_fraction,
            };
            self.tracked_touch_contact = None;
            return Some(touch_event);
        }
        // The controller repeats reports for a finger that does not move. Those reports produce no event.
        if touch_contact.x_fraction == tracked_touch_contact.last_x_fraction
            && touch_contact.y_fraction == tracked_touch_contact.last_y_fraction
        {
            return None;
        }
        tracked_touch_contact.last_x_fraction = touch_contact.x_fraction;
        tracked_touch_contact.last_y_fraction = touch_contact.y_fraction;
        Some(XeneonEdgeTouchEvent::Move { x_fraction: touch_contact.x_fraction, y_fraction: touch_contact.y_fraction })
    }
}

/// Maps a HID value onto 0..1 with the logical range of its element.
fn fraction_of_logical_range(value: i64, logical_min: i64, logical_max: i64) -> f64 {
    if logical_max <= logical_min {
        return 0.0;
    }
    ((value - logical_min) as f64 / (logical_max - logical_min) as f64).clamp(0.0, 1.0)
}

/// Several interfaces of the controller can report the same finger.
/// The interface that sends a Down owns the touch until it sends the Up. Events from other interfaces are dropped.
/// Returns whether to deliver `touch_event` from the interface `touch_interface_id`.
fn take_touch_event_from_owning_touch_interface(
    touch_owning_interface_id: &mut Option<u64>,
    touch_interface_id: u64,
    touch_event: &XeneonEdgeTouchEvent,
) -> bool {
    match touch_event {
        XeneonEdgeTouchEvent::Down { .. } if touch_owning_interface_id.is_none() => {
            *touch_owning_interface_id = Some(touch_interface_id);
            true
        }
        XeneonEdgeTouchEvent::Down { .. } => false,
        XeneonEdgeTouchEvent::Move { .. } => *touch_owning_interface_id == Some(touch_interface_id),
        XeneonEdgeTouchEvent::Up { .. } if *touch_owning_interface_id == Some(touch_interface_id) => {
            *touch_owning_interface_id = None;
            true
        }
        XeneonEdgeTouchEvent::Up { .. } => false,
    }
}

/// Whether Shelf has the touch controller. The `shelf_edge` page shows a line for each state that is not `active`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum XeneonEdgeTouchscreenStatus {
    Active,
    NeedsInputMonitoring,
    ControllerMissing,
}

/// Gives the status from the last seize result of each interface. `None` means that no seize was tried yet.
/// A seize that fails for a reason other than Input Monitoring gives `controller_missing`: Shelf cannot use the controller.
fn xeneon_edge_touchscreen_status_from_seize_results(
    seize_results: &[Option<IOReturn>],
) -> XeneonEdgeTouchscreenStatus {
    if seize_results.is_empty() {
        XeneonEdgeTouchscreenStatus::ControllerMissing
    } else if seize_results.iter().all(|seize_result| *seize_result == Some(kIOReturnSuccess)) {
        XeneonEdgeTouchscreenStatus::Active
    } else if seize_results.iter().any(|seize_result| *seize_result == Some(kIOReturnNotPermitted as IOReturn)) {
        XeneonEdgeTouchscreenStatus::NeedsInputMonitoring
    } else {
        XeneonEdgeTouchscreenStatus::ControllerMissing
    }
}

/// The current touchscreen status. The HID thread writes it. `get_xeneon_edge_touchscreen_status` reads it.
struct XeneonEdgeTouchscreenStatusStore {
    xeneon_edge_touchscreen_status: Mutex<XeneonEdgeTouchscreenStatus>,
}

/// Gives the `shelf_edge` page the status at load. The `xeneon_edge_touchscreen_status` event gives later changes.
#[tauri::command]
pub fn get_xeneon_edge_touchscreen_status(app_handle: AppHandle) -> XeneonEdgeTouchscreenStatus {
    let xeneon_edge_touchscreen_status_store = app_handle.state::<XeneonEdgeTouchscreenStatusStore>();
    let xeneon_edge_touchscreen_status = xeneon_edge_touchscreen_status_store.xeneon_edge_touchscreen_status.lock();
    xeneon_edge_touchscreen_status.map(|status| *status).unwrap_or(XeneonEdgeTouchscreenStatus::ControllerMissing)
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
enum XeneonEdgeTouchPhase {
    Down,
    Move,
    Up,
}

/// The payload of the `xeneon_edge_touch` event. `touch_x` and `touch_y` are CSS pixels of the `shelf_edge` page.
#[derive(Debug, Clone, Copy, Serialize)]
struct XeneonEdgeTouchPayload {
    touch_phase: XeneonEdgeTouchPhase,
    touch_x: f64,
    touch_y: f64,
}

/// Starts the HID thread, which seizes the Edge's touch controller and sends its touches to `shelf_edge`.
/// The thread runs for the life of the app.
pub fn start_xeneon_edge_touchscreen(app_handle: AppHandle) {
    app_handle.manage(XeneonEdgeTouchscreenStatusStore {
        xeneon_edge_touchscreen_status: Mutex::new(XeneonEdgeTouchscreenStatus::ControllerMissing),
    });
    let spawn_result = std::thread::Builder::new()
        .name("xeneon_edge_touchscreen".into())
        .spawn(move || run_xeneon_edge_touchscreen_hid_thread(app_handle));
    if let Err(spawn_error) = spawn_result {
        eprintln!("xeneon_edge_touchscreen: the HID thread did not start: {spawn_error}");
    }
}

/// An element of an interface that carries one touch field.
#[derive(Debug, Clone, Copy, PartialEq)]
enum XeneonEdgeTouchElementKind {
    ContactId,
    X,
    Y,
    TipSwitch,
}

struct XeneonEdgeTouchElement {
    hid_element: CFRetained<IOHIDElement>,
    report_id: u32,
    touch_element_kind: XeneonEdgeTouchElementKind,
    logical_min: i64,
    logical_max: i64,
}

/// One HID interface of the touch controller.
struct XeneonEdgeTouchInterface {
    touch_interface_id: u64,
    hid_device: CFRetained<IOHIDDevice>,
    last_seize_result: Option<IOReturn>,
    /// The touch elements in report order. A `ContactId` element comes before the other elements of its finger.
    touch_elements: Vec<XeneonEdgeTouchElement>,
    contact_tracker: XeneonEdgeTouchContactTracker,
    /// IOKit copies each input report into this buffer. It must live while the input report callback is registered.
    input_report_buffer: Box<[u8]>,
}

impl XeneonEdgeTouchInterface {
    fn is_seized(&self) -> bool {
        self.last_seize_result == Some(kIOReturnSuccess)
    }
}

/// The state of the HID thread. Only the HID thread uses it: in its main loop and in the IOKit callbacks.
struct XeneonEdgeTouchscreenHidThread {
    app_handle: AppHandle,
    touch_interfaces: Vec<XeneonEdgeTouchInterface>,
    /// Removed interfaces keep their report buffers, because IOKit can still hold a pointer to them. Hot plugging is rare.
    removed_touch_interfaces: Vec<XeneonEdgeTouchInterface>,
    next_touch_interface_id: u64,
    touch_owning_interface_id: Option<u64>,
    user_activity_assertion_id: IOPMAssertionID,
}

fn run_xeneon_edge_touchscreen_hid_thread(app_handle: AppHandle) {
    // Without Input Monitoring, macOS refuses the seize with kIOReturnNotPermitted. The request shows the prompt once.
    if IOHIDCheckAccess(IOHIDRequestType::ListenEvent) == IOHIDAccessType::Unknown {
        IOHIDRequestAccess(IOHIDRequestType::ListenEvent);
    }

    let Some(hid_thread_run_loop) = CFRunLoop::current() else {
        eprintln!("xeneon_edge_touchscreen: the HID thread has no run loop");
        return;
    };
    // SAFETY: CoreFoundation sets kCFRunLoopDefaultMode before any Rust code runs and never changes it.
    let Some(default_run_loop_mode) = (unsafe { kCFRunLoopDefaultMode }) else {
        eprintln!("xeneon_edge_touchscreen: CoreFoundation has no default run loop mode");
        return;
    };

    let vendor_id_key = CFString::from_str(kIOHIDVendorIDKey.to_str().unwrap_or("VendorID"));
    let product_id_key = CFString::from_str(kIOHIDProductIDKey.to_str().unwrap_or("ProductID"));
    let vendor_id = CFNumber::new_i64(XENEON_EDGE_TOUCH_CONTROLLER_VENDOR_ID);
    let product_id = CFNumber::new_i64(XENEON_EDGE_TOUCH_CONTROLLER_PRODUCT_ID);
    let device_matching =
        CFDictionary::<CFString, CFNumber>::from_slices(&[&vendor_id_key, &product_id_key], &[&vendor_id, &product_id]);

    // The IOKit callbacks get this state as their context. The thread runs for the life of the app, so the state is never freed.
    let hid_thread_state = Box::into_raw(Box::new(XeneonEdgeTouchscreenHidThread {
        app_handle,
        touch_interfaces: Vec::new(),
        removed_touch_interfaces: Vec::new(),
        next_touch_interface_id: 0,
        touch_owning_interface_id: None,
        user_activity_assertion_id: 0,
    }));

    // The manager is not opened: this thread opens each interface itself with the seize option.
    let hid_manager = IOHIDManager::new(None, kIOHIDOptionsTypeNone);
    // SAFETY: the matching dictionary has CFString keys and CFNumber values, as IOKit expects.
    // The callbacks match IOHIDDeviceCallback. The context is the leaked thread state, which lives for the life of the app.
    // IOKit schedules each matched device on this run loop, so every callback runs on this thread.
    unsafe {
        hid_manager.set_device_matching(Some(device_matching.as_ref()));
        hid_manager
            .register_device_matching_callback(Some(on_xeneon_edge_touch_interface_matched), hid_thread_state.cast());
        hid_manager
            .register_device_removal_callback(Some(on_xeneon_edge_touch_interface_removed), hid_thread_state.cast());
        hid_manager.schedule_with_run_loop(&hid_thread_run_loop, default_run_loop_mode);
    }

    // SAFETY: as above, every access to the thread state is on this thread.
    // No reference from a callback is live outside `run_in_mode`, and none from this loop is live inside it.
    unsafe { &mut *hid_thread_state }.publish_xeneon_edge_touchscreen_status();
    loop {
        let run_result = CFRunLoop::run_in_mode(Some(default_run_loop_mode), SEIZE_RETRY_INTERVAL_SECONDS, false);
        if run_result == CFRunLoopRunResult::Finished {
            // The run loop has no sources and returns at once. Wait, so the loop does not spin.
            std::thread::sleep(Duration::from_secs_f64(SEIZE_RETRY_INTERVAL_SECONDS));
        }
        // SAFETY: see the comment before the loop.
        unsafe { &mut *hid_thread_state }.seize_each_unseized_touch_interface();
    }
}

/// IOKit calls this once for each interface present at start, and once for each interface plugged in later.
unsafe extern "C-unwind" fn on_xeneon_edge_touch_interface_matched(
    context: *mut c_void,
    _result: IOReturn,
    _sender: *mut c_void,
    hid_device: NonNull<IOHIDDevice>,
) {
    // SAFETY: the context is the thread state. IOKit calls this on the HID thread, inside `run_in_mode`.
    // IOKit passes a valid device. `retain` keeps it after the callback returns.
    let (hid_thread_state, hid_device) =
        unsafe { (&mut *context.cast::<XeneonEdgeTouchscreenHidThread>(), CFRetained::retain(hid_device)) };
    hid_thread_state.add_touch_interface(hid_device);
}

unsafe extern "C-unwind" fn on_xeneon_edge_touch_interface_removed(
    context: *mut c_void,
    _result: IOReturn,
    _sender: *mut c_void,
    hid_device: NonNull<IOHIDDevice>,
) {
    // SAFETY: the context is the thread state. IOKit calls this on the HID thread, inside `run_in_mode`.
    let hid_thread_state = unsafe { &mut *context.cast::<XeneonEdgeTouchscreenHidThread>() };
    hid_thread_state.remove_touch_interface(hid_device.as_ptr().cast());
}

/// The sender is the interface that sent the report. The report buffer is not read: the element values hold the report.
unsafe extern "C-unwind" fn on_xeneon_edge_touch_input_report(
    context: *mut c_void,
    _result: IOReturn,
    sender: *mut c_void,
    _report_type: IOHIDReportType,
    report_id: u32,
    _report: NonNull<u8>,
    _report_length: CFIndex,
) {
    // SAFETY: the context is the thread state. IOKit calls this on the HID thread, inside `run_in_mode`.
    let hid_thread_state = unsafe { &mut *context.cast::<XeneonEdgeTouchscreenHidThread>() };
    hid_thread_state.handle_input_report(sender.cast_const(), report_id);
}

impl XeneonEdgeTouchscreenHidThread {
    fn add_touch_interface(&mut self, hid_device: CFRetained<IOHIDDevice>) {
        let hid_device_pointer = CFRetained::as_ptr(&hid_device).as_ptr().cast_const().cast::<c_void>();
        if self.touch_interface_index(hid_device_pointer).is_some() {
            return;
        }
        let input_report_buffer_length = hid_device
            .property(&CFString::from_str(kIOHIDMaxInputReportSizeKey.to_str().unwrap_or("MaxInputReportSize")))
            .and_then(|property| property.downcast::<CFNumber>().ok())
            .and_then(|max_input_report_size| max_input_report_size.as_i64())
            .and_then(|max_input_report_size| usize::try_from(max_input_report_size).ok())
            .filter(|max_input_report_size| *max_input_report_size > 0)
            .unwrap_or(DEFAULT_INPUT_REPORT_BUFFER_LENGTH);
        self.touch_interfaces.push(XeneonEdgeTouchInterface {
            touch_interface_id: self.next_touch_interface_id,
            hid_device,
            last_seize_result: None,
            touch_elements: Vec::new(),
            contact_tracker: XeneonEdgeTouchContactTracker::default(),
            input_report_buffer: vec![0; input_report_buffer_length].into_boxed_slice(),
        });
        self.next_touch_interface_id += 1;
        self.seize_each_unseized_touch_interface();
    }

    fn remove_touch_interface(&mut self, hid_device_pointer: *const c_void) {
        let Some(touch_interface_index) = self.touch_interface_index(hid_device_pointer) else {
            return;
        };
        let mut touch_interface = self.touch_interfaces.remove(touch_interface_index);
        if let Some(touch_event) = touch_interface.contact_tracker.reset() {
            self.deliver_touch_event(touch_interface.touch_interface_id, touch_event);
        }
        if touch_interface.is_seized() {
            touch_interface.hid_device.close(kIOHIDOptionsTypeNone);
        }
        self.removed_touch_interfaces.push(touch_interface);
        self.publish_xeneon_edge_touchscreen_status();
    }

    fn touch_interface_index(&self, hid_device_pointer: *const c_void) -> Option<usize> {
        self.touch_interfaces.iter().position(|touch_interface| {
            CFRetained::as_ptr(&touch_interface.hid_device).as_ptr().cast_const().cast::<c_void>() == hid_device_pointer
        })
    }

    /// Opens each interface that is not seized with the seize option, then publishes the status.
    fn seize_each_unseized_touch_interface(&mut self) {
        let hid_thread_state_pointer: *mut c_void = (self as *mut Self).cast();
        for touch_interface in self.touch_interfaces.iter_mut().filter(|touch_interface| !touch_interface.is_seized()) {
            let seize_result = touch_interface.hid_device.open(kIOHIDOptionsTypeSeizeDevice);
            if touch_interface.last_seize_result != Some(seize_result) {
                eprintln!(
                    "xeneon_edge_touchscreen: seize of interface {} returned IOReturn {:#x}",
                    touch_interface.touch_interface_id, seize_result
                );
            }
            touch_interface.last_seize_result = Some(seize_result);
            if seize_result != kIOReturnSuccess {
                continue;
            }
            // The element list needs the open interface, so this thread reads it after the seize.
            touch_interface.touch_elements = read_touch_elements(&touch_interface.hid_device);
            let input_report_buffer = NonNull::from(&mut touch_interface.input_report_buffer[0]);
            // SAFETY: the buffer lives in the interface, which this thread keeps for the life of the app.
            // The context is the thread state, which lives for the life of the app.
            unsafe {
                touch_interface.hid_device.register_input_report_callback(
                    input_report_buffer,
                    touch_interface.input_report_buffer.len() as CFIndex,
                    Some(on_xeneon_edge_touch_input_report),
                    hid_thread_state_pointer,
                );
            }
        }
        self.publish_xeneon_edge_touchscreen_status();
    }

    /// Reads the touch elements of the report from the interface and gives them to its tracker in report order.
    fn handle_input_report(&mut self, hid_device_pointer: *const c_void, report_id: u32) {
        let Some(touch_interface_index) = self.touch_interface_index(hid_device_pointer) else {
            return;
        };
        let touch_interface = &mut self.touch_interfaces[touch_interface_index];
        for touch_element in
            touch_interface.touch_elements.iter().filter(|touch_element| touch_element.report_id == report_id)
        {
            let Some(element_value) = read_element_value(&touch_interface.hid_device, &touch_element.hid_element)
            else {
                continue;
            };
            let (logical_min, logical_max) = (touch_element.logical_min, touch_element.logical_max);
            let touch_field = match touch_element.touch_element_kind {
                XeneonEdgeTouchElementKind::ContactId => XeneonEdgeTouchField::ContactId(element_value),
                XeneonEdgeTouchElementKind::X => {
                    XeneonEdgeTouchField::X { value: element_value, logical_min, logical_max }
                }
                XeneonEdgeTouchElementKind::Y => {
                    XeneonEdgeTouchField::Y { value: element_value, logical_min, logical_max }
                }
                XeneonEdgeTouchElementKind::TipSwitch => XeneonEdgeTouchField::TipSwitch(element_value != 0),
            };
            touch_interface.contact_tracker.apply(touch_field);
        }
        let touch_interface_id = touch_interface.touch_interface_id;
        if let Some(touch_event) = touch_interface.contact_tracker.apply(XeneonEdgeTouchField::ReportEnd) {
            self.deliver_touch_event(touch_interface_id, touch_event);
        }
    }

    /// Sends the event to `shelf_edge` in CSS pixels, if the interface owns the touch and the Edge is attached.
    fn deliver_touch_event(&mut self, touch_interface_id: u64, touch_event: XeneonEdgeTouchEvent) {
        if !take_touch_event_from_owning_touch_interface(
            &mut self.touch_owning_interface_id,
            touch_interface_id,
            &touch_event,
        ) {
            return;
        }
        let (touch_phase, x_fraction, y_fraction) = match touch_event {
            XeneonEdgeTouchEvent::Down { x_fraction, y_fraction } => {
                (XeneonEdgeTouchPhase::Down, x_fraction, y_fraction)
            }
            XeneonEdgeTouchEvent::Move { x_fraction, y_fraction } => {
                (XeneonEdgeTouchPhase::Move, x_fraction, y_fraction)
            }
            XeneonEdgeTouchEvent::Up { x_fraction, y_fraction } => (XeneonEdgeTouchPhase::Up, x_fraction, y_fraction),
        };
        if matches!(touch_phase, XeneonEdgeTouchPhase::Down) {
            self.declare_user_activity();
        }
        let Some(xeneon_edge_display_size) = xeneon_edge_display_size_in_points(&self.app_handle) else {
            return;
        };
        let xeneon_edge_touch_payload = XeneonEdgeTouchPayload {
            touch_phase,
            touch_x: x_fraction * xeneon_edge_display_size.width_in_points,
            touch_y: y_fraction * xeneon_edge_display_size.height_in_points,
        };
        let _ = self.app_handle.emit_to(SHELF_EDGE_WINDOW_LABEL, "xeneon_edge_touch", xeneon_edge_touch_payload);
    }

    /// A seized controller sends macOS no pointer events, so a touch does not wake the displays without this call.
    fn declare_user_activity(&mut self) {
        let assertion_name = CFString::from_static_str("Shelf: a touch on the XENEON EDGE");
        // SAFETY: the name is a valid CFString. The assertion id is a field of this state, valid for the call.
        // IOKit reuses the id that an earlier call returned.
        unsafe {
            IOPMAssertionDeclareUserActivity(
                Some(&assertion_name),
                IOPMUserActiveType::Local,
                &mut self.user_activity_assertion_id,
            );
        }
    }

    /// Stores the status and emits `xeneon_edge_touchscreen_status` to `shelf_edge` when it changes.
    fn publish_xeneon_edge_touchscreen_status(&self) {
        let seize_results: Vec<Option<IOReturn>> =
            self.touch_interfaces.iter().map(|touch_interface| touch_interface.last_seize_result).collect();
        let xeneon_edge_touchscreen_status = xeneon_edge_touchscreen_status_from_seize_results(&seize_results);
        let Some(xeneon_edge_touchscreen_status_store) =
            self.app_handle.try_state::<XeneonEdgeTouchscreenStatusStore>()
        else {
            return;
        };
        let Ok(mut stored_status) = xeneon_edge_touchscreen_status_store.xeneon_edge_touchscreen_status.lock() else {
            return;
        };
        if *stored_status == xeneon_edge_touchscreen_status {
            return;
        }
        *stored_status = xeneon_edge_touchscreen_status;
        let _ = self.app_handle.emit_to(
            SHELF_EDGE_WINDOW_LABEL,
            "xeneon_edge_touchscreen_status",
            xeneon_edge_touchscreen_status,
        );
    }
}

/// Returns the input elements of the interface that carry a touch field, in report order.
/// Within each finger collection, the `ContactId` element comes first, because it selects the contact of the other fields.
fn read_touch_elements(hid_device: &IOHIDDevice) -> Vec<XeneonEdgeTouchElement> {
    // SAFETY: no matching dictionary. IOKit returns an array of IOHIDElement.
    let Some(hid_elements) = (unsafe { hid_device.matching_elements(None, kIOHIDOptionsTypeNone) }) else {
        return Vec::new();
    };
    // SAFETY: IOHIDDeviceCopyMatchingElements returns an array whose items are all IOHIDElement.
    let hid_elements = unsafe { CFRetained::cast_unchecked::<CFArray<IOHIDElement>>(hid_elements) };
    let mut touch_elements_by_collection: Vec<(*const IOHIDElement, Vec<XeneonEdgeTouchElement>)> = Vec::new();
    for hid_element in hid_elements.iter() {
        let is_input_element = matches!(
            hid_element.r#type(),
            IOHIDElementType::Input_Misc | IOHIDElementType::Input_Button | IOHIDElementType::Input_Axis
        );
        let touch_element_kind = match (hid_element.usage_page(), hid_element.usage()) {
            (HID_PAGE_GENERIC_DESKTOP, HID_USAGE_X) => XeneonEdgeTouchElementKind::X,
            (HID_PAGE_GENERIC_DESKTOP, HID_USAGE_Y) => XeneonEdgeTouchElementKind::Y,
            (HID_PAGE_DIGITIZER, HID_USAGE_TIP_SWITCH) | (HID_PAGE_BUTTON, HID_USAGE_BUTTON_1) => {
                XeneonEdgeTouchElementKind::TipSwitch
            }
            (HID_PAGE_DIGITIZER, HID_USAGE_CONTACT_IDENTIFIER) => XeneonEdgeTouchElementKind::ContactId,
            _ => continue,
        };
        if !is_input_element {
            continue;
        }
        let collection_pointer =
            hid_element.parent().map_or(std::ptr::null(), |parent| CFRetained::as_ptr(&parent).as_ptr().cast_const());
        let touch_element = XeneonEdgeTouchElement {
            report_id: hid_element.report_id(),
            touch_element_kind,
            logical_min: hid_element.logical_min() as i64,
            logical_max: hid_element.logical_max() as i64,
            hid_element,
        };
        match touch_elements_by_collection.iter_mut().find(|(pointer, _)| *pointer == collection_pointer) {
            Some((_, touch_elements)) => touch_elements.push(touch_element),
            None => touch_elements_by_collection.push((collection_pointer, vec![touch_element])),
        }
    }
    touch_elements_by_collection
        .into_iter()
        .flat_map(|(_, mut touch_elements)| {
            // A stable sort keeps the report order of the other elements.
            touch_elements
                .sort_by_key(|touch_element| touch_element.touch_element_kind != XeneonEdgeTouchElementKind::ContactId);
            touch_elements
        })
        .collect()
}

/// Reads the value of an input element from the last report of the interface.
fn read_element_value(hid_device: &IOHIDDevice, hid_element: &IOHIDElement) -> Option<i64> {
    let mut hid_value = NonNull::<IOHIDValue>::dangling();
    // SAFETY: IOKit writes a valid IOHIDValue into `hid_value` when it returns kIOReturnSuccess.
    // The device owns the value, so this function reads it at once and does not keep it.
    unsafe {
        if hid_device.value(hid_element, NonNull::from(&mut hid_value)) != kIOReturnSuccess {
            return None;
        }
        Some(hid_value.as_ref().integer_value() as i64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LOGICAL_MAX: i64 = 4095;

    fn x(value: i64) -> XeneonEdgeTouchField {
        XeneonEdgeTouchField::X { value, logical_min: 0, logical_max: LOGICAL_MAX }
    }

    fn y(value: i64) -> XeneonEdgeTouchField {
        XeneonEdgeTouchField::Y { value, logical_min: 0, logical_max: LOGICAL_MAX }
    }

    fn fraction(value: i64) -> f64 {
        value as f64 / LOGICAL_MAX as f64
    }

    /// Applies the fields of one report and returns the event that its `ReportEnd` produces.
    fn apply_report(
        contact_tracker: &mut XeneonEdgeTouchContactTracker,
        fields: &[XeneonEdgeTouchField],
    ) -> Option<XeneonEdgeTouchEvent> {
        for field in fields {
            assert_eq!(contact_tracker.apply(*field), None, "only ReportEnd produces events");
        }
        contact_tracker.apply(XeneonEdgeTouchField::ReportEnd)
    }

    fn contact(contact_id: i64, tip_down: bool, x_value: i64, y_value: i64) -> [XeneonEdgeTouchField; 4] {
        [XeneonEdgeTouchField::ContactId(contact_id), XeneonEdgeTouchField::TipSwitch(tip_down), x(x_value), y(y_value)]
    }

    #[test]
    fn tip_down_then_report_end_emits_down_with_fractions() {
        let mut contact_tracker = XeneonEdgeTouchContactTracker::default();
        let event = apply_report(&mut contact_tracker, &contact(0, true, 2048, 1024));
        assert_eq!(event, Some(XeneonEdgeTouchEvent::Down { x_fraction: fraction(2048), y_fraction: fraction(1024) }));
        assert!((fraction(2048) - 0.5001).abs() < 0.0001);
    }

    #[test]
    fn movement_emits_move() {
        let mut contact_tracker = XeneonEdgeTouchContactTracker::default();
        apply_report(&mut contact_tracker, &contact(0, true, 2048, 1024));
        let event = apply_report(&mut contact_tracker, &contact(0, true, 2100, 1000));
        assert_eq!(event, Some(XeneonEdgeTouchEvent::Move { x_fraction: fraction(2100), y_fraction: fraction(1000) }));
    }

    #[test]
    fn report_without_movement_emits_nothing() {
        let mut contact_tracker = XeneonEdgeTouchContactTracker::default();
        apply_report(&mut contact_tracker, &contact(0, true, 2048, 1024));
        assert_eq!(apply_report(&mut contact_tracker, &contact(0, true, 2048, 1024)), None);
    }

    #[test]
    fn tip_up_emits_up_at_last_position() {
        let mut contact_tracker = XeneonEdgeTouchContactTracker::default();
        apply_report(&mut contact_tracker, &contact(0, true, 2048, 1024));
        apply_report(&mut contact_tracker, &contact(0, true, 2100, 1000));
        let event = apply_report(&mut contact_tracker, &contact(0, false, 0, 0));
        assert_eq!(event, Some(XeneonEdgeTouchEvent::Up { x_fraction: fraction(2100), y_fraction: fraction(1000) }));
    }

    #[test]
    fn second_contact_is_ignored_while_first_is_down() {
        let mut contact_tracker = XeneonEdgeTouchContactTracker::default();
        apply_report(&mut contact_tracker, &contact(0, true, 2048, 1024));
        let second_contact_report = [contact(0, true, 2048, 1024), contact(1, true, 300, 300)].concat();
        assert_eq!(apply_report(&mut contact_tracker, &second_contact_report), None);
        let second_contact_moves = [contact(0, true, 2048, 1024), contact(1, true, 400, 400)].concat();
        assert_eq!(apply_report(&mut contact_tracker, &second_contact_moves), None);
    }

    #[test]
    fn lowest_down_contact_is_tracked_when_both_go_down_in_one_report() {
        let mut contact_tracker = XeneonEdgeTouchContactTracker::default();
        let report = [contact(3, true, 300, 300), contact(1, true, 100, 100)].concat();
        let event = apply_report(&mut contact_tracker, &report);
        assert_eq!(event, Some(XeneonEdgeTouchEvent::Down { x_fraction: fraction(100), y_fraction: fraction(100) }));
    }

    #[test]
    fn mouse_interface_button_without_contact_id_is_tracked() {
        let mut contact_tracker = XeneonEdgeTouchContactTracker::default();
        let event = apply_report(&mut contact_tracker, &[XeneonEdgeTouchField::TipSwitch(true), x(10), y(20)]);
        assert_eq!(event, Some(XeneonEdgeTouchEvent::Down { x_fraction: fraction(10), y_fraction: fraction(20) }));
    }

    #[test]
    fn reset_emits_up_for_a_finger_that_was_down() {
        let mut contact_tracker = XeneonEdgeTouchContactTracker::default();
        apply_report(&mut contact_tracker, &contact(0, true, 2048, 1024));
        assert_eq!(
            contact_tracker.reset(),
            Some(XeneonEdgeTouchEvent::Up { x_fraction: fraction(2048), y_fraction: fraction(1024) })
        );
        assert_eq!(contact_tracker.reset(), None);
    }

    #[test]
    fn reset_without_finger_emits_nothing() {
        let mut contact_tracker = XeneonEdgeTouchContactTracker::default();
        assert_eq!(contact_tracker.reset(), None);
    }

    const ANY_TOUCH_POSITION: (f64, f64) = (0.5, 0.5);

    fn down() -> XeneonEdgeTouchEvent {
        XeneonEdgeTouchEvent::Down { x_fraction: ANY_TOUCH_POSITION.0, y_fraction: ANY_TOUCH_POSITION.1 }
    }

    fn up() -> XeneonEdgeTouchEvent {
        XeneonEdgeTouchEvent::Up { x_fraction: ANY_TOUCH_POSITION.0, y_fraction: ANY_TOUCH_POSITION.1 }
    }

    #[test]
    fn second_interface_is_ignored_while_first_interface_owns_the_touch() {
        let mut touch_owning_interface_id = None;
        assert!(take_touch_event_from_owning_touch_interface(&mut touch_owning_interface_id, 1, &down()));
        assert!(!take_touch_event_from_owning_touch_interface(&mut touch_owning_interface_id, 2, &down()));
        assert!(!take_touch_event_from_owning_touch_interface(&mut touch_owning_interface_id, 2, &up()));
        assert!(take_touch_event_from_owning_touch_interface(&mut touch_owning_interface_id, 1, &up()));
        assert!(take_touch_event_from_owning_touch_interface(&mut touch_owning_interface_id, 2, &down()));
    }

    #[test]
    fn status_is_controller_missing_without_interfaces() {
        assert_eq!(
            xeneon_edge_touchscreen_status_from_seize_results(&[]),
            XeneonEdgeTouchscreenStatus::ControllerMissing
        );
    }

    #[test]
    fn status_needs_input_monitoring_when_a_seize_is_not_permitted() {
        let seize_results = [Some(kIOReturnSuccess), Some(kIOReturnNotPermitted as IOReturn), None];
        assert_eq!(
            xeneon_edge_touchscreen_status_from_seize_results(&seize_results),
            XeneonEdgeTouchscreenStatus::NeedsInputMonitoring
        );
    }

    #[test]
    fn status_is_active_when_every_interface_is_seized() {
        let seize_results = [Some(kIOReturnSuccess), Some(kIOReturnSuccess), Some(kIOReturnSuccess)];
        assert_eq!(
            xeneon_edge_touchscreen_status_from_seize_results(&seize_results),
            XeneonEdgeTouchscreenStatus::Active
        );
    }

    #[test]
    fn status_serializes_as_snake_case() {
        let serialized = serde_json::to_string(&XeneonEdgeTouchscreenStatus::NeedsInputMonitoring).unwrap();
        assert_eq!(serialized, "\"needs_input_monitoring\"");
    }
}
