import { expect, type Page } from "@playwright/test";

export function productsPath(query: string, view?: "received" | "cancelled") {
  const search = new URLSearchParams({ q: query });
  if (view) search.set("view", view);
  return `/en/orders?${search}`;
}

export function productRow(page: Page, name: string) {
  return page.getByRole("listitem").filter({ has: page.getByRole("link", { name, exact: true }) });
}

export async function fillProductForm(page: Page, storeName: string, names: string[], price = "10.00") {
  await page.goto("/en/orders/new");
  await page.locator("#purchase-store").click();
  await page.getByRole("option", { name: storeName, exact: true }).click();

  for (const [index, name] of names.entries()) {
    if (index > 0) await page.getByRole("button", { name: "Add product", exact: true }).click();
    await page.getByLabel("Name", { exact: true }).nth(index).fill(name);
    await page.getByLabel("Unit price", { exact: true }).nth(index).fill(price);
  }
}

export async function saveProducts(page: Page, names: string[]) {
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/en\/orders\?store=/, { timeout: 15_000 });
  for (const name of names) await expect(productRow(page, name)).toBeVisible();
}
