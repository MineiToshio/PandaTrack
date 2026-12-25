import { expect, type Page } from "@playwright/test";
import { waitForReactHydration } from "./hydration";

/** Creates the spec's own store through the create wizard. Returns its slug from the detail URL. */
export async function createFixtureStore(page: Page, name: string): Promise<string> {
  await page.goto("/en/stores/new");

  // Step 1 — Type. "Retailer" is the default and needs no interaction.
  const firstContinue = page.getByRole("button", { name: /^continue$/i });
  await waitForReactHydration(firstContinue);
  await firstContinue.click();

  // Step 2 — Identity: name + country.
  await page.getByLabel(/store name|nombre de la tienda/i).fill(name);
  await page.locator("#store-country").click();
  await page.getByRole("option", { name: /peru/i }).first().click();
  await page.getByRole("button", { name: /^continue$/i }).click();

  // Step 3 — Categories: at least one product type and at least one presence.
  await page.locator('[data-field="productTypeKeys"] button[aria-pressed]').first().click();
  await page.locator('[data-field="presenceTypes"] button[aria-pressed]').first().click();
  await page.getByRole("button", { name: /^continue$/i }).click();

  // Step 4 — Channels: entirely optional.
  await page.getByRole("button", { name: /^continue$/i }).click();

  // Step 5 — Review and confirm.
  await page.getByRole("button", { name: /^create store$/i }).click();

  // The redirect pays the first `next dev` compile of the detail route, so it gets the navigation budget.
  await expect(page).toHaveURL(/\/en\/stores\/(?!new$)[a-z0-9-]+$/i, { timeout: 60_000 });
  const slug = page.url().split("/").pop()!;
  expect(slug).not.toBe("new");
  return slug;
}
