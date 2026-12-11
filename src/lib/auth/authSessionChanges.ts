import { authClient } from "./auth-client";

export const AUTH_CHANGE_STORAGE_KEY = "pandatrack:analytics:auth-change";
const BETTER_AUTH_STORAGE_KEY = "better-auth.message";

export function isAuthSessionStorageEvent(event: StorageEvent): boolean {
  return event.key === AUTH_CHANGE_STORAGE_KEY || event.key === BETTER_AUTH_STORAGE_KEY;
}

export async function getFreshBrowserSession() {
  return authClient.getSession({ query: { disableRefresh: true, disableCookieCache: true } });
}
