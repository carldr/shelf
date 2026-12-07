// Starts the Shelf dev binary as its own responsible process.
// Usage: shelf_dev_binary_responsibility_disclaiming_launcher <binary_path> [argument ...]
//
// macOS charges privacy permissions, such as Input Monitoring, to the "responsible process".
// Under `pnpm tauri dev`, that process is the terminal app. The private call
// `responsibility_spawnattrs_setdisclaim` makes the child its own responsible process,
// so macOS asks for the permission for the signed Shelf dev binary.
//
// The launcher passes the binary path as argv[0] and gives the child the same environment.
// It forwards SIGINT, SIGTERM and SIGHUP to the child.
// SIGKILL cannot be forwarded, and `pnpm tauri dev` stops the app with SIGKILL.
// So the launcher also watches its parent process. When the parent exits, the launcher sends SIGTERM
// to the child, waits 2 seconds, and then sends SIGKILL.
// It exits with the exit status of the child, or with 128 plus the signal number.

#include <errno.h>
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/event.h>
#include <time.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;
extern int responsibility_spawnattrs_setdisclaim(posix_spawnattr_t *, int);

static volatile sig_atomic_t child_process_id = 0;

static const int seconds_to_wait_after_sigterm = 2;

static void forward_signal_to_child(int signal_number) {
  if (child_process_id > 0) {
    kill((pid_t)child_process_id, signal_number);
  }
}

int main(int argc, char **argv) {
  if (argc < 2) {
    fprintf(stderr, "usage: %s <binary_path> [argument ...]\n", argv[0]);
    return 2;
  }

  // Block the signals until the child process id is known, so that no signal is lost.
  // The child starts with the previous signal mask, so that it does not inherit the blocked signals.
  sigset_t forwarded_signals, previous_signals;
  sigemptyset(&forwarded_signals);
  sigaddset(&forwarded_signals, SIGINT);
  sigaddset(&forwarded_signals, SIGTERM);
  sigaddset(&forwarded_signals, SIGHUP);
  sigprocmask(SIG_BLOCK, &forwarded_signals, &previous_signals);

  posix_spawnattr_t spawn_attributes;
  int result = posix_spawnattr_init(&spawn_attributes);
  if (result == 0) {
    result = posix_spawnattr_setsigmask(&spawn_attributes, &previous_signals);
  }
  if (result == 0) {
    result = posix_spawnattr_setflags(&spawn_attributes, POSIX_SPAWN_SETSIGMASK);
  }
  if (result == 0) {
    result = responsibility_spawnattrs_setdisclaim(&spawn_attributes, 1);
  }
  if (result != 0) {
    fprintf(stderr, "%s: cannot set the spawn attributes: %s\n", argv[0], strerror(result));
    return 1;
  }

  pid_t spawned_process_id;
  result = posix_spawn(&spawned_process_id, argv[1], NULL, &spawn_attributes, &argv[1], environ);
  if (result != 0) {
    fprintf(stderr, "%s: cannot start %s: %s\n", argv[0], argv[1], strerror(result));
    return 127;
  }
  child_process_id = spawned_process_id;

  struct sigaction forward_action;
  memset(&forward_action, 0, sizeof forward_action);
  forward_action.sa_handler = forward_signal_to_child;
  sigemptyset(&forward_action.sa_mask);
  sigaction(SIGINT, &forward_action, NULL);
  sigaction(SIGTERM, &forward_action, NULL);
  sigaction(SIGHUP, &forward_action, NULL);
  sigprocmask(SIG_SETMASK, &previous_signals, NULL);

  // Wait until the child or the parent process exits.
  pid_t parent_process_id = getppid();
  int parent_has_exited = parent_process_id == 1;
  int child_has_exited = 0;
  int kernel_queue = kqueue();
  if (kernel_queue >= 0 && !parent_has_exited) {
    struct kevent watch_event;
    EV_SET(&watch_event, spawned_process_id, EVFILT_PROC, EV_ADD | EV_ONESHOT, NOTE_EXIT, 0, NULL);
    if (kevent(kernel_queue, &watch_event, 1, NULL, 0, NULL) < 0) {
      child_has_exited = 1;
    }
    EV_SET(&watch_event, parent_process_id, EVFILT_PROC, EV_ADD | EV_ONESHOT, NOTE_EXIT, 0, NULL);
    if (kevent(kernel_queue, &watch_event, 1, NULL, 0, NULL) < 0) {
      parent_has_exited = 1;
    }
  }
  while (kernel_queue >= 0 && !parent_has_exited && !child_has_exited) {
    struct kevent exit_event;
    int event_count = kevent(kernel_queue, NULL, 0, &exit_event, 1, NULL);
    if (event_count < 0 && errno == EINTR) {
      continue;
    }
    if (event_count > 0 && exit_event.ident == (uintptr_t)parent_process_id) {
      parent_has_exited = 1;
    } else {
      child_has_exited = 1;
    }
  }

  int wait_status;
  if (parent_has_exited && !child_has_exited) {
    kill(spawned_process_id, SIGTERM);
    struct timespec poll_interval = {0, 50 * 1000 * 1000};
    for (int poll_count = 0; poll_count < seconds_to_wait_after_sigterm * 20; poll_count++) {
      if (waitpid(spawned_process_id, &wait_status, WNOHANG) == spawned_process_id) {
        goto child_has_been_reaped;
      }
      nanosleep(&poll_interval, NULL);
    }
    kill(spawned_process_id, SIGKILL);
  }
  while (waitpid(spawned_process_id, &wait_status, 0) < 0) {
    if (errno != EINTR) {
      perror(argv[0]);
      return 1;
    }
  }

child_has_been_reaped:
  if (WIFEXITED(wait_status)) {
    return WEXITSTATUS(wait_status);
  }
  if (WIFSIGNALED(wait_status)) {
    return 128 + WTERMSIG(wait_status);
  }
  return 1;
}
