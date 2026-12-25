"use client";

import { useEffect, useState } from "react";

const TOUCH_POINTER_QUERY = "(pointer: coarse)";

/** Input types that take focus without bringing up the on-screen keyboard. */
const KEYBOARDLESS_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

/** Long enough for a tap that moves focus off a field to land before the layout changes. */
const KEYBOARD_CLOSE_DELAY_MS = 150;

function opensKeyboard(element: EventTarget | null): boolean {
  if (element instanceof HTMLTextAreaElement) return !element.readOnly;
  if (element instanceof HTMLInputElement) {
    return !element.readOnly && element.inputMode !== "none" && !KEYBOARDLESS_INPUT_TYPES.has(element.type);
  }
  return element instanceof HTMLElement && element.isContentEditable;
}

/**
 * True while a touch device has a text field focused, which is when its keyboard is up. Focus is the
 * signal because the viewport does not report the keyboard the same way across mobile browsers.
 */
export function useTouchTextEntry(pathname: string): boolean {
  const [isTyping, setIsTyping] = useState(false);

  useEffect(() => {
    if (!window.matchMedia?.(TOUCH_POINTER_QUERY).matches) return;

    let closeTimer: number | undefined;
    const update = (focused: EventTarget | null) => {
      window.clearTimeout(closeTimer);
      if (opensKeyboard(focused)) {
        setIsTyping(true);
      } else {
        closeTimer = window.setTimeout(() => setIsTyping(false), KEYBOARD_CLOSE_DELAY_MS);
      }
    };
    const handleFocusIn = (event: FocusEvent) => update(event.target);
    const handleFocusOut = (event: FocusEvent) => update(event.relatedTarget);

    // A route change can remove the focused field without any focus event.
    update(document.activeElement);
    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("focusout", handleFocusOut);
    return () => {
      window.clearTimeout(closeTimer);
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("focusout", handleFocusOut);
    };
  }, [pathname]);

  return isTyping;
}
