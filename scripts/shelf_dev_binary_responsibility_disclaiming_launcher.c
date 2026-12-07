// Replaces itself with the Shelf dev binary, and makes that binary its own responsible process.
// Usage: shelf_dev_binary_responsibility_disclaiming_launcher <binary_path> [argument ...]
//
// macOS charges privacy permissions, such as Input Monitoring, to the "responsible process".
// Under `pnpm tauri dev`, that process is the terminal app. The private call
// `responsibility_spawnattrs_setdisclaim` makes the new program its own responsible process,
// so macOS asks for the permission for the signed Shelf dev binary.
//
// POSIX_SPAWN_SETEXEC makes posix_spawn replace this process, as exec does. Shelf keeps this process id,
// so the SIGKILL that `pnpm tauri dev` sends on a rebuild stops Shelf itself, and no Shelf is left running.

#include <spawn.h>
#include <stdio.h>
#include <string.h>

extern char **environ;
extern int responsibility_spawnattrs_setdisclaim(posix_spawnattr_t *, int);

int main(int argc, char **argv) {
  if (argc < 2) {
    fprintf(stderr, "usage: %s <binary_path> [argument ...]\n", argv[0]);
    return 2;
  }

  posix_spawnattr_t spawn_attributes;
  int result = posix_spawnattr_init(&spawn_attributes);
  if (result == 0) {
    result = posix_spawnattr_setflags(&spawn_attributes, POSIX_SPAWN_SETEXEC);
  }
  if (result == 0) {
    result = responsibility_spawnattrs_setdisclaim(&spawn_attributes, 1);
  }
  if (result != 0) {
    fprintf(stderr, "%s: cannot set the spawn attributes: %s\n", argv[0], strerror(result));
    return 1;
  }

  // On success, posix_spawn does not return.
  result = posix_spawn(NULL, argv[1], NULL, &spawn_attributes, &argv[1], environ);
  fprintf(stderr, "%s: cannot start %s: %s\n", argv[0], argv[1], strerror(result));
  return 127;
}
