import { expect, type Locator } from "@playwright/test";

/**
 * Sets a core `<Checkbox>` (or selects a core `<Radio>` option) through its wrapping label. The
 * input is `sr-only` and its decorative box sits on top of it, so Playwright's own `check()`/`uncheck()` never find a hit target on the
 * input (the box "intercepts pointer events") and retry until the test times out.
 */
export async function setCheckbox(checkbox: Locator, checked: boolean): Promise<void> {
  if ((await checkbox.isChecked()) !== checked) {
    await checkbox.locator("xpath=ancestor::label").click();
  }
  if (checked) await expect(checkbox).toBeChecked();
  else await expect(checkbox).not.toBeChecked();
}
