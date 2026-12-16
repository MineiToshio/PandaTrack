import { expect, test } from "@playwright/test";
import { signInAndLandOnDashboard, skipUnlessAuthenticatedEnv } from "./_helpers/auth";
import { deleteStoresByNamePrefix } from "./_helpers/dbCleanup";
import { expandProductStore, fillProductForm, openProductDetail, productRow, productsPath, saveProducts } from "./_helpers/purchasedProducts";
import { createFixtureStore } from "./_helpers/storeFixtures";

const store = `E2E Product Cancellation ${Date.now()}`;
test.afterAll(() => deleteStoresByNamePrefix(store));

test("cancels paid products as a loss or store credit and reopens a product", async ({ page }) => {
  test.setTimeout(240_000);
  skipUnlessAuthenticatedEnv();
  await signInAndLandOnDashboard(page);
  await createFixtureStore(page, store);
  const names = ["E2E Keep the Loss", "E2E Release the Credit"];
  await fillProductForm(page, store, names);
  await page.getByLabel("Initial payment").click();
  await page.getByRole("option", { name: "100% paid" }).click();
  await saveProducts(page, names, store);

  for (const [index, name] of names.entries()) {
    await openProductDetail(page, name);
    await page.getByRole("button", { name: "Cancel product" }).click();
    const dialog = page.getByRole("alertdialog", { name: "Cancel product" });
    await dialog.getByLabel("Payment disposition").click();
    await dialog.getByRole("option", { name: index === 0 ? "Keep as a loss" : "Release as store credit" }).click();
    await dialog.getByRole("button", { name: "Cancel product" }).click();
    await expect(page.getByText("Product cancelled.", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Back to Orders" }).click();
    if (index === 0) await expandProductStore(page, store);
  }

  for (const [index, name] of names.entries()) {
    await page.goto(productsPath(store, "cancelled"));
    await expandProductStore(page, store);
    await openProductDetail(page, name);
    await expect(page.getByText(index === 0 ? "Loss" : "Store credit", { exact: true })).toBeVisible();
  }
  await page.getByRole("button", { name: "Reopen" }).click();
  await page.getByRole("dialog", { name: "Reopen" }).getByRole("button", { name: "Reopen" }).click();
  await expect(page.getByText("Reopened.", { exact: true })).toBeVisible();
  await page.goto(productsPath(store));
  await expandProductStore(page, store);
  await expect(productRow(page, names[1])).toBeVisible();
});
