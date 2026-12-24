import { after } from "next/server";
import { getPostHogClient } from "@/lib/analytics/posthog-server";
import { afterPaymentCommit } from "./storePaymentMutations";

/**
 * Reports a payment event once the response is on its way.
 *
 * Flushing is a network round trip that can hang for the client's whole timeout, and by now the money
 * is already saved: waiting for it would make a finished payment look stuck.
 */
export async function trackPaymentEvent(
  userId: string,
  event: string,
  properties: Record<string, string | number | boolean> = {},
): Promise<void> {
  await afterPaymentCommit(event, () =>
    after(async () => {
      await afterPaymentCommit(event, async () => {
        const client = getPostHogClient();
        client.capture({ distinctId: userId, event, properties });
        await client.shutdown();
      });
    }),
  );
}
