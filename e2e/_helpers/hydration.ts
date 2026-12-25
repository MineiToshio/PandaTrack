import { expect, type Locator } from "@playwright/test";

/**
 * Waits until React has attached its handlers to the node. Server-rendered controls are visible and
 * enabled before that, and a click or fill that lands in the gap is lost (or submits the form
 * natively). Wait once, then act once: retrying the click instead can advance a wizard two steps.
 */
export async function waitForReactHydration(locator: Locator) {
  await expect
    .poll(() => locator.evaluate((node) => Object.keys(node).some((key) => key.startsWith("__reactProps$"))))
    .toBe(true);
}
