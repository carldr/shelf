import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// Tauri loads the dev server from a fixed port and expects it to fail if the port is taken.
export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // The webview has no attached console, so its output goes to the `pnpm tauri dev` terminal.
    forwardConsole: { unhandledErrors: true, logLevels: ["error", "warn", "info", "log"] },
  },
  build: {
    target: "safari16",
    // Each window loads its own page: the hidden `shelf_app_state` owner and the `shelf_popup` view.
    rolldownOptions: {
      input: {
        shelf_app_state: fileURLToPath(new URL("shelf_app_state.html", import.meta.url)),
        shelf_popup: fileURLToPath(new URL("shelf_popup.html", import.meta.url)),
      },
    },
  },
});
