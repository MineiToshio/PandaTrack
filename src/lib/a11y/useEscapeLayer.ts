"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

type EscapeLayer = () => void;

/** Open layers, oldest first. The last one is on top and is the only one an Escape press reaches. */
const openLayers: EscapeLayer[] = [];

function handleKeyDown(event: KeyboardEvent) {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  openLayers[openLayers.length - 1]?.();
}

/**
 * Hands Escape to the topmost open layer only, so closing a calendar or a list never closes the
 * window underneath and throws away what was typed in it.
 *
 * Every window, sheet and floating list registers here while it is open. The single listener sits
 * on `window` in the capture phase because Radix (under Vaul, the mobile modal) listens on
 * `document` in capture: a popup that waited for its own `onKeyDown` would hear about the key after
 * the sheet had already closed. For the same reason an `onKeyDown` cannot handle Escape inside a
 * window: register a layer instead.
 *
 * A window that must not close still registers, with a callback that does nothing: it owns the key,
 * and the layers below stay put.
 *
 * @param isOpen whether the layer is on screen. The position in the stack is taken when it turns
 *   true and survives re-renders.
 * @param onEscape read at press time, so it needs no memoizing.
 */
export function useEscapeLayer(isOpen: boolean, onEscape: () => void) {
  const onEscapeRef = useRef(onEscape);
  useLayoutEffect(() => {
    onEscapeRef.current = onEscape;
  });

  useEffect(() => {
    if (!isOpen) return;
    const layer: EscapeLayer = () => onEscapeRef.current();
    if (openLayers.length === 0) window.addEventListener("keydown", handleKeyDown, true);
    openLayers.push(layer);
    return () => {
      openLayers.splice(openLayers.indexOf(layer), 1);
      if (openLayers.length === 0) window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isOpen]);
}
