"use client";

import { useCallback, useEffect, useRef } from "react";
import { toLocalIsoDateString } from "@/lib/domainDate";

/**
 * Whether something the server sent arrived on this same day. It never says which day that is: the
 * collector's own civil day depends on a zone only the server knows, so this only compares two
 * moments of the device's clock.
 */
export function useReceivedToday(payload: unknown): () => boolean {
  const receivedOn = useRef<string | null>(null);
  useEffect(() => {
    receivedOn.current = toLocalIsoDateString(new Date());
  }, [payload]);
  return useCallback(() => receivedOn.current === toLocalIsoDateString(new Date()), []);
}
