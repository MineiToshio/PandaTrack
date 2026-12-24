import { expect, test, type Page } from "@playwright/test";
import { signInAndLandOnDashboard, skipUnlessAuthenticatedEnv } from "./_helpers/auth";
import { deleteStoresByNamePrefix } from "./_helpers/dbCleanup";
import {
  expandProductStore,
  productRow,
  productsPath,
  waitForReactHydration,
} from "./_helpers/purchasedProducts";
import { createFixtureStore } from "./_helpers/storeFixtures";

const fixtureStore = `E2E Order Entry ${Date.now()}`;
test.afterAll(() => deleteStoresByNamePrefix(fixtureStore));

const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
];

for (const viewport of VIEWPORTS) {
  test(`offers one Add button with both intake methods at ${viewport.width}px`, async ({ page }) => {
    skipUnlessAuthenticatedEnv();
    await page.setViewportSize(viewport);
    await signInAndLandOnDashboard(page);
    await page.goto("/en/orders");
    const add = page.getByRole("button", { name: "Add", exact: true }).filter({ visible: true });
    await expect(add).toHaveCount(1);
    await add.click();
    const dialog = page.getByRole("dialog", { name: "Add products" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("From a photo", { exact: true })).toBeVisible();
    await dialog.getByRole("link", { name: /by hand/i }).click();
    await expect(page).toHaveURL(/\/en\/orders\/new$/);
    // Phones read the title from the app header; the page heading and the inline product grid are
    // desktop surfaces, and the phone adds products through the add-product sheet instead.
    if (viewport.width >= 768) {
      await expect(page.getByRole("heading", { level: 1, name: "Add by hand" })).toBeVisible();
      await expect(page.getByLabel("Unit price")).toBeVisible();
    } else {
      await expect(page.getByRole("button", { name: "Add product" }).filter({ visible: true })).toBeVisible();
    }
    await expect(page.getByRole("group", { name: "Initial payment" })).toBeVisible();
    await expect(add).toHaveCount(0);
  });
}

/** Phones add a product through the sheet; from `md` up the row is typed inline. */
async function fillProduct(page: Page, isPhone: boolean, name: string, price: string) {
  if (!isPhone) {
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.getByLabel("Unit price", { exact: true }).fill(price);
    return;
  }
  const sheet = page.getByRole("dialog");
  if (!(await sheet.isVisible())) await page.getByRole("button", { name: "Add product", exact: true }).click();
  await sheet.getByLabel("Name", { exact: true }).fill(name);
  await sheet.getByLabel(/^Unit price/).fill(price);
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
}

async function openPurchase(page: Page, storeName: string) {
  await page.goto("/en/orders/new");
  // The phone layout has no text input until a product is added, so readiness is read off the store field.
  await waitForReactHydration(page.locator("#purchase-store"));
  await page.locator("#purchase-store").click();
  await page
    .getByRole("option")
    .filter({ has: page.getByText(storeName, { exact: true }) })
    .click();
  const currency = page.locator("#purchase-currency");
  if (!(await currency.innerText()).trim()) {
    await currency.click();
    await page.getByRole("option", { name: "PEN", exact: true }).click();
  }
}

async function savePurchase(page: Page) {
  await page.getByRole("button", { name: "Save", exact: true }).filter({ visible: true }).click();
  await expect(page).toHaveURL(/\/en\/orders\?view=pending$/, { timeout: 60_000 });
}

for (const viewport of VIEWPORTS) {
  test(`asks for a price, then takes an approximate pre-order and a gift at ${viewport.width}px`, async ({ page }) => {
    test.setTimeout(240_000);
    skipUnlessAuthenticatedEnv();
    const isPhone = viewport.width < 768;
    const storeName = `${fixtureStore} ${viewport.width}`;
    const preorder = `E2E Preorder ${viewport.width}`;
    const gift = `E2E Gift ${viewport.width}`;
    await page.setViewportSize(viewport);
    await signInAndLandOnDashboard(page);
    await createFixtureStore(page, storeName);

    await openPurchase(page, storeName);
    await fillProduct(page, isPhone, preorder, "");
    if (!isPhone) await page.getByRole("button", { name: "Save", exact: true }).filter({ visible: true }).click();
    await expect(page.getByText("Add a price. If it's a gift, enter 0.")).toBeVisible();
    await expect(page.getByLabel(/^Unit price/).filter({ visible: true })).toBeFocused();
    await expect(page).toHaveURL(/\/en\/orders\/new$/);

    await fillProduct(page, isPhone, preorder, "100");
    // The drawn box covers the native input, so the label is what a pointer reaches.
    await page.getByText("The price is approximate", { exact: true }).click();
    await expect(page.getByRole("checkbox", { name: "The price is approximate" })).toBeChecked();
    await page.getByRole("button", { name: "Deposit", exact: true }).click();
    await page.getByLabel(/^Amount/).fill("20");
    await savePurchase(page);
    await page.goto(productsPath(preorder));
    await expandProductStore(page, storeName);
    await expect(productRow(page, preorder)).toContainText(/≈.*S\/\s*100/);

    await openPurchase(page, storeName);
    await fillProduct(page, isPhone, gift, "0");
    await expect(page.getByRole("checkbox", { name: /approximate/ })).toHaveCount(0);
    await savePurchase(page);
    await page.goto(productsPath(gift));
    await expandProductStore(page, storeName);
    await expect(productRow(page, gift)).toBeVisible();
    await expect(productRow(page, gift)).not.toContainText("≈");
  });
}
