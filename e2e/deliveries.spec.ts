import { expect, test, type Page } from "@playwright/test";
import { signInAndLandOnDashboard, skipUnlessAuthenticatedEnv } from "./_helpers/auth";
import { deleteDeliveriesById, deleteOrdersById } from "./_helpers/dbCleanup";
import { expandStoreGroups } from "./_helpers/storeGroups";

/**
 * Orders/deliveries created by the current test, tracked so `afterEach` can hard-delete them as a
 * backstop even if the test fails before reaching its own UI-driven cleanup step (BR: no
 * E2E-created rows may persist in the database, see `.agents/rules/testing-strategy.mdc`).
 */
let createdOrderIds: string[] = [];
let createdDeliveryIds: string[] = [];

test.afterEach(async () => {
  const orderIds = createdOrderIds;
  const deliveryIds = createdDeliveryIds;
  createdOrderIds = [];
  createdDeliveryIds = [];
  await deleteDeliveriesById(deliveryIds);
  await deleteOrdersById(orderIds);
});

async function createOrder(page: Page, firstItem: string, secondItem?: string): Promise<string> {
  await page.goto("/en/orders/new");
  await expect(page).toHaveURL(/\/en\/orders\/new/);

  // Step 1 — store (first option), currency + date are prefilled.
  await page.getByRole("combobox").first().click();
  const firstStoreOption = page.getByRole("option").first();
  await expect(firstStoreOption).toBeVisible();
  await firstStoreOption.click();
  await page
    .getByRole("button", { name: /^continue$/i })
    .first()
    .click();

  // Step 2 — two named items ("Add item" appends a second row) + order-level total.
  await page
    .getByLabel(/^name$/i)
    .first()
    .fill(firstItem);
  if (secondItem) {
    await page.getByRole("button", { name: /^add (item|product)$/i }).click();
    await page.getByLabel(/^name$/i).nth(1).fill(secondItem);
  }
  await page.getByLabel(/^total/i).fill("25.00");
  await page
    .getByRole("button", { name: /^continue$/i })
    .first()
    .click();

  // Step 3 — confirm.
  await page.getByRole("button", { name: /create order/i }).click();
  await expect(page).toHaveURL(/\/en\/orders\/(?!new)[a-z0-9]+$/i, { timeout: 15_000 });
  const url = page.url();
  createdOrderIds.push(url.split("/").pop()!);
  return url;
}

/** Deletes the current entity through the type-to-confirm destructive modal. */
async function confirmTypeToDelete(page: Page, dialogName: RegExp, confirmButton: RegExp) {
  const dialog = page.getByRole("alertdialog", { name: dialogName });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox").fill("delete");
  await dialog.getByRole("button", { name: confirmButton }).click();
}

async function openCreatedDelivery(page: Page): Promise<string> {
  await page.getByRole("button", { name: /^view delivery$/i }).click();
  await expect(page).toHaveURL(/\/en\/deliveries\/[a-z0-9]+$/i);
  const url = page.url();
  createdDeliveryIds.push(url.split("/").pop()!);
  return url;
}

async function logQuickArrival(page: Page, excludedItem?: string) {
  await page.getByRole("button", { name: /^it arrived$/i }).click();
  const dialog = page.getByRole("dialog", { name: /^it arrived$/i });
  if (excludedItem) await dialog.getByRole("checkbox", { name: excludedItem, exact: true }).uncheck();
  await expect(dialog.getByText(/calculating the payment/i)).toBeHidden({ timeout: 30_000 });
  await dialog.getByRole("button", { name: /^log (arrival|the arrival of 1 product)$/i }).click();
  return openCreatedDelivery(page);
}

async function logStoreArrival(page: Page, selectedItem: string) {
  await page.goto("/en/orders?view=store");
  await expandStoreGroups(page);
  await page.getByRole("checkbox", { name: `Select ${selectedItem}`, exact: true }).first().check();
  const toolbar = page.getByRole("toolbar", { name: /actions for the selected products/i });
  await toolbar.getByRole("button", { name: /log the arrival of the selected products/i }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^log (arrival|the arrival of 1 product)$/i }).click();
  return openCreatedDelivery(page);
}

async function expectOrderStatus(page: Page, orderUrl: string, status: RegExp) {
  await expect(async () => {
    await page.goto(orderUrl);
    await expect(page.getByText(status).first()).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

async function reopenDelivery(page: Page) {
  await page.getByRole("button", { name: /^reopen delivery$/i }).first().click();
  await expect(page.getByText(/^delivery reopened/i)).toBeVisible();
}

test("the deliveries list redirects unauthenticated visitors to sign-in", async ({ page }) => {
  await page.goto("/en/deliveries");
  await expect(page).toHaveURL(/\/en\/sign-in/);
});

test("a received delivery can be reopened, corrected, received again, cancelled and deleted", async ({ page }) => {
  skipUnlessAuthenticatedEnv();
  test.setTimeout(180_000);
  await signInAndLandOnDashboard(page);

  const item = `E2E Delivery Correction ${Date.now()}`;
  const orderUrl = await createOrder(page, item);
  const deliveryUrl = await logQuickArrival(page);
  await expect(page.getByText(/delivery received/i)).toBeVisible();
  await expect(page.getByText(item).first()).toBeVisible();

  await reopenDelivery(page);
  await page.getByRole("link", { name: /^edit delivery$/i }).click();
  await expect(page).toHaveURL(`${deliveryUrl}/edit`);
  await expect(page.getByRole("checkbox", { name: new RegExp(item, "i") })).toBeChecked();
  await page.getByLabel(/shipping cost/i).fill("12.00");
  await page.getByRole("button", { name: /^save changes$/i }).click();
  await expect(page).toHaveURL(deliveryUrl);
  await expect(page.getByText(/12[.,]00/).first()).toBeVisible();

  await page.getByRole("button", { name: /^mark as delivered$/i }).first().click();
  const received = page.getByRole("dialog", { name: /mark as delivered/i });
  await received.getByRole("button", { name: /^mark as delivered$/i }).click();
  await expectOrderStatus(page, orderUrl, /^completed$/i);

  await page.goto(deliveryUrl);
  await reopenDelivery(page);
  await page.getByRole("button", { name: /^cancel delivery$/i }).click();
  await page.getByRole("alertdialog", { name: /cancel delivery/i }).getByRole("button", { name: /^cancel delivery$/i }).click();
  await expect(async () => {
    await page.reload();
    await expect(page.getByText(/^delivery cancelled$/i)).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });

  // Reopening a cancelled record is still possible before deleting it.
  await reopenDelivery(page);
  await page.getByRole("button", { name: /^delete delivery$/i }).first().click();
  await confirmTypeToDelete(page, /delete delivery/i, /delete delivery/i);
  await expect(page).toHaveURL(/\/en\/deliveries$/);
  await expect(page.getByRole("combobox", { name: /sort/i })).toContainText("Newest first");
  await page.goto("/en/deliveries?status=IN_TRANSIT");
  await expect(page.getByRole("button", { name: /remove.*in transit/i })).toBeVisible();
});

for (const flow of ["order detail", "By store"] as const) {
  test(`records a partial arrival and then the remaining product from ${flow}`, async ({ page }) => {
    skipUnlessAuthenticatedEnv();
    test.setTimeout(180_000);
    await signInAndLandOnDashboard(page);

    const stamp = Date.now();
    const firstItem = `E2E Split Item A ${stamp}`;
    const secondItem = `E2E Split Item B ${stamp}`;
    const orderUrl = await createOrder(page, firstItem, secondItem);

    const firstDelivery = flow === "order detail"
      ? await logQuickArrival(page, secondItem)
      : await logStoreArrival(page, firstItem);
    await expect(page.getByText(firstItem).first()).toBeVisible();
    await expect(page.getByText(secondItem)).toHaveCount(0);
    await expectOrderStatus(page, orderUrl, /^partially delivered$/i);

    const secondDelivery = flow === "order detail"
      ? await logQuickArrival(page)
      : await logStoreArrival(page, secondItem);
    expect(secondDelivery).not.toBe(firstDelivery);
    await expect(page.getByText(secondItem).first()).toBeVisible();
    await expect(page.getByText(firstItem)).toHaveCount(0);
    await expectOrderStatus(page, orderUrl, /^completed$/i);
  });
}
