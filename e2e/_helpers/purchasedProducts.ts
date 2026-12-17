import { expect, type Locator, type Page } from "@playwright/test";

export function productsPath(query: string, view?: "received" | "cancelled") {
  const search = new URLSearchParams({ sq: query });
  if (view) search.set("view", view);
  return `/en/orders?${search}`;
}

export function productRow(page: Page, name: string) {
  return page.getByRole("listitem").filter({ visible: true }).filter({ has: page.getByRole("link", { name, exact: true }) });
}

function storeGroupToggle(page: Page, storeName: string) {
  return page.getByRole("button", { name: new RegExp(storeName) }).and(page.locator("[aria-expanded][aria-controls^='store-group-body-']"));
}

/** One store's card in the Orders list. The unfiltered list repeats every per-store action once per store. */
export function storeGroup(page: Page, storeName: string) {
  return page.locator("section").filter({ has: storeGroupToggle(page, storeName) });
}

export async function expandProductStore(page: Page, storeName: string) {
  const group = storeGroupToggle(page, storeName);
  await expect(group).toBeVisible();
  if ((await group.getAttribute("aria-expanded")) !== "true") await group.click();
  await expect(group).toHaveAttribute("aria-expanded", "true");
}

/** The product detail is a modal over the Orders list; its URL only gains `?product=<id>`. */
export async function openProductDetail(page: Page, name: string) {
  await productRow(page, name).getByRole("link", { name, exact: true }).click();
  await expect(page).toHaveURL(/[?&]product=/);
  await expect(page.getByRole("dialog", { name })).toBeVisible();
}

/**
 * The product form is server-rendered before React hydrates, and a value typed into a field before
 * that moment is discarded when React takes the field over (its state still holds the old value).
 * React attaches its props object to a DOM node only once it owns it, so that is the readiness signal.
 */
export async function waitForProductFormHydration(page: Page) {
  await page.waitForFunction(() => {
    const field = document.querySelector("form[data-product-form] input");
    return Boolean(field && Object.keys(field).some((key) => key.startsWith("__reactProps$")));
  });
}

/**
 * Waits until React owns `locator`'s element. A click on server-rendered markup that React has not
 * hydrated yet has no handler and is silently lost, which a cold `next dev` route makes likely.
 */
export async function waitForReactHydration(locator: Locator) {
  await expect
    .poll(() => locator.evaluate((node) => Object.keys(node).some((key) => key.startsWith("__reactProps$"))))
    .toBe(true);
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

/** A new purchase lands on the whole, unfiltered Orders list (FR-05-75), never one narrowed to its store. */
export async function saveProducts(page: Page, names: string[], storeName: string) {
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/en\/orders$/, { timeout: 60_000 });
  await expandProductStore(page, storeName);
  for (const name of names) await expect(productRow(page, name)).toBeVisible();
}
