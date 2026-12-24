import { z } from "zod";

/**
 * A payment that was sent and has no known outcome yet. It outlives the screen, a reload and the
 * session, so the same transfer is never sent a second time while nobody knows whether the first one
 * was saved. Each account keeps its own: another one paying in the same tab must not replace it.
 *
 * Only opaque ids are stored, because whoever signs in next shares the storage. The server tells what
 * they stand for to their owner alone.
 */
export type PendingPaymentAttempt = { key: string; storeId: string };

const storageKeyOf = (userId: string) => `pandatrack:payment-attempt:${userId}`;
const storedAttemptSchema = z.object({ key: z.uuid(), storeId: z.string().min(1) });

const UUID_BYTES = 16;

/** `crypto.randomUUID` only exists on secure origins, and a phone on the local network is not one. */
export function createAttemptKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(UUID_BYTES));
  // Version 4, RFC 4122 variant.
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

/** For what storage refused, when it is blocked or full. Only a reload loses it. */
const unstoredAttempts = new Map<string, PendingPaymentAttempt>();

export function writePendingAttempt(userId: string, { key, storeId }: PendingPaymentAttempt): void {
  try {
    sessionStorage.setItem(storageKeyOf(userId), JSON.stringify({ key, storeId }));
    unstoredAttempts.delete(userId);
  } catch {
    unstoredAttempts.set(userId, { key, storeId });
  }
}

export function readPendingAttempt(userId: string): PendingPaymentAttempt | null {
  const unstored = unstoredAttempts.get(userId);
  if (unstored) return unstored;
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(storageKeyOf(userId)) ?? "null");
    return storedAttemptSchema.safeParse(stored).data ?? null;
  } catch {
    return null;
  }
}

/** Forgets one payment whose outcome is known, and never a newer one of the same account. */
export function clearPendingAttempt(userId: string, key: string): void {
  if (readPendingAttempt(userId)?.key !== key) return;
  unstoredAttempts.delete(userId);
  try {
    sessionStorage.removeItem(storageKeyOf(userId));
  } catch {}
}
