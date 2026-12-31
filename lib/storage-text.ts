// Where the rider's data is kept, said the same way everywhere (v0.9.0, D3): on this device, and,
// where the app offers sync, that turning it on keeps a locked copy on the server too. Never "only on
// this phone" or "never sent anywhere" where sync can be on; never a word about sync where there is none.

export const GPS_TEXT =
  "Start follows you on the map with GPS. We use your location to find a route from where you are or to reroute you. To avoid cobblestones, we send the start and end of that bike leg to BRouter. History saves the path you rode on this device.";
export const SAVED_TEXT = "Saved places are stored on this device.";
export const HISTORY_TEXT =
  "This device saves each trip and the path you rode. For CSV export, we send the start and end once to look up missing street addresses. You choose where to share the file. Tap a trip for its map or swipe left to delete it.";
/** Settings' Backup group while sync is on (syncing or paused included). */
export const BACKUP_SYNC_TEXT =
  "Sync sends a locked copy of your trips, saved places and settings to the server. Save a backup for a separate copy you can restore.";
/** Added where the app offers sync: what turning it on means, not whether the last round worked. */
export const SYNC_COPY_TEXT = "With sync on, Velobahn also saves a locked copy on the server.";

/** One of the notes above, with the sync sentence where sync is offered. */
export const withSyncCopy = (text: string, offered: boolean) => (offered ? `${text} ${SYNC_COPY_TEXT}` : text);
