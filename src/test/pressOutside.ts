import { act, fireEvent } from "@testing-library/react";

/**
 * Presses the dimmed area around the topmost dialog, the way a mouse or a finger does it.
 *
 * On the desktop dialog and the hand-made sheet that area is the `presentation` element; on the
 * Vaul sheet it is the overlay, and the dismissal is decided by Radix's own document listener.
 */
export async function pressOutside(pointerType: "mouse" | "touch" = "mouse"): Promise<void> {
  // Radix starts listening for outside presses one tick after the layer mounts.
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  const backdrops = document.querySelectorAll('[data-vaul-overlay], [role="presentation"]');
  const backdrop = backdrops[backdrops.length - 1];
  if (!backdrop) throw new Error("There is no open dialog to press outside of");
  fireEvent.pointerDown(backdrop, { pointerType, button: 0 });
  fireEvent.mouseDown(backdrop);
  fireEvent.pointerUp(backdrop, { pointerType, button: 0 });
  fireEvent.mouseUp(backdrop);
  // Radix waits for this click before acting on a touch press.
  fireEvent.click(backdrop);
}
