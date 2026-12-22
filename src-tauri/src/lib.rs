mod album_cover_thumbnail_and_colour;
mod oauth_loopback_callback_server;
mod spotify_app_launcher;
mod spotify_refresh_token_keychain;
mod tray_icon_and_shelf_popup_window;
#[cfg(target_os = "macos")]
mod xeneon_edge_display_and_window;
#[cfg(target_os = "macos")]
mod xeneon_edge_touchscreen;

pub fn run() {
    let builder = tauri::Builder::default();
    // This registers the tauri-nspanel plugin. PanelBuilder in xeneon_edge_display_and_window.rs creates the shelf_edge panel.
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_nspanel::init());
    builder
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_os::init())
        // The webview cannot read Retry-After from a cross-origin response, so Spotify Web API requests go through Rust.
        .plugin(tauri_plugin_http::init())
        // On macOS, starting at login installs a Launch Agent plist under ~/Library/LaunchAgents.
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        // The share icon on the open cover writes the link to the current track from the shelf window that was tapped.
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            // Accessory apps have no Dock icon and no app menu; the tray icon is the only entry point.
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            tray_icon_and_shelf_popup_window::install_tray_icon_and_shelf_popup_window_behaviour(app)?;
            #[cfg(target_os = "macos")]
            xeneon_edge_display_and_window::install_shelf_edge_window(app)?;
            #[cfg(target_os = "macos")]
            xeneon_edge_touchscreen::start_xeneon_edge_touchscreen(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            tray_icon_and_shelf_popup_window::hide_shelf_popup_command,
            tray_icon_and_shelf_popup_window::quit_shelf_command,
            tray_icon_and_shelf_popup_window::show_shelf_popup_settings_command,
            spotify_refresh_token_keychain::save_spotify_refresh_token,
            spotify_refresh_token_keychain::load_spotify_refresh_token,
            spotify_refresh_token_keychain::delete_spotify_refresh_token,
            oauth_loopback_callback_server::run_spotify_oauth_loopback_authorization,
            album_cover_thumbnail_and_colour::write_album_cover_thumbnail_and_sample_colour,
            spotify_app_launcher::launch_spotify_app_in_background,
            #[cfg(target_os = "macos")]
            xeneon_edge_display_and_window::get_xeneon_edge_display_state_command,
            #[cfg(target_os = "macos")]
            xeneon_edge_touchscreen::get_xeneon_edge_touchscreen_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Shelf");
}
