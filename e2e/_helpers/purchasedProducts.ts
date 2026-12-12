import { expect, type Page } from "@playwright/test";

export function productsPath(query: string, view?: "received" | "cancelled") {
  const search = new URLSearchParams({ q: query });
  if (view) search.set("view", view);
  return `/en/orders?${search}`;
}

export function productRow(page: Page, name: string) {
  return page.getByRole("listitem").filter({ has: page.getByRole("link", { name, exact: true }) });
}

/**
 * The product form is server-rendered before React hydrates, and a value typed into a field before
 * that moment is discarded when React takes the field over (its state still holds the old value).
 * React attaches its props object to a DOM node only once it owns it, so that is the readiness signal.
 */
export async function waitForProductFormHydration(page: Page) {
  await page.waitForFunction(() => {
    const field = document.querySelector('[id^="line-name-"]');
    return Boolean(field && Object.keys(field).some((key) => key.startsWith("__reactProps$")));
  });
}

export async function fillProductForm(page: Page, storeName: string, names: string[], price = "10.00") {
  await page.goto("/en/orders/new");
  await waitForProductFormHydration(page);
  await page.locator("#purchase-store").click();
  // The option's accessible name also carries the avatar initial, so match on the visible name node.
  await page
    .getByRole("option")
    .filter({ has: page.getByText(storeName, { exact: true }) })
    .click();

  // A collector with no base currency starts with the currency empty and must choose one.
  const currency = page.locator("#purchase-currency");
  if (!(await currency.innerText()).trim()) {
    await currency.click();
    await page.getByRole("option", { name: "PEN", exact: true }).click();
  }

  for (const [index, name] of names.entries()) {
    if (index > 0) await page.getByRole("button", { name: "Add product", exact: true }).click();
    await page.getByLabel("Name", { exact: true }).nth(index).fill(name);
    await page.getByLabel("Unit price", { exact: true }).nth(index).fill(price);
  }
}

export async function saveProducts(page: Page, names: string[]) {
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/en\/orders\?store=/, { timeout: 60_000 });
  for (const name of names) await expect(productRow(page, name)).toBeVisible();
}
