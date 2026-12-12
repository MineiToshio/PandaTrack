import { expect, test } from "@playwright/test";
import { signInAndLandOnDashboard, skipUnlessAuthenticatedEnv } from "./_helpers/auth";
import { setCheckbox } from "./_helpers/checkbox";
import { deleteStoresByNamePrefix } from "./_helpers/dbCleanup";
import { fillProductForm, productRow, productsPath, saveProducts } from "./_helpers/purchasedProducts";
import { createFixtureStore } from "./_helpers/storeFixtures";

const store = `E2E Product Arrivals ${Date.now()}`;
test.afterAll(() => deleteStoresByNamePrefix(store));

test("redirects an unauthenticated visitor away from deliveries", async ({ page }) => {
  await page.goto("/en/deliveries");
  await expect(page).toHaveURL(/\/en\/sign-in/);
});

test("records an individual arrival, then a batch, and reopens the whole batch delivery", async ({ page }) => {
  test.setTimeout(240_000);
  skipUnlessAuthenticatedEnv();
  await signInAndLandOnDashboard(page);
  await createFixtureStore(page, store);
  const names = ["E2E Individual Arrival", "E2E Batch Arrival A", "E2E Batch Arrival B"];
  await fillProductForm(page, store, names);
  await saveProducts(page, names);

  await productRow(page, names[0]).getByRole("button", { name: "Ready at store" }).click();
  await expect(productRow(page, names[0]).getByRole("button", { name: "Undo store readiness" })).toBeVisible();
  await productRow(page, names[0]).getByRole("button", { name: "It arrived", exact: true }).click();
  let dialog = page.getByRole("dialog", { name: "It arrived" });
  await expect(dialog.getByText(/calculating the payment/i)).toHaveCount(0);
  const settlement = dialog.getByRole("checkbox", { name: /paid the rest/i });
  await expect(settlement).toBeVisible();
  await setCheckbox(settlement, false);
  await dialog.getByRole("button", { name: /^log (the )?arrival( of \d+ products?)?$/i }).click();
  await expect(productRow(page, names[0])).toHaveCount(0);
  // The row leaves optimistically while the arrival transaction still runs; continuing early lets
  // the refresh that follows it race the next step.
  await expect(page.getByText(/^Arrival logged: 1 product\./)).toBeVisible({ timeout: 60_000 });

  for (const name of names.slice(1)) {
    await setCheckbox(page.getByRole("checkbox", { name: `Select ${name}`, exact: true }), true);
  }
  await page.getByRole("button", { name: "They arrived (2)" }).click();
  dialog = page.getByRole("dialog", { name: "It arrived" });
  await setCheckbox(dialog.getByRole("checkbox", { name: /paid the rest/i }), true);
  await dialog.getByRole("button", { name: /^log (the )?arrival( of \d+ products?)?$/i }).click();
  await expect(productRow(page, names[2])).toHaveCount(0);
  await expect(page.getByText(/^Arrival recorded, and .* logged as a payment\.$/)).toBeVisible({ timeout: 60_000 });

  await expect(async () => {
    await page.goto(productsPath(store, "received"));
    for (const name of names) await expect(productRow(page, name)).toBeVisible();
  }).toPass();
  await productRow(page, names[1]).getByRole("button", { name: "Reopen" }).click();
  await page.getByRole("dialog", { name: "Reopen" }).getByRole("button", { name: "Reopen" }).click();
  await expect(productRow(page, names[1])).toHaveCount(0);
  await expect(productRow(page, names[2])).toHaveCount(0);
  await expect(productRow(page, names[0])).toBeVisible();
  // Reopening is optimistic; wait for the server to confirm before leaving the page.
  await expect(page.getByText(/^(Reopened\.|Delivery payment reversed: .*\.)$/)).toBeVisible({ timeout: 60_000 });

  await page.goto(productsPath(store));
  await expect(productRow(page, names[1])).toContainText("In transit");
  await productRow(page, names[1]).getByRole("button", { name: "It arrived" }).click();
  const reopenReceipt = page.getByRole("dialog", { name: "Mark as delivered?" });
  await expect(reopenReceipt.getByText(/every product in the delivery/i)).toBeVisible();
  await reopenReceipt.getByRole("button", { name: "Mark as delivered" }).click();
  await expect(page.getByText(/^(Delivery received\.|Arrival recorded, and .* logged as a payment\.)$/)).toBeVisible({
    timeout: 60_000,
  });
  await expect(async () => {
    await page.goto(productsPath(store, "received"));
    await expect(productRow(page, names[1])).toBeVisible();
    await expect(productRow(page, names[2])).toBeVisible();
  }).toPass();
});
