import { expect, test } from "@playwright/test";
import { signInAndLandOnDashboard, skipUnlessAuthenticatedEnv } from "./_helpers/auth";
import { setCheckbox } from "./_helpers/checkbox";
import { deleteStoresByNamePrefix } from "./_helpers/dbCleanup";
import {
  expandProductStore,
  fillProductForm,
  openProductDetail,
  productRow,
  productsPath,
  saveProducts,
  waitForReactHydration,
} from "./_helpers/purchasedProducts";
import { createFixtureStore } from "./_helpers/storeFixtures";

const store = `E2E Product Arrivals ${Date.now()}`;
test.afterAll(() => deleteStoresByNamePrefix(store));

test("redirects an unauthenticated visitor away from deliveries", async ({ page }) => {
  await page.goto("/en/deliveries");
  await expect(page).toHaveURL(/\/en\/sign-in/);
});

test("normalizes the default and keeps it cleared across reloads", async ({ page }) => {
  skipUnlessAuthenticatedEnv();
  await signInAndLandOnDashboard(page);
  await page.goto("/en/deliveries");

  const inTransitChip = page.getByRole("button", { name: "Remove filter In transit" });
  await expect(page).toHaveURL(/\/en\/deliveries\?status=IN_TRANSIT$/);
  await expect(inTransitChip).toBeVisible();

  const filter = page.getByRole("button", { name: /^(filter|open filters)$/i }).filter({ visible: true });
  await waitForReactHydration(filter);
  await filter.click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("checkbox", { name: "In transit", checked: true })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Apply (1)", exact: true })).toBeVisible();
  await drawer.getByRole("button", { name: "Apply (1)", exact: true }).click();

  await inTransitChip.click();
  await expect(page).toHaveURL(/\/en\/deliveries\?status=all$/);
  await page.reload();
  await expect(inTransitChip).toHaveCount(0);

  await page.goto("/en/deliveries?status=IN_TRANSIT&status=DELIVERED&perPage=50");
  const clear = page.getByRole("button", { name: "Clear filters", exact: true });
  await waitForReactHydration(clear);
  await clear.click();
  await expect(page).toHaveURL(/\/en\/deliveries\?status=all&perPage=50$/);
  await expect(inTransitChip).toHaveCount(0);

  await page.goto("/en/deliveries?q=e2e-no-matching-delivery&status=all&perPage=50");
  await expect(page.getByRole("link", { name: "Clear filters", exact: true }))
    .toHaveAttribute("href", "/en/deliveries?status=all&perPage=50");
});

test("records an individual arrival, then a batch, and reopens the whole batch delivery", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  skipUnlessAuthenticatedEnv();
  await signInAndLandOnDashboard(page);
  await createFixtureStore(page, store);
  const names = ["E2E Individual Arrival", "E2E Batch Arrival A", "E2E Batch Arrival B"];
  await fillProductForm(page, store, names);
  await saveProducts(page, names, store);

  await productRow(page, names[0]).getByRole("button", { name: "Mark as ready at store" }).click();
  await expect(productRow(page, names[0]).getByRole("button", { name: "Mark as pending again" })).toBeVisible();
  await setCheckbox(page.getByRole("checkbox", { name: `Select ${names[0]}`, exact: true }), true);
  await page.getByRole("button", { name: /log the arrival of the selected products/i }).click();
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
  await page.getByRole("button", { name: /log the arrival of the selected products/i }).click();
  dialog = page.getByRole("dialog", { name: "It arrived" });
  await setCheckbox(dialog.getByRole("checkbox", { name: /paid the rest/i }), true);
  await dialog.getByRole("button", { name: /^log (the )?arrival( of \d+ products?)?$/i }).click();
  await expect(productRow(page, names[2])).toHaveCount(0);
  await expect(page.getByText(/^Arrival recorded, and .* logged as a payment\.$/)).toBeVisible({ timeout: 60_000 });

  await expect(async () => {
    await page.goto(productsPath(store, "received"));
    await expandProductStore(page, store);
    for (const name of names) await expect(productRow(page, name)).toBeVisible();
  }).toPass();
  await openProductDetail(page, names[1]);
  await page.getByRole("link", { name: "View delivery" }).click();
  const reopen = page.getByRole("button", { name: "Reopen delivery" });
  await waitForReactHydration(reopen);
  const deliveryPath = new URL(page.url()).pathname;
  const deliveryLink = page.locator(`a[href^="${deliveryPath}?returnTo="]`).filter({ visible: true });
  const deliveryRow = page.getByRole("row").filter({ has: deliveryLink });
  await reopen.click();
  await expect(page.getByText(/^Delivery reopened/)).toBeVisible({ timeout: 60_000 });

  await page.goto("/en/deliveries");
  await expect(page).toHaveURL(/status=IN_TRANSIT$/);
  await expect(deliveryRow.getByText("In transit", { exact: true })).toBeVisible();

  // Searched, not paged: "Newest first" orders by received date with nulls last, so a reopened
  // (in-transit) delivery sits after every received one and leaves page 1 on a busy account.
  const allDeliveriesUrl = `/en/deliveries?${new URLSearchParams({ q: names[1], status: "all", perPage: "50" })}`;
  await page.goto(allDeliveriesUrl);
  await waitForReactHydration(deliveryLink);
  await deliveryLink.click();
  await page.getByRole("link", { name: "Edit delivery", exact: true }).filter({ visible: true }).click();
  await expect(page).toHaveURL(/\/edit\?returnTo=/);
  const discard = page.getByRole("button", { name: "Discard changes", exact: true });
  await waitForReactHydration(discard);
  await discard.click();
  const backToList = page.getByRole("main").getByRole("link", { name: "Deliveries", exact: true });
  await expect(backToList).toHaveAttribute("href", allDeliveriesUrl);
  await backToList.click();
  await expect(page).toHaveURL(/status=all&perPage=50$/);

  await page.goto(productsPath(store));
  await expandProductStore(page, store);
  await expect(productRow(page, names[1])).toContainText("In transit");
  await openProductDetail(page, names[1]);
  await page.getByRole("link", { name: "View delivery" }).click();
  const markAsDelivered = page.getByRole("button", { name: "Mark as delivered" });
  await waitForReactHydration(markAsDelivered);
  await markAsDelivered.click();
  const reopenReceipt = page.getByRole("dialog", { name: "Mark as delivered?" });
  await expect(reopenReceipt.getByText(/all 2 products/i)).toBeVisible();
  // The delivery page confirms optimistically and raises no toast of its own, so the Server Action's
  // response is the commit signal. Leaving the page before it would abort the action.
  const markDelivered = page.waitForResponse(
    (response) => response.request().method() === "POST" && response.request().headers()["next-action"] !== undefined,
  );
  await reopenReceipt.getByRole("button", { name: "Mark as delivered" }).click();
  expect((await markDelivered).ok()).toBe(true);
  await expect(page.getByRole("button", { name: "Reopen delivery" })).toBeVisible();

  await page.goto("/en/deliveries");
  await expect(page).toHaveURL(/status=IN_TRANSIT$/);
  await expect(deliveryRow).toHaveCount(0);
  const statusChip = page.getByRole("button", { name: "Remove filter In transit" });
  await waitForReactHydration(statusChip);
  await statusChip.click();
  await expect(page).toHaveURL(/status=all$/);
  await expect(deliveryRow.getByText("Delivered", { exact: true })).toBeVisible();

  await expect(async () => {
    await page.goto(productsPath(store, "received"));
    await expandProductStore(page, store);
    await expect(productRow(page, names[1])).toBeVisible();
    await expect(productRow(page, names[2])).toBeVisible();
  }).toPass();
});
