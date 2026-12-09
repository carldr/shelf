import { SpotifyWebApiError, type SpotifyWebApiClient } from "./spotify_web_api_client";

/** How long Shelf waits for a freshly opened Spotify app to register as a device. */
const SPOTIFY_APP_STARTUP_TIMEOUT_MS = 15_000;
const SPOTIFY_DEVICE_POLL_INTERVAL_MS = 1_000;

export interface SpotifyPlaybackDevice {
  id: string | null;
  name: string;
  type: string;
  is_active: boolean;
}

export interface SpotifyAlbumPlaybackDependencies {
  spotify_web_api_client: Pick<SpotifyWebApiClient, "get_json" | "send_request">;
  /** This machine's hostname, such as "Office-Computer.local". */
  hostname: string;
  /** Starts the Spotify app on this computer, so that it registers as a device. */
  launch_spotify_app: (spotify_album_uri: string) => Promise<void>;
  wait_milliseconds: (milliseconds: number) => Promise<void>;
}

/** Lowercase letters and digits only, so "Office Computer" matches "Office-Computer". */
function normalise_device_name(device_name: string): string {
  return device_name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** The hostname up to its first dot: "office-computer.example.net" and "Office-Computer.local" both lose their domain. */
function hostname_without_domain(hostname: string): string {
  return hostname.split(".")[0];
}

/**
 * The active device if there is one, otherwise the Spotify app on this computer.
 * The Spotify desktop app names its device after the computer, so the device name is compared
 * with the hostname without its domain, ignoring case and punctuation. When no name matches
 * and there is only one computer, that computer is used.
 */
export function choose_spotify_playback_device(
  spotify_playback_devices: readonly SpotifyPlaybackDevice[],
  hostname: string,
): string | null {
  const active_device = spotify_playback_devices.find((device) => device.is_active && device.id);
  if (active_device) {
    return active_device.id;
  }
  const computers = spotify_playback_devices.filter((device) => device.type === "Computer" && device.id);
  const normalised_hostname = normalise_device_name(hostname_without_domain(hostname));
  const this_computer = computers.find((device) => normalise_device_name(device.name) === normalised_hostname);
  if (this_computer) {
    return this_computer.id;
  }
  return computers.length === 1 ? computers[0].id : null;
}

async function fetch_spotify_playback_devices(
  spotify_web_api_client: SpotifyAlbumPlaybackDependencies["spotify_web_api_client"],
): Promise<SpotifyPlaybackDevice[]> {
  const device_list = await spotify_web_api_client.get_json<{ devices: SpotifyPlaybackDevice[] }>("/me/player/devices");
  return device_list.devices;
}

/**
 * Starts `spotify_album_uri` from `start_spotify_track_uri`, or from its first track when that is null.
 * Playback starts `start_position_ms` into that track.
 * Without a usable device, it starts the Spotify app, waits for this computer to appear as
 * a device, and then plays there.
 */
export async function play_spotify_album(
  spotify_album_uri: string,
  dependencies: SpotifyAlbumPlaybackDependencies,
  start_spotify_track_uri: string | null = null,
  start_position_ms = 0,
): Promise<void> {
  let device_id = choose_spotify_playback_device(
    await fetch_spotify_playback_devices(dependencies.spotify_web_api_client),
    dependencies.hostname,
  );
  if (!device_id) {
    await dependencies.launch_spotify_app(spotify_album_uri);
    for (
      let waited_ms = 0;
      !device_id && waited_ms < SPOTIFY_APP_STARTUP_TIMEOUT_MS;
      waited_ms += SPOTIFY_DEVICE_POLL_INTERVAL_MS
    ) {
      await dependencies.wait_milliseconds(SPOTIFY_DEVICE_POLL_INTERVAL_MS);
      device_id = choose_spotify_playback_device(
        await fetch_spotify_playback_devices(dependencies.spotify_web_api_client),
        dependencies.hostname,
      );
    }
  }
  if (!device_id) {
    throw new SpotifyWebApiError(404, "NO_ACTIVE_DEVICE", "No Spotify device appeared.");
  }
  await dependencies.spotify_web_api_client.send_request(
    `/me/player/play?device_id=${encodeURIComponent(device_id)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        context_uri: spotify_album_uri,
        ...(start_spotify_track_uri ? { offset: { uri: start_spotify_track_uri } } : {}),
        ...(start_position_ms > 0 ? { position_ms: start_position_ms } : {}),
      }),
    },
  );
}

/** Pauses playback on the active device. */
export async function pause_spotify_playback(
  spotify_web_api_client: Pick<SpotifyWebApiClient, "send_request">,
): Promise<void> {
  await spotify_web_api_client.send_request("/me/player/pause", { method: "PUT" });
}

/** Resumes playback on the active device, from where it paused. Without a body, Spotify keeps the context and the position. */
export async function resume_spotify_playback(
  spotify_web_api_client: Pick<SpotifyWebApiClient, "send_request">,
): Promise<void> {
  await spotify_web_api_client.send_request("/me/player/play", { method: "PUT" });
}

/** Skips to the next track in the queue on the active device. */
export async function skip_spotify_playback_to_next_track(
  spotify_web_api_client: Pick<SpotifyWebApiClient, "send_request">,
): Promise<void> {
  await spotify_web_api_client.send_request("/me/player/next", { method: "POST" });
}

/** Moves the current track on the active device back to its start. */
export async function seek_spotify_playback_to_track_start(
  spotify_web_api_client: Pick<SpotifyWebApiClient, "send_request">,
): Promise<void> {
  await spotify_web_api_client.send_request("/me/player/seek?position_ms=0", { method: "PUT" });
}

/** Skips to the previous track in the queue on the active device. */
export async function skip_spotify_playback_to_previous_track(
  spotify_web_api_client: Pick<SpotifyWebApiClient, "send_request">,
): Promise<void> {
  await spotify_web_api_client.send_request("/me/player/previous", { method: "POST" });
}

/**
 * Whether Spotify refused the command for a reason other than a free account,
 * for example a pause while playback is already paused.
 */
export function is_spotify_playback_command_refused(playback_error: unknown): boolean {
  return (
    playback_error instanceof SpotifyWebApiError &&
    playback_error.http_status === 403 &&
    playback_error.spotify_reason !== "PREMIUM_REQUIRED"
  );
}

/** A short message for the shelf, for the playback errors a user can act on. `failed_action_text` names what failed. */
export function describe_spotify_playback_error(
  playback_error: unknown,
  failed_action_text = "play the album",
): string {
  if (playback_error instanceof SpotifyWebApiError) {
    if (playback_error.spotify_reason === "NO_ACTIVE_DEVICE") {
      return "No Spotify device is available. Open Spotify and try again.";
    }
    if (playback_error.spotify_reason === "PREMIUM_REQUIRED") {
      return `Shelf needs Spotify Premium to ${failed_action_text}.`;
    }
    if (is_spotify_playback_command_refused(playback_error)) {
      return `Spotify refused to ${failed_action_text}.`;
    }
  }
  return `Spotify could not ${failed_action_text}: ${playback_error instanceof Error ? playback_error.message : String(playback_error)}`;
}
