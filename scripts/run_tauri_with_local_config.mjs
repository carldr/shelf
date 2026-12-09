// Runs the Tauri CLI. For `dev` and `build`, it also passes src-tauri/tauri.local.conf.json
// when that file exists, so that a local bundle identifier (and later a signing identity)
// stays out of the repository. Tauri merges the local file over tauri.conf.json.
// On macOS, a successful release `build` also installs Shelf.app in /Applications.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, rmSync, statSync } from "node:fs";
import path from "node:path";

const TAURI_LOCAL_CONFIG_PATH = "src-tauri/tauri.local.conf.json";
const SUBCOMMANDS_THAT_READ_CONFIG = new Set(["dev", "build"]);
/** Cargo writes to CARGO_TARGET_DIR when it is set, so the bundle is there too. */
const BUILT_SHELF_APP_PATH = path.join(
  process.env.CARGO_TARGET_DIR ?? "src-tauri/target",
  "release/bundle/macos/Shelf.app",
);
const INSTALLED_SHELF_APP_PATH = "/Applications/Shelf.app";
const INSTALLED_SHELF_EXECUTABLE_PATH = `${INSTALLED_SHELF_APP_PATH}/Contents/MacOS/shelf`;

const tauri_arguments = process.argv.slice(2);
if (SUBCOMMANDS_THAT_READ_CONFIG.has(tauri_arguments[0]) && existsSync(TAURI_LOCAL_CONFIG_PATH)) {
  tauri_arguments.push("--config", TAURI_LOCAL_CONFIG_PATH);
}

// The bundler runs `xattr -cr`. Put /usr/bin first, because another `xattr` on PATH, such as the one from the
// Python xattr package, does not accept -r and makes the bundle step fail.
const tauri_environment =
  process.platform === "darwin" ? { ...process.env, PATH: `/usr/bin:${process.env.PATH ?? ""}` } : process.env;

// pnpm puts node_modules/.bin on PATH for package scripts, so "tauri" is the project's CLI.
const build_start_ms = Date.now();
const tauri_result = spawnSync("tauri", tauri_arguments, {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: tauri_environment,
});
const tauri_exit_status = tauri_result.status ?? 1;

// The bundle must come from this build. An older bundle from a failed build is not installed.
const is_release_build = tauri_arguments[0] === "build" && !tauri_arguments.includes("--debug");
if (
  tauri_exit_status === 0 &&
  is_release_build &&
  process.platform === "darwin" &&
  existsSync(BUILT_SHELF_APP_PATH) &&
  statSync(BUILT_SHELF_APP_PATH).mtimeMs >= build_start_ms
) {
  install_built_shelf_app();
}
process.exit(tauri_exit_status);

/** Quits the installed Shelf, then replaces /Applications/Shelf.app with the new build. */
function install_built_shelf_app() {
  const installed_shelf_process_ids = find_installed_shelf_process_ids();
  for (const installed_shelf_process_id of installed_shelf_process_ids) {
    process.kill(installed_shelf_process_id, "SIGTERM");
  }
  wait_until_processes_end(installed_shelf_process_ids);
  rmSync(INSTALLED_SHELF_APP_PATH, { recursive: true, force: true });
  cpSync(BUILT_SHELF_APP_PATH, INSTALLED_SHELF_APP_PATH, { recursive: true, verbatimSymlinks: true });
  console.log(`Installed ${INSTALLED_SHELF_APP_PATH}. Start it with: open ${INSTALLED_SHELF_APP_PATH}`);
}

/** Only the process whose executable path is exactly the installed Shelf's, so a dev build keeps running. */
function find_installed_shelf_process_ids() {
  const process_list = execFileSync("ps", ["-axo", "pid=,comm="], { encoding: "utf8" });
  return process_list
    .split("\n")
    .map((process_line) => process_line.trim().match(/^(\d+)\s+(.+)$/))
    .filter((process_match) => process_match !== null && process_match[2] === INSTALLED_SHELF_EXECUTABLE_PATH)
    .map((process_match) => Number(process_match[1]));
}

/** Waits up to 5 s for the processes to end. */
function wait_until_processes_end(process_ids) {
  const wait_end_ms = Date.now() + 5_000;
  while (process_ids.some(is_process_running) && Date.now() < wait_end_ms) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
}

function is_process_running(process_id) {
  try {
    process.kill(process_id, 0);
    return true;
  } catch {
    return false;
  }
}
