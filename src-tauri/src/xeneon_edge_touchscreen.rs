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
    kCFRunLoopDefaultMode, CFDictionary, CFNumber, CFRetained, CFRunLoop, CFRunLoopActivity, CFRunLoopMode,
    CFRunLoopObserver, CFRunLoopObserverContext, CFRunLoopRunResult, CFString,
};
use objc2_io_kit::{
    kIOHIDOptionsTypeNone, kIOHIDOptionsTypeSeizeDevice, kIOHIDProductIDKey, kIOHIDVendorIDKey, kIOReturnNotPermitted,
    kIOReturnSuccess, IOHIDAccessType, IOHIDCheckAccess, IOHIDDevice, IOHIDElementType, IOHIDManager,
    IOHIDRequestAccess, IOHIDRequestType, IOHIDValue, IOPMAssertionDeclareUserActivity, IOPMAssertionID,
    IOPMUserActiveType, IOReturn,
};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::xeneon_edge_display_and_window::{
    xeneon_edge_display_size_in_points, XeneonEdgeDisplaySizeInPoints, SHELF_EDGE_WINDOW_LABEL,
};

/// USB vendor `0x27C0` and product `0x0859`: the `wch.cn TouchScreen` controller in the Edge.
const XENEON_EDGE_TOUCH_CONTROLLER_VENDOR_ID: i64 = 10176;
const XENEON_EDGE_TOUCH_CONTROLLER_PRODUCT_ID: i64 = 2137;

/// The HID thread tries again to seize each interface that it could not seize, at this interval.
const SEIZE_RETRY_INTERVAL_SECONDS: f64 = 3.0;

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
/// IOKit sends the value of an element only when it changes, so a report can carry any subset of these fields.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum XeneonEdgeTouchField {
    /// Selects the finger collection that the next fields describe. Before the first one, fields describe collection 0.
    FingerCollection(usize),
    ContactId(i64),
    X {
        value: i64,
        logical_min: i64,
        logical_max: i64,
    },
    Y {
        value: i64,
        logical_min: i64,
        logical_max: i64,
    },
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

/// The last known state of one finger collection. Each field keeps its value until the controller sends a new one.
#[derive(Debug, Default, Clone, Copy)]
struct XeneonEdgeTouchContact {
    contact_id: i64,
    x_fraction: f64,
    y_fraction: f64,
    tip_down: bool,
}

/// The finger collection that the tracker follows, and the position of the last event it produced for it.
#[derive(Debug, Clone, Copy)]
struct XeneonEdgeTrackedTouchContact {
    finger_collection_key: usize,
    last_x_fraction: f64,
    last_y_fraction: f64,
}

/// Turns the fields of the controller's reports into Down, Move and Up of one finger.
/// Each finger collection of the HID descriptor is one contact. Its state lasts across reports.
/// When no finger is tracked, the tracker follows the down contact with the lowest contact id.
/// A report without a `FingerCollection`, such as a report of the mouse interface, describes collection 0.
/// The tracker produces at most one event, at `ReportEnd`.
#[derive(Debug, Default)]
pub struct XeneonEdgeTouchContactTracker {
    touch_contacts_by_finger_collection: BTreeMap<usize, XeneonEdgeTouchContact>,
    finger_collection_in_report: usize,
    tracked_touch_contact: Option<XeneonEdgeTrackedTouchContact>,
}

impl XeneonEdgeTouchContactTracker {
    pub fn apply(&mut self, field: XeneonEdgeTouchField) -> Option<XeneonEdgeTouchEvent> {
        match field {
            XeneonEdgeTouchField::FingerCollection(finger_collection_key) => {
                self.finger_collection_in_report = finger_collection_key
            }
            XeneonEdgeTouchField::ContactId(contact_id) => self.touch_contact_in_report().contact_id = contact_id,
            XeneonEdgeTouchField::X { value, logical_min, logical_max } => {
                self.touch_contact_in_report().x_fraction = fraction_of_logical_range(value, logical_min, logical_max)
            }
            XeneonEdgeTouchField::Y { value, logical_min, logical_max } => {
                self.touch_contact_in_report().y_fraction = fraction_of_logical_range(value, logical_min, logical_max)
            }
            XeneonEdgeTouchField::TipSwitch(tip_down) => self.touch_contact_in_report().tip_down = tip_down,
            XeneonEdgeTouchField::ReportEnd => {
                self.finger_collection_in_report = 0;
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
        self.touch_contacts_by_finger_collection.entry(self.finger_collection_in_report).or_default()
    }

    fn touch_event_at_report_end(&mut self) -> Option<XeneonEdgeTouchEvent> {
        let Some(tracked_touch_contact) = self.tracked_touch_contact.as_mut() else {
            // `min_by_key` keeps the first of equal contact ids, which is the lowest finger collection key.
            let (&finger_collection_key, touch_contact) = self
                .touch_contacts_by_finger_collection
                .iter()
                .filter(|(_, touch_contact)| touch_contact.tip_down)
                .min_by_key(|(_, touch_contact)| touch_contact.contact_id)?;
            self.tracked_touch_contact = Some(XeneonEdgeTrackedTouchContact {
                finger_collection_key,
                last_x_fraction: touch_contact.x_fraction,
                last_y_fraction: touch_contact.y_fraction,
            });
            return Some(XeneonEdgeTouchEvent::Down {
                x_fraction: touch_contact.x_fraction,
                y_fraction: touch_contact.y_fraction,
            });
        };
        let touch_contact = self
            .touch_contacts_by_finger_collection
            .get(&tracked_touch_contact.finger_collection_key)
            .copied()
            .unwrap_or_default();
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
        // A report that changes only another finger, or repeats the position, produces no event.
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

/// Splits the values of one interface into reports for a `XeneonEdgeTouchContactTracker`.
/// IOKit sends each element value on its own. All values of one report have the same timestamp.
/// A value with a new timestamp ends the report before it. `end_report` ends the last report.
/// Each value names its finger collection: the parent collection of its element.
#[derive(Debug, Default)]
pub struct XeneonEdgeTouchReportAssembler {
    contact_tracker: XeneonEdgeTouchContactTracker,
    timestamp_of_report_in_progress: Option<u64>,
    finger_collection_in_report: Option<usize>,
}

impl XeneonEdgeTouchReportAssembler {
    /// Adds one value. Returns the event of the report before it, if this value starts a new report.
    pub fn add_touch_field(
        &mut self,
        report_timestamp: u64,
        finger_collection_key: usize,
        touch_field: XeneonEdgeTouchField,
    ) -> Option<XeneonEdgeTouchEvent> {
        let touch_event = match self.timestamp_of_report_in_progress {
            Some(timestamp_of_report_in_progress) if timestamp_of_report_in_progress != report_timestamp => {
                self.end_report()
            }
            _ => None,
        };
        self.timestamp_of_report_in_progress = Some(report_timestamp);
        if self.finger_collection_in_report != Some(finger_collection_key) {
            self.contact_tracker.apply(XeneonEdgeTouchField::FingerCollection(finger_collection_key));
            self.finger_collection_in_report = Some(finger_collection_key);
        }
        self.contact_tracker.apply(touch_field);
        touch_event
    }

    /// Ends the report in progress, if there is one, and returns its event.
    pub fn end_report(&mut self) -> Option<XeneonEdgeTouchEvent> {
        self.timestamp_of_report_in_progress.take()?;
        self.finger_collection_in_report = None;
        self.contact_tracker.apply(XeneonEdgeTouchField::ReportEnd)
    }

    /// Forgets the report in progress and every contact. Returns an Up when a finger was down.
    pub fn reset(&mut self) -> Option<XeneonEdgeTouchEvent> {
        self.timestamp_of_report_in_progress = None;
        self.finger_collection_in_report = None;
        self.contact_tracker.reset()
    }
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

/// One HID interface of the touch controller.
struct XeneonEdgeTouchInterface {
    touch_interface_id: u64,
    hid_device: CFRetained<IOHIDDevice>,
    last_seize_result: Option<IOReturn>,
    touch_report_assembler: XeneonEdgeTouchReportAssembler,
}

impl XeneonEdgeTouchInterface {
    fn is_seized(&self) -> bool {
        self.last_seize_result == Some(kIOReturnSuccess)
    }
}

/// The state of the HID thread. Only the HID thread uses it: in its main loop and in the IOKit and run loop callbacks.
/// The callbacks get it through one context pointer, which `run_xeneon_edge_touchscreen_hid_thread` makes once.
struct XeneonEdgeTouchscreenHidThread {
    app_handle: AppHandle,
    hid_thread_run_loop: CFRetained<CFRunLoop>,
    default_run_loop_mode: &'static CFRunLoopMode,
    touch_interfaces: Vec<XeneonEdgeTouchInterface>,
    next_touch_interface_id: u64,
    touch_owning_interface_id: Option<u64>,
    /// The Edge size at the last delivered event. An Up uses it when the Edge is no longer attached.
    last_xeneon_edge_display_size: Option<XeneonEdgeDisplaySizeInPoints>,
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

    // The thread runs for the life of the app, so the state is never freed.
    // Every callback gets `hid_thread_context` as its context. No code makes another pointer to the state.
    let hid_thread_context: *mut c_void = Box::into_raw(Box::new(XeneonEdgeTouchscreenHidThread {
        app_handle,
        hid_thread_run_loop: hid_thread_run_loop.clone(),
        default_run_loop_mode,
        touch_interfaces: Vec::new(),
        next_touch_interface_id: 0,
        touch_owning_interface_id: None,
        last_xeneon_edge_display_size: None,
        user_activity_assertion_id: 0,
    }))
    .cast();

    // Just before the run loop waits, IOKit has sent every queued value. The observer then ends the last report.
    let mut report_end_observer_context = CFRunLoopObserverContext {
        version: 0,
        info: hid_thread_context,
        retain: None,
        release: None,
        copyDescription: None,
    };
    // SAFETY: the callback matches CFRunLoopObserverCallBack. CoreFoundation copies the context during the call.
    let report_end_observer = unsafe {
        CFRunLoopObserver::new(
            None,
            CFRunLoopActivity::BeforeWaiting.0,
            true,
            0,
            Some(on_xeneon_edge_touch_run_loop_before_waiting),
            &mut report_end_observer_context,
        )
    };
    match report_end_observer {
        Some(report_end_observer) => {
            hid_thread_run_loop.add_observer(Some(&report_end_observer), Some(default_run_loop_mode))
        }
        None => eprintln!("xeneon_edge_touchscreen: the run loop observer was not created"),
    }

    // The manager is not opened: this thread opens each interface itself with the seize option.
    let hid_manager = IOHIDManager::new(None, kIOHIDOptionsTypeNone);
    // SAFETY: the matching dictionary has CFString keys and CFNumber values, as IOKit expects.
    // The callbacks match IOHIDDeviceCallback. The context is the thread state, which lives for the life of the app.
    // The manager is scheduled on this run loop, so every callback runs on this thread.
    unsafe {
        hid_manager.set_device_matching(Some(device_matching.as_ref()));
        hid_manager.register_device_matching_callback(Some(on_xeneon_edge_touch_interface_matched), hid_thread_context);
        hid_manager.register_device_removal_callback(Some(on_xeneon_edge_touch_interface_removed), hid_thread_context);
        hid_manager.schedule_with_run_loop(&hid_thread_run_loop, default_run_loop_mode);
    }

    // SAFETY: every access to the thread state is on this thread.
    // No reference from a callback is live outside `run_in_mode`, and none from this loop is live inside it.
    unsafe { hid_thread_state(hid_thread_context) }.publish_xeneon_edge_touchscreen_status();
    loop {
        let run_result = CFRunLoop::run_in_mode(Some(default_run_loop_mode), SEIZE_RETRY_INTERVAL_SECONDS, false);
        if run_result == CFRunLoopRunResult::Finished {
            // The run loop has no sources and returns at once. Wait, so the loop does not spin.
            std::thread::sleep(Duration::from_secs_f64(SEIZE_RETRY_INTERVAL_SECONDS));
        }
        // SAFETY: see the comment before the loop.
        unsafe { hid_thread_state(hid_thread_context) }.seize_each_unseized_touch_interface(hid_thread_context);
    }
}

/// Gives the thread state behind the context pointer.
///
/// # Safety
///
/// `hid_thread_context` is the pointer that `run_xeneon_edge_touchscreen_hid_thread` makes.
/// Call this on the HID thread only, and drop the reference before any other code gets the state.
unsafe fn hid_thread_state<'state>(hid_thread_context: *mut c_void) -> &'state mut XeneonEdgeTouchscreenHidThread {
    unsafe { &mut *hid_thread_context.cast::<XeneonEdgeTouchscreenHidThread>() }
}

/// IOKit calls this once for each interface present at start, and once for each interface plugged in later.
unsafe extern "C-unwind" fn on_xeneon_edge_touch_interface_matched(
    hid_thread_context: *mut c_void,
    _result: IOReturn,
    _sender: *mut c_void,
    hid_device: NonNull<IOHIDDevice>,
) {
    // SAFETY: IOKit calls this on the HID thread, inside `run_in_mode`, with the thread's context.
    // IOKit passes a valid device. `retain` keeps it after the callback returns.
    let (hid_thread_state, hid_device) =
        unsafe { (hid_thread_state(hid_thread_context), CFRetained::retain(hid_device)) };
    hid_thread_state.add_touch_interface(hid_device, hid_thread_context);
}

unsafe extern "C-unwind" fn on_xeneon_edge_touch_interface_removed(
    hid_thread_context: *mut c_void,
    _result: IOReturn,
    _sender: *mut c_void,
    hid_device: NonNull<IOHIDDevice>,
) {
    // SAFETY: IOKit calls this on the HID thread, inside `run_in_mode`, with the thread's context.
    let hid_thread_state = unsafe { hid_thread_state(hid_thread_context) };
    hid_thread_state.remove_touch_interface(hid_device.as_ptr().cast());
}

/// IOKit calls this for each element value of each input report. The sender is the interface that sent it.
unsafe extern "C-unwind" fn on_xeneon_edge_touch_input_value(
    hid_thread_context: *mut c_void,
    _result: IOReturn,
    sender: *mut c_void,
    hid_value: NonNull<IOHIDValue>,
) {
    // SAFETY: IOKit calls this on the HID thread, inside `run_in_mode`, with the thread's context.
    // IOKit passes a valid value for the length of the call.
    let (hid_thread_state, hid_value) = unsafe { (hid_thread_state(hid_thread_context), hid_value.as_ref()) };
    hid_thread_state.handle_input_value(sender.cast_const(), hid_value);
}

/// CoreFoundation calls this just before the HID run loop waits. It ends the last report of each interface.
unsafe extern "C-unwind" fn on_xeneon_edge_touch_run_loop_before_waiting(
    _observer: *mut CFRunLoopObserver,
    _activity: CFRunLoopActivity,
    hid_thread_context: *mut c_void,
) {
    // SAFETY: the observer runs on the HID run loop, inside `run_in_mode`, with the thread's context.
    let hid_thread_state = unsafe { hid_thread_state(hid_thread_context) };
    hid_thread_state.end_report_of_each_touch_interface();
}

impl XeneonEdgeTouchscreenHidThread {
    fn add_touch_interface(&mut self, hid_device: CFRetained<IOHIDDevice>, hid_thread_context: *mut c_void) {
        let hid_device_pointer = CFRetained::as_ptr(&hid_device).as_ptr().cast_const().cast::<c_void>();
        if self.touch_interface_index(hid_device_pointer).is_some() {
            return;
        }
        self.touch_interfaces.push(XeneonEdgeTouchInterface {
            touch_interface_id: self.next_touch_interface_id,
            hid_device,
            last_seize_result: None,
            touch_report_assembler: XeneonEdgeTouchReportAssembler::default(),
        });
        self.next_touch_interface_id += 1;
        self.seize_each_unseized_touch_interface(hid_thread_context);
    }

    fn remove_touch_interface(&mut self, hid_device_pointer: *const c_void) {
        let Some(touch_interface_index) = self.touch_interface_index(hid_device_pointer) else {
            return;
        };
        let mut touch_interface = self.touch_interfaces.remove(touch_interface_index);
        if let Some(touch_event) = touch_interface.touch_report_assembler.reset() {
            self.deliver_touch_event(touch_interface.touch_interface_id, touch_event);
        }
        if touch_interface.is_seized() {
            // SAFETY: this thread scheduled the device on this run loop and mode when it seized the device.
            unsafe {
                touch_interface
                    .hid_device
                    .unschedule_from_run_loop(&self.hid_thread_run_loop, self.default_run_loop_mode);
            }
            touch_interface.hid_device.close(kIOHIDOptionsTypeNone);
        }
        self.publish_xeneon_edge_touchscreen_status();
    }

    fn touch_interface_index(&self, hid_device_pointer: *const c_void) -> Option<usize> {
        self.touch_interfaces.iter().position(|touch_interface| {
            CFRetained::as_ptr(&touch_interface.hid_device).as_ptr().cast_const().cast::<c_void>() == hid_device_pointer
        })
    }

    /// Opens each interface that is not seized with the seize option, then publishes the status.
    fn seize_each_unseized_touch_interface(&mut self, hid_thread_context: *mut c_void) {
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
            // SAFETY: the callback matches IOHIDValueCallback. The context is the thread state, which lives for the
            // life of the app. Scheduling on this thread's run loop makes IOKit call it on this thread.
            unsafe {
                touch_interface
                    .hid_device
                    .register_input_value_callback(Some(on_xeneon_edge_touch_input_value), hid_thread_context);
                touch_interface
                    .hid_device
                    .schedule_with_run_loop(&self.hid_thread_run_loop, self.default_run_loop_mode);
            }
        }
        self.publish_xeneon_edge_touchscreen_status();
    }

    /// Gives a touch value to the report assembler of its interface. Values of other elements are ignored.
    fn handle_input_value(&mut self, hid_device_pointer: *const c_void, hid_value: &IOHIDValue) {
        let Some(touch_interface_index) = self.touch_interface_index(hid_device_pointer) else {
            return;
        };
        let hid_element = hid_value.element();
        let is_input_element = matches!(
            hid_element.r#type(),
            IOHIDElementType::Input_Misc | IOHIDElementType::Input_Button | IOHIDElementType::Input_Axis
        );
        if !is_input_element {
            return;
        }
        let element_value = hid_value.integer_value() as i64;
        let (logical_min, logical_max) = (hid_element.logical_min() as i64, hid_element.logical_max() as i64);
        let touch_field = match (hid_element.usage_page(), hid_element.usage()) {
            (HID_PAGE_GENERIC_DESKTOP, HID_USAGE_X) => {
                XeneonEdgeTouchField::X { value: element_value, logical_min, logical_max }
            }
            (HID_PAGE_GENERIC_DESKTOP, HID_USAGE_Y) => {
                XeneonEdgeTouchField::Y { value: element_value, logical_min, logical_max }
            }
            (HID_PAGE_DIGITIZER, HID_USAGE_TIP_SWITCH) | (HID_PAGE_BUTTON, HID_USAGE_BUTTON_1) => {
                XeneonEdgeTouchField::TipSwitch(element_value != 0)
            }
            (HID_PAGE_DIGITIZER, HID_USAGE_CONTACT_IDENTIFIER) => XeneonEdgeTouchField::ContactId(element_value),
            _ => return,
        };
        // The parent collection of the element is the finger collection that the value describes.
        let finger_collection_key = hid_element
            .parent()
            .map_or(0, |finger_collection| CFRetained::as_ptr(&finger_collection).as_ptr() as usize);
        let touch_interface = &mut self.touch_interfaces[touch_interface_index];
        let touch_interface_id = touch_interface.touch_interface_id;
        if let Some(touch_event) = touch_interface.touch_report_assembler.add_touch_field(
            hid_value.time_stamp(),
            finger_collection_key,
            touch_field,
        ) {
            self.deliver_touch_event(touch_interface_id, touch_event);
        }
    }

    fn end_report_of_each_touch_interface(&mut self) {
        let touch_events: Vec<(u64, XeneonEdgeTouchEvent)> = self
            .touch_interfaces
            .iter_mut()
            .filter_map(|touch_interface| {
                let touch_event = touch_interface.touch_report_assembler.end_report()?;
                Some((touch_interface.touch_interface_id, touch_event))
            })
            .collect();
        for (touch_interface_id, touch_event) in touch_events {
            self.deliver_touch_event(touch_interface_id, touch_event);
        }
    }

    /// Sends the event to `shelf_edge` in CSS pixels, if the interface owns the touch.
    /// A Down needs the Edge to be attached. An Up always follows a delivered Down, with the last known size if necessary.
    fn deliver_touch_event(&mut self, touch_interface_id: u64, touch_event: XeneonEdgeTouchEvent) {
        let xeneon_edge_display_size = xeneon_edge_display_size_in_points(&self.app_handle);
        if xeneon_edge_display_size.is_some() {
            self.last_xeneon_edge_display_size = xeneon_edge_display_size;
        }
        let (touch_phase, x_fraction, y_fraction, xeneon_edge_display_size) = match touch_event {
            XeneonEdgeTouchEvent::Down { x_fraction, y_fraction } => {
                (XeneonEdgeTouchPhase::Down, x_fraction, y_fraction, xeneon_edge_display_size)
            }
            XeneonEdgeTouchEvent::Move { x_fraction, y_fraction } => {
                (XeneonEdgeTouchPhase::Move, x_fraction, y_fraction, xeneon_edge_display_size)
            }
            XeneonEdgeTouchEvent::Up { x_fraction, y_fraction } => {
                (XeneonEdgeTouchPhase::Up, x_fraction, y_fraction, self.last_xeneon_edge_display_size)
            }
        };
        // A Down without the Edge is dropped before it takes the touch, so no Up follows it.
        if matches!(touch_phase, XeneonEdgeTouchPhase::Down) && xeneon_edge_display_size.is_none() {
            return;
        }
        if !take_touch_event_from_owning_touch_interface(
            &mut self.touch_owning_interface_id,
            touch_interface_id,
            &touch_event,
        ) {
            return;
        }
        let Some(xeneon_edge_display_size) = xeneon_edge_display_size else {
            return;
        };
        if matches!(touch_phase, XeneonEdgeTouchPhase::Down) {
            self.declare_user_activity();
        }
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

    /// The fields of one finger. Its finger collection key equals its contact id.
    fn contact(contact_id: i64, tip_down: bool, x_value: i64, y_value: i64) -> [XeneonEdgeTouchField; 5] {
        [
            XeneonEdgeTouchField::FingerCollection(contact_id as usize),
            XeneonEdgeTouchField::ContactId(contact_id),
            XeneonEdgeTouchField::TipSwitch(tip_down),
            x(x_value),
            y(y_value),
        ]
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

    const FINGER_COLLECTION_KEY: usize = 7;

    /// Adds the fields of one report with one timestamp and returns every event that the additions produce.
    fn add_report(
        touch_report_assembler: &mut XeneonEdgeTouchReportAssembler,
        report_timestamp: u64,
        fields: &[XeneonEdgeTouchField],
    ) -> Vec<XeneonEdgeTouchEvent> {
        fields
            .iter()
            .filter_map(|field| touch_report_assembler.add_touch_field(report_timestamp, FINGER_COLLECTION_KEY, *field))
            .collect()
    }

    fn tip_report(tip_down: bool, x_value: i64, y_value: i64) -> [XeneonEdgeTouchField; 3] {
        [XeneonEdgeTouchField::TipSwitch(tip_down), x(x_value), y(y_value)]
    }

    #[test]
    fn new_timestamp_ends_the_report_before_it() {
        let mut touch_report_assembler = XeneonEdgeTouchReportAssembler::default();
        assert_eq!(add_report(&mut touch_report_assembler, 1, &tip_report(true, 100, 200)), vec![]);
        assert_eq!(
            add_report(&mut touch_report_assembler, 2, &tip_report(true, 100, 200)),
            vec![XeneonEdgeTouchEvent::Down { x_fraction: fraction(100), y_fraction: fraction(200) }]
        );
    }

    #[test]
    fn end_report_ends_the_last_report() {
        let mut touch_report_assembler = XeneonEdgeTouchReportAssembler::default();
        add_report(&mut touch_report_assembler, 1, &tip_report(true, 100, 200));
        assert_eq!(
            touch_report_assembler.end_report(),
            Some(XeneonEdgeTouchEvent::Down { x_fraction: fraction(100), y_fraction: fraction(200) })
        );
        assert_eq!(touch_report_assembler.end_report(), None);
    }

    #[test]
    fn short_tap_in_two_queued_reports_gives_down_then_up() {
        let mut touch_report_assembler = XeneonEdgeTouchReportAssembler::default();
        let mut touch_events = add_report(&mut touch_report_assembler, 1, &tip_report(true, 100, 200));
        touch_events.extend(add_report(&mut touch_report_assembler, 2, &tip_report(false, 100, 200)));
        touch_events.extend(touch_report_assembler.end_report());
        assert_eq!(
            touch_events,
            vec![
                XeneonEdgeTouchEvent::Down { x_fraction: fraction(100), y_fraction: fraction(200) },
                XeneonEdgeTouchEvent::Up { x_fraction: fraction(100), y_fraction: fraction(200) },
            ]
        );
    }

    #[test]
    fn up_with_only_a_tip_switch_value_ends_the_finger_of_its_collection() {
        let mut touch_report_assembler = XeneonEdgeTouchReportAssembler::default();
        let down_fields = [XeneonEdgeTouchField::ContactId(1), XeneonEdgeTouchField::TipSwitch(true), x(100), y(200)];
        add_report(&mut touch_report_assembler, 1, &down_fields);
        assert_eq!(
            touch_report_assembler.end_report(),
            Some(XeneonEdgeTouchEvent::Down { x_fraction: fraction(100), y_fraction: fraction(200) })
        );
        // IOKit sends only changed values, so the Up report carries the tip switch and nothing else.
        add_report(&mut touch_report_assembler, 2, &[XeneonEdgeTouchField::TipSwitch(false)]);
        assert_eq!(
            touch_report_assembler.end_report(),
            Some(XeneonEdgeTouchEvent::Up { x_fraction: fraction(100), y_fraction: fraction(200) })
        );
    }

    #[test]
    fn values_of_a_second_collection_leave_the_first_finger_unaffected() {
        const FIRST_FINGER_COLLECTION_KEY: usize = 10;
        const SECOND_FINGER_COLLECTION_KEY: usize = 20;
        let mut touch_report_assembler = XeneonEdgeTouchReportAssembler::default();
        for field in [XeneonEdgeTouchField::ContactId(1), XeneonEdgeTouchField::TipSwitch(true), x(100), y(200)] {
            touch_report_assembler.add_touch_field(1, FIRST_FINGER_COLLECTION_KEY, field);
        }
        touch_report_assembler.end_report();
        for field in [XeneonEdgeTouchField::ContactId(2), XeneonEdgeTouchField::TipSwitch(true), x(900), y(900)] {
            touch_report_assembler.add_touch_field(2, SECOND_FINGER_COLLECTION_KEY, field);
        }
        assert_eq!(touch_report_assembler.end_report(), None);
        for field in [XeneonEdgeTouchField::TipSwitch(false), x(950)] {
            touch_report_assembler.add_touch_field(3, SECOND_FINGER_COLLECTION_KEY, field);
        }
        assert_eq!(touch_report_assembler.end_report(), None);
        touch_report_assembler.add_touch_field(4, FIRST_FINGER_COLLECTION_KEY, x(150));
        assert_eq!(
            touch_report_assembler.end_report(),
            Some(XeneonEdgeTouchEvent::Move { x_fraction: fraction(150), y_fraction: fraction(200) })
        );
    }

    #[test]
    fn each_finger_collection_keeps_its_own_fields() {
        let mut touch_report_assembler = XeneonEdgeTouchReportAssembler::default();
        let first_finger = [XeneonEdgeTouchField::TipSwitch(true), XeneonEdgeTouchField::ContactId(2), x(300), y(300)];
        let second_finger = [XeneonEdgeTouchField::TipSwitch(true), XeneonEdgeTouchField::ContactId(1), x(100), y(100)];
        for field in first_finger {
            touch_report_assembler.add_touch_field(1, 10, field);
        }
        for field in second_finger {
            touch_report_assembler.add_touch_field(1, 20, field);
        }
        assert_eq!(
            touch_report_assembler.end_report(),
            Some(XeneonEdgeTouchEvent::Down { x_fraction: fraction(100), y_fraction: fraction(100) })
        );
    }

    #[test]
    fn assembler_reset_drops_the_report_in_progress_and_emits_up() {
        let mut touch_report_assembler = XeneonEdgeTouchReportAssembler::default();
        add_report(&mut touch_report_assembler, 1, &tip_report(true, 100, 200));
        touch_report_assembler.end_report();
        add_report(&mut touch_report_assembler, 2, &tip_report(true, 900, 900));
        assert_eq!(
            touch_report_assembler.reset(),
            Some(XeneonEdgeTouchEvent::Up { x_fraction: fraction(100), y_fraction: fraction(200) })
        );
        assert_eq!(touch_report_assembler.end_report(), None);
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
