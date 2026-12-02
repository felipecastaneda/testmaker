/**
 * A page opened before a deploy still calls the old server actions, which the new server no
 * longer has. Next.js then throws "Server Action … was not found on the server". Instead of a
 * spinner that never stops, tell people to reload (their work is saved on the server).
 */

export const APP_UPDATED = "TestMaker was just updated. Reload the page (your work is saved) and try again.";
export const APP_UPDATED_EVENT = "testmaker:updated";

export function isStaleDeployment(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /Server Action .* was not found on the server|Failed to find Server Action|failed-to-find-server-action/i.test(message);
}

/** Show the "reload" banner (see UpdateBanner). Browser only. */
export function announceAppUpdated(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(APP_UPDATED_EVENT));
}
