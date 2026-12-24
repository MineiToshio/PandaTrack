import { expect, test, type Locator, type Page } from "@playwright/test";
import { signInAndLandOnDashboard, skipUnlessAuthenticatedEnv } from "./_helpers/auth";
import { setCheckbox } from "./_helpers/checkbox";
import { deleteStoresByNamePrefix } from "./_helpers/dbCleanup";
import { getStoreSnapshotByNamePrefix } from "./_helpers/dbQuery";
import {
  expandProductStore,
  fillProductForm,
  openProductDetail,
  productRow,
  saveProducts,
  storeGroup,
  waitForReactHydration,
} from "./_helpers/purchasedProducts";
import { createFixtureStore } from "./_helpers/storeFixtures";

const PREFIX = `E2E Pay Products ${Date.now()}`;
/** The notice ignores its own button for a moment, so a tap meant for the screen cannot undo. */
const UNDO_GUARD_WAIT_MS = 800;
const PHONE = { width: 390, height: 844 };
const PRODUCTS = ["E2E Pay First Product", "E2E Pay Second Product", "E2E Pay Third Product"];

test.describe.configure({ timeout: 240_000 });
test.afterAll(() => deleteStoresByNamePrefix(PREFIX));

/** One store of this run with `count` unpaid products of 10.00 each. */
async function seedStore(page: Page, label: string, count: number) {
  skipUnlessAuthenticatedEnv();
  const store = `${PREFIX} ${label}`;
  const names = PRODUCTS.slice(0, count);
  await signInAndLandOnDashboard(page);
  // Paying adds points to this account, and a rank crossed mid-test opens a celebration over the page.
  const celebration = page.getByRole("dialog").filter({ hasText: /you moved up/i });
  await page.addLocatorHandler(celebration, async (dialog) => {
    await dialog.getByRole("button", { name: "Continue", exact: true }).click();
  });
  const slug = await createFixtureStore(page, store);
  await fillProductForm(page, store, names);
  await saveProducts(page, names, store);
  return { store, slug, names };
}

function ordersPath(store: string) {
  return `/en/orders?${new URLSearchParams({ view: "pending", sq: store })}`;
}

async function openStoreGroup(page: Page, store: string) {
  const toggle = storeGroup(page, store).locator('[aria-controls^="store-group-body-"]');
  await waitForReactHydration(toggle);
  await expandProductStore(page, store);
}

async function openOrders(page: Page, store: string) {
  await page.goto(ordersPath(store));
  await openStoreGroup(page, store);
}

function paymentScreen(page: Page) {
  return page.getByRole("dialog", { name: "Pay for products" });
}

async function openPaymentFromOrders(page: Page, store: string) {
  const button = storeGroup(page, store).getByRole("button", { name: "Pay for products", exact: true });
  await waitForReactHydration(button);
  await button.click();
  const screen = paymentScreen(page);
  await expect(screen).toBeVisible();
  return screen;
}

function productCheckbox(screen: Locator, name: string) {
  return screen.getByRole("checkbox", { name, exact: true });
}

function amountField(screen: Locator, name: string) {
  return screen.getByRole("textbox", { name: `This payment: ${name}`, exact: true });
}

function total(screen: Locator) {
  return screen.getByTestId("payment-total");
}

function paymentNotice(page: Page, amount: string, products: string) {
  const pattern = new RegExp(`You paid .*${amount.replace(".", "\\.")}.*for ${products}\\.`);
  return page.getByText(pattern);
}

async function payments(store: string) {
  const snapshot = await getStoreSnapshotByNamePrefix(store);
  return snapshot.storePayments.map((payment) => ({
    amount: payment.amount,
    lines: payment.allocations.map((line) => line.amountMinor).sort((a, b) => a - b),
  }));
}

/** The figure of the store's header row: what is left to pay on the products still to arrive. */
function headerToggle(page: Page, store: string) {
  return storeGroup(page, store).locator('[aria-controls^="store-group-body-"]');
}

test("pays two products from Orders, one of them in part, and shows the new figures", async ({ page }) => {
  const { store, names } = await seedStore(page, "Orders", 2);
  await openOrders(page, store);
  await expect(headerToggle(page, store)).toContainText(/20\.00/);

  const screen = await openPaymentFromOrders(page, store);
  await expect(screen.getByText(/20\.00 left to pay/)).toBeVisible();
  await setCheckbox(productCheckbox(screen, names[0]), true);
  await setCheckbox(productCheckbox(screen, names[1]), true);
  await expect(amountField(screen, names[0])).toHaveValue(/^10(\.00)?$/);
  await expect(total(screen)).toHaveText(/20\.00/);
  await amountField(screen, names[1]).fill("4");
  await expect(total(screen)).toHaveText(/14\.00/);
  await expect(screen.getByText(/6\.00 will be left/)).toBeVisible();

  await screen.getByRole("button", { name: "Save payment", exact: true }).click();
  await expect(paymentNotice(page, "14.00", "2 products")).toBeVisible();
  await expect(screen).toBeHidden();
  // Refreshed in place, with no reload.
  await expect(headerToggle(page, store)).toContainText(/6\.00/);
  await expect(headerToggle(page, store)).not.toContainText(/20\.00/);
  await expect(productRow(page, names[0])).toContainText("Settled");
  await expect(productRow(page, names[1])).toContainText("40% paid");
  expect(await payments(store)).toEqual([{ amount: 1400, lines: [400, 1000] }]);
});

test("undoes a payment from its notice and gives the same selection back", async ({ page }) => {
  const { store, names } = await seedStore(page, "Undo", 2);
  await openOrders(page, store);

  const screen = await openPaymentFromOrders(page, store);
  await setCheckbox(productCheckbox(screen, names[0]), true);
  await setCheckbox(productCheckbox(screen, names[1]), true);
  await amountField(screen, names[1]).fill("4");
  await screen.getByRole("button", { name: "Save payment", exact: true }).click();
  await expect(paymentNotice(page, "14.00", "2 products")).toBeVisible();
  await expect(headerToggle(page, store)).toContainText(/6\.00/);

  await page.waitForTimeout(UNDO_GUARD_WAIT_MS);
  await page.getByRole("button", { name: "Undo", exact: true }).click();

  await expect(screen).toBeVisible();
  await expect(screen.getByText("Payment undone.", { exact: true })).toBeVisible();
  await expect(productCheckbox(screen, names[0])).toBeChecked();
  await expect(productCheckbox(screen, names[1])).toBeChecked();
  await expect(amountField(screen, names[1])).toHaveValue(/^4(\.00)?$/);
  await expect(total(screen)).toHaveText(/14\.00/);
  expect(await payments(store)).toEqual([]);

  await screen.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Leave", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(headerToggle(page, store)).toContainText(/20\.00/);
});

test("pays from the product detail with that product already ticked", async ({ page }) => {
  const { store, names } = await seedStore(page, "Detail", 2);
  await openOrders(page, store);
  await openProductDetail(page, names[0]);
  const detail = page.getByRole("dialog", { name: names[0] });

  await detail.getByRole("button", { name: "Pay", exact: true }).click();
  const screen = paymentScreen(page);
  await expect(screen).toBeVisible();
  await expect(detail).toBeHidden();
  await expect(productCheckbox(screen, names[0])).toBeChecked();
  await expect(productCheckbox(screen, names[1])).not.toBeChecked();
  await expect(total(screen)).toHaveText(/10\.00/);

  await screen.getByRole("button", { name: "Save payment", exact: true }).click();
  await expect(paymentNotice(page, "10.00", "1 product")).toBeVisible();
  await expect(screen).toBeHidden();
  await expect(page).not.toHaveURL(/[?&]product=/);
  await expect(productRow(page, names[0])).toContainText("Settled");
  await expect(headerToggle(page, store)).toContainText(/10\.00/);
  expect(await payments(store)).toEqual([{ amount: 1000, lines: [1000] }]);

  // The detail reads the new figures when opened again, and no longer offers to pay.
  await openProductDetail(page, names[0]);
  await expect(detail.getByText("Settled", { exact: true })).toBeVisible();
  await expect(detail.getByRole("button", { name: "Pay", exact: true })).toHaveCount(0);
});

test("pays from the store page and renews its figures without a reload", async ({ page }) => {
  const { store, slug, names } = await seedStore(page, "Store page", 2);
  await page.goto(`/en/stores/${slug}`);
  const billed = page.getByText("Total billed", { exact: true }).locator("..");
  await expect(billed).toContainText(/20\.00/);
  await expect(page.getByText(/^0\.00\D* paid of 20\.00\D* on active products$/)).toBeVisible();
  await expect(page.getByText("Payments to this store", { exact: true })).toHaveCount(0);
  await page.evaluate(() => Object.assign(window, { e2eSameDocument: true }));

  const button = page.getByRole("button", { name: "Pay for products", exact: true });
  await waitForReactHydration(button);
  await button.click();
  const screen = paymentScreen(page);
  await setCheckbox(productCheckbox(screen, names[0]), true);
  await screen.getByRole("button", { name: "Save payment", exact: true }).click();
  await expect(paymentNotice(page, "10.00", "1 product")).toBeVisible();
  // The notice expires with its Undo on it; the pointer resting there holds it while the page is read.
  await paymentNotice(page, "10.00", "1 product").hover();

  await expect(page.getByText(/^10\.00\D* paid of 20\.00\D* on active products$/)).toBeVisible();
  await expect(billed).toContainText(/20\.00/);
  await expect(page.getByText("50%", { exact: true })).toBeVisible();
  await expect(page.getByText("Payments to this store", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { e2eSameDocument?: boolean }).e2eSameDocument)).toBe(true);
  await expect(page).toHaveURL(new RegExp(`/en/stores/${slug}$`));
  expect(await payments(store)).toEqual([{ amount: 1000, lines: [1000] }]);

  await page.waitForTimeout(UNDO_GUARD_WAIT_MS);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(screen.getByText("Payment undone.", { exact: true })).toBeVisible();
  // The notice shows while the list is still loading; wait for the selection it gives back.
  await expect(productCheckbox(screen, names[0])).toBeChecked();
  await screen.getByRole("button", { name: "Cancel", exact: true }).click();
  // One product ticked for all it owes, today, is nothing typed: the screen closes without asking.
  await expect(paymentScreen(page)).toHaveCount(0);
  await expect(page.getByText(/^0\.00\D* paid of 20\.00\D* on active products$/)).toBeVisible();
  await expect(billed).toContainText(/20\.00/);
  expect(await payments(store)).toEqual([]);
});

test("pays from the selection bar on a computer with the marked products already ticked", async ({ page }) => {
  const { store, names } = await seedStore(page, "Selection", 3);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openOrders(page, store);

  await setCheckbox(page.getByRole("checkbox", { name: `Select ${names[0]}`, exact: true }), true);
  await setCheckbox(page.getByRole("checkbox", { name: `Select ${names[1]}`, exact: true }), true);
  const toolbar = page.getByRole("toolbar", { name: `Actions for the selected products from ${store}` });
  await toolbar.getByRole("button", { name: `Pay for the selected products from ${store}`, exact: true }).click();

  const screen = paymentScreen(page);
  await expect(productCheckbox(screen, names[0])).toBeChecked();
  await expect(productCheckbox(screen, names[1])).toBeChecked();
  await expect(productCheckbox(screen, names[2])).not.toBeChecked();
  await expect(total(screen)).toHaveText(/20\.00/);
  await screen.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Leave", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  expect(await payments(store)).toEqual([]);
});

test("pays from the selection bar on a phone and undoes it", async ({ page }) => {
  const { store, names } = await seedStore(page, "Phone selection", 3);
  await page.setViewportSize(PHONE);
  await openOrders(page, store);

  await storeGroup(page, store).getByRole("button", { name: "Select", exact: true }).click();
  await setCheckbox(page.getByRole("checkbox", { name: `Select ${names[0]}`, exact: true }), true);
  // Both ways out are on screen from the first product marked.
  const toolbar = page.getByRole("toolbar", { name: `Actions for the selected products from ${store}` });
  const pay = toolbar.getByRole("button", { name: `Pay for the selected products from ${store}`, exact: true });
  const arrival = toolbar.getByRole("button", { name: `Log the arrival of the selected products from ${store}` });
  for (const button of [pay, arrival]) {
    await expect(button).toBeInViewport({ ratio: 1 });
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await setCheckbox(page.getByRole("checkbox", { name: `Select ${names[1]}`, exact: true }), true);
  await expect(toolbar).toContainText("2 products selected");
  await pay.click();

  const screen = paymentScreen(page);
  await expect(productCheckbox(screen, names[0])).toBeChecked();
  await expect(productCheckbox(screen, names[1])).toBeChecked();
  await expect(productCheckbox(screen, names[2])).not.toBeChecked();
  await expect(total(screen)).toHaveText(/20\.00/);
  await screen.getByRole("button", { name: "Save payment", exact: true }).click();
  await expect(paymentNotice(page, "20.00", "2 products")).toBeVisible();
  await expect(screen).toBeHidden();
  // The bar is still up, so the notice sits above it instead of covering its summary.
  await expect(toolbar).toBeVisible();
  const notice = (await paymentNotice(page, "20.00", "2 products").boundingBox())!;
  expect(notice.y + notice.height).toBeLessThanOrEqual((await toolbar.boundingBox())!.y);
  await expect(headerToggle(page, store)).toContainText(/10\.00/);
  expect(await payments(store)).toEqual([{ amount: 2000, lines: [1000, 1000] }]);

  await page.waitForTimeout(UNDO_GUARD_WAIT_MS);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(screen.getByText("Payment undone.", { exact: true })).toBeVisible();
  await expect(productCheckbox(screen, names[0])).toBeChecked();
  await expect(productCheckbox(screen, names[1])).toBeChecked();
  expect(await payments(store)).toEqual([]);

  // On a phone the screen has no Cancel in its footer; it closes from the header.
  await screen.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Leave", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(headerToggle(page, store)).toContainText(/30\.00/);
});

// The open screen covers the filter controls, so the only way to change a filter under it is the
// browser's own Back and Forward.
test("keeps the payment on screen while Back and Forward change the filters behind it", async ({ page }) => {
  const { store, names } = await seedStore(page, "Filters", 2);
  await page.goto("/en/orders?view=pending");
  await openStoreGroup(page, store);
  const field = page.getByRole("searchbox", { name: "Search stores or products" }).filter({ visible: true });
  await field.fill(store);
  await field.press("Enter");
  await expect(page).toHaveURL(/[?&]sq=/);
  await openStoreGroup(page, store);

  const screen = await openPaymentFromOrders(page, store);
  await setCheckbox(productCheckbox(screen, names[0]), true);
  await expect(total(screen)).toHaveText(/10\.00/);
  await page.evaluate(() => Object.assign(window, { e2eSameDocument: true }));

  for (const [direction, expected] of [
    ["back", false],
    ["forward", true],
  ] as const) {
    await page.evaluate((go) => (go === "back" ? window.history.back() : window.history.forward()), direction);
    await expect.poll(() => new URL(page.url()).searchParams.has("sq")).toBe(expected);
    // Gives the list behind time to read the new filter and remount.
    await page.waitForLoadState("networkidle");
    await expect(screen).toBeVisible();
    await expect(productCheckbox(screen, names[0])).toBeChecked();
    await expect(total(screen)).toHaveText(/10\.00/);
  }
  expect(await page.evaluate(() => (window as unknown as { e2eSameDocument?: boolean }).e2eSameDocument)).toBe(true);

  await screen.getByRole("button", { name: "Save payment", exact: true }).click();
  await expect(paymentNotice(page, "10.00", "1 product")).toBeVisible();
  expect(await payments(store)).toEqual([{ amount: 1000, lines: [1000] }]);
});

test("saves a single payment when Save is pressed twice at once", async ({ page }) => {
  const { store, names } = await seedStore(page, "Double submit", 2);
  await openOrders(page, store);
  const screen = await openPaymentFromOrders(page, store);
  await setCheckbox(productCheckbox(screen, names[0]), true);
  // Part of the balance stays open, so a second payment would still be accepted by the server.
  await amountField(screen, names[0]).fill("3");

  let paymentRequests = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.postData()?.includes('"paymentDate"')) paymentRequests += 1;
  });
  // Two presses in the same task: no render in between to disable the button.
  await screen.getByRole("button", { name: "Save payment", exact: true }).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });

  await expect(paymentNotice(page, "3.00", "1 product")).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(paymentRequests).toBe(1);
  expect(await payments(store)).toEqual([{ amount: 300, lines: [300] }]);
});

test("checks a payment whose answer was lost and ends with a single one", async ({ page }) => {
  const { store, names } = await seedStore(page, "Lost answer", 2);
  await openOrders(page, store);
  const screen = await openPaymentFromOrders(page, store);
  await setCheckbox(productCheckbox(screen, names[0]), true);
  await amountField(screen, names[0]).fill("3");

  let answerDropped = false;
  let answeredStatus = 0;
  let checkRequests = 0;
  await page.route("**/*", async (route) => {
    const request = route.request();
    const body = request.method() === "POST" ? (request.postData() ?? "") : "";
    if (!answerDropped && body.includes('"paymentDate"')) {
      // The server receives the payment and answers; only the browser never hears it.
      answerDropped = true;
      answeredStatus = (await route.fetch()).status();
      await route.abort("connectionreset");
      return;
    }
    if (answerDropped && body.includes('"key"') && body.includes('"userId"')) {
      checkRequests += 1;
      // Held back long enough to see what the screen says while nobody knows.
      await new Promise((resolve) => setTimeout(resolve, 3_000));
    }
    await route.fallback();
  });

  await screen.getByRole("button", { name: "Save payment", exact: true }).click();
  await expect(page.getByText("We don't know if it was saved. We're checking.")).toBeVisible();
  await expect(paymentNotice(page, "3.00", "1 product")).toBeVisible();
  // Only the payment screen: a long run can raise a rank celebration over the page.
  await expect(paymentScreen(page)).toHaveCount(0);
  expect(answeredStatus).toBe(200);
  expect(checkRequests).toBe(1);
  await expect(headerToggle(page, store)).toContainText(/17\.00/);
  expect(await payments(store)).toEqual([{ amount: 300, lines: [300] }]);
});

test("saves nothing when a second tab paid first, and names the product", async ({ page, context }) => {
  const { store, names } = await seedStore(page, "Two tabs", 2);
  await openOrders(page, store);
  const screen = await openPaymentFromOrders(page, store);
  await setCheckbox(productCheckbox(screen, names[0]), true);
  await setCheckbox(productCheckbox(screen, names[1]), true);
  await expect(total(screen)).toHaveText(/20\.00/);

  const otherTab = await context.newPage();
  await openOrders(otherTab, store);
  const otherScreen = await openPaymentFromOrders(otherTab, store);
  await setCheckbox(productCheckbox(otherScreen, names[0]), true);
  await amountField(otherScreen, names[0]).fill("3");
  await otherScreen.getByRole("button", { name: "Save payment", exact: true }).click();
  await expect(paymentNotice(otherTab, "3.00", "1 product")).toBeVisible();
  await otherTab.close();

  await screen.getByRole("button", { name: "Save payment", exact: true }).click();
  const conflict = page.getByRole("alertdialog", { name: "Something changed. Nothing was saved." });
  await expect(conflict).toBeVisible();
  await expect(conflict.getByRole("listitem")).toHaveCount(1);
  await expect(conflict.getByRole("listitem")).toContainText(names[0]);
  await expect(conflict.getByRole("listitem")).toContainText("has a different amount left");
  expect(await payments(store)).toEqual([{ amount: 300, lines: [300] }]);

  await conflict.getByRole("button", { name: "Review", exact: true }).click();
  await expect(productCheckbox(screen, names[0])).not.toBeChecked();
  await expect(productCheckbox(screen, names[1])).toBeChecked();
  await expect(total(screen)).toHaveText(/10\.00/);
});
