import { expect, test } from "@playwright/test";
import { signInAndLandOnDashboard, skipUnlessAuthenticatedEnv } from "./_helpers/auth";
import { deleteStoresByNamePrefix } from "./_helpers/dbCleanup";
import { expandProductStore, fillProductForm, openProductDetail, saveProducts } from "./_helpers/purchasedProducts";
import { createFixtureStore } from "./_helpers/storeFixtures";

const store = `E2E Product Payments ${Date.now()}`;
test.afterAll(() => deleteStoresByNamePrefix(store));

test("registers a store transfer and pays a product's remaining balance", async ({ page }) => {
  test.setTimeout(240_000);
  skipUnlessAuthenticatedEnv();
  await signInAndLandOnDashboard(page);
  const slug = await createFixtureStore(page, store);
  const names = ["E2E Transfer First Product", "E2E Transfer Second Product"];
  await fillProductForm(page, store, names);
  await page.getByLabel("Initial payment").click();
  await page.getByRole("option", { name: "Deposit" }).click();
  await page.getByLabel("Amount", { exact: true }).fill("4");
  await saveProducts(page, names, store);

  await page.getByRole("button", { name: "Register payment", exact: true }).click();
  const payment = page.getByRole("dialog", { name: `Register a payment to ${store}` });
  await payment.getByLabel(/^Amount/).fill("6");
  await payment.getByRole("button", { name: "Assign", exact: true }).click();
  await payment.getByRole("textbox", { name: `Amount for ${names[1]}` }).fill("6");
  await payment.getByRole("button", { name: "Back to the payment" }).click();
  await payment.getByRole("button", { name: "Register payment" }).click();
  await expect(page.getByText("Payment registered.", { exact: true })).toBeVisible();
  await page.reload();

  await expandProductStore(page, store);
  await openProductDetail(page, names[0]);
  await page.getByRole("button", { name: "I paid the balance" }).click();
  const balance = page.getByRole("dialog", { name: "I paid the balance" });
  await balance.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText("Payment recorded.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "I paid the balance" })).toHaveCount(0);
  await page.goto(`/en/stores/${slug}`);
  await expect(page.getByText("Payments to this store", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /reconcile account|mark as paid/i })).toHaveCount(0);
});
