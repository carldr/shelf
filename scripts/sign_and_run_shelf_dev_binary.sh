#!/bin/sh
# Cargo runs this in place of each binary it starts, which includes the app under `pnpm tauri dev`.
# It signs the binary with the identity and identifier in src-tauri/tauri.local.conf.json, then starts it.
# A stable signature lets the Keychain keep "Always Allow" across rebuilds. Without the local settings,
# the binary keeps its ad-hoc signature, and the Keychain asks again after each rebuild.
# It then starts a small launcher, which replaces itself with the binary and makes the binary its own responsible process.
# Without the launcher, macOS asks for Input Monitoring for the terminal app, not for Shelf.
set -eu

shelf_binary_path="$1"
shift
script_directory="$(dirname "$0")"
tauri_local_config_path="$script_directory/../src-tauri/tauri.local.conf.json"
launcher_source_path="$script_directory/shelf_dev_binary_responsibility_disclaiming_launcher.c"
launcher_binary_directory="$script_directory/../src-tauri/target/shelf_dev_launcher"
launcher_binary_path="$launcher_binary_directory/shelf_dev_binary_responsibility_disclaiming_launcher"

if codesign_identity=$(plutil -extract bundle.macOS.signingIdentity raw -o - "$tauri_local_config_path" 2>/dev/null) &&
  bundle_identifier=$(plutil -extract identifier raw -o - "$tauri_local_config_path" 2>/dev/null); then
  codesign --force --sign "$codesign_identity" --identifier "$bundle_identifier" "$shelf_binary_path" 2>/dev/null ||
    echo "sign_and_run_shelf_dev_binary.sh: codesign failed; the binary keeps its ad-hoc signature." >&2
fi

if [ ! -x "$launcher_binary_path" ] || [ "$launcher_source_path" -nt "$launcher_binary_path" ]; then
  # Compile to a temporary name, then rename, so that a parallel run never starts a half-written file.
  if mkdir -p "$launcher_binary_directory" &&
    clang -O2 -o "$launcher_binary_path.$$" "$launcher_source_path" &&
    mv -f "$launcher_binary_path.$$" "$launcher_binary_path"; then
    :
  else
    rm -f "$launcher_binary_path.$$"
    echo "sign_and_run_shelf_dev_binary.sh: the launcher build failed; Input Monitoring is asked for the terminal app." >&2
  fi
fi

if [ -x "$launcher_binary_path" ]; then
  exec "$launcher_binary_path" "$shelf_binary_path" "$@"
fi
exec "$shelf_binary_path" "$@"
