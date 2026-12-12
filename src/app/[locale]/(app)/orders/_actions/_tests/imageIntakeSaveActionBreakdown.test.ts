import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  getSessionMock,
  getPostHogClientMock,
  captureMock,
  shutdownMock,
  listOrderItemPositionsMock,
  createOrderMock,
  addOrderPaymentMock,
  captureExceptionMock,
} = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
  getPostHogClientMock: vi.fn(),
  captureMock: vi.fn(),
  shutdownMock: vi.fn(),
  listOrderItemPositionsMock: vi.fn(),
  createOrderMock: vi.fn(),
  addOrderPaymentMock: vi.fn(),
  captureExceptionMock: vi.fn(),
}));

vi.mock("@/lib/cache/revalidateCollectionSurfaces", () => ({ revalidateCollectionSurfaces: vi.fn() }));

vi.mock("@/lib/auth/auth-server", () => ({ getSession: getSessionMock }));
vi.mock("@/lib/analytics/posthog-server", () => ({ getPostHogClient: getPostHogClientMock }));
vi.mock("@/lib/data/orders/orderQueries", () => ({
  listOrderItemPositions: listOrderItemPositionsMock,
}));
vi.mock("@/lib/data/orders/orderMutations", () => ({ createOrder: createOrderMock }));
vi.mock("@/lib/data/orders/orderPaymentMutations", () => ({ addOrderPayment: addOrderPaymentMock }));
vi.mock("@sentry/nextjs", () => ({ captureException: captureExceptionMock }));

import { saveOrderFromDraftAction as saveOrderForAccount } from "../imageIntakeSaveAction";

function saveOrderFromDraftAction(draft: unknown, rate?: unknown, breakdown?: unknown, usageId?: unknown) {
  return saveOrderForAccount(draft, rate, breakdown, usageId, "user-1");
}

const USER_SESSION = { user: { id: "user-1" } };
const STORE_ID = "clh1234567890abcdefghijkl";
const ORDER_ID = "clo1234567890abcdefghijkl";
const USAGE_ID = "clh1234567890abcdefghijklm";

/** Item ids in the shape `orderPaymentCreateSchema` demands of an allocation: real cuids. */
const ITEM_ID_BY_POSITION: Record<number, string> = {
  1: "citem0000000000000000000a",
  2: "citem0000000000000000000b",
  3: "citem0000000000000000000c",
};

function field<T>(value: T | null, source: "read" | "assumed" | null = value === null ? null : "read") {
  return { value, source };
}

/** Two groups, three products, so a position can be wrong without being off by one. */
function buildDraft(payments: { amount: number | null; paidAt: string | null }[] = []) {
  return {
    store: { matchedStoreId: STORE_ID, name: field("Pop Dealer"), phone: field(null), candidates: [] },
    currency: field("PEN"),
    orderDate: field("2026-07-20"),
    totalCost: field(15000),
    groups: [
      {
        sourcePhrase: "el pack de Gojo",
        reason: "split" as const,
        doubtful: false,
        priceSplit: "explicit-unit" as const,
        products: [
          { name: "Gojo", unitPrice: 5000 },
          { name: "Gojo (chase)", unitPrice: 6000 },
        ],
      },
      {
        sourcePhrase: "el llavero",
        reason: "split" as const,
        doubtful: false,
        priceSplit: "explicit-unit" as const,
        products: [{ name: "Llavero", unitPrice: 4000 }],
      },
    ],
    payments: payments.map((payment) => ({ amount: field(payment.amount), paidAt: field(payment.paidAt) })),
    delivery: null,
    warnings: [],
  };
}

/** The rows the read returns, deliberately NOT in position order (see the T3 case below). */
function shuffledItemRows() {
  return [
    { id: ITEM_ID_BY_POSITION[3], position: 3 },
    { id: ITEM_ID_BY_POSITION[1], position: 1 },
    { id: ITEM_ID_BY_POSITION[2], position: 2 },
  ];
}

beforeEach(() => {
  vi.clearAllMocks();
  getPostHogClientMock.mockReturnValue({ capture: captureMock, shutdown: shutdownMock });
  getSessionMock.mockResolvedValue(USER_SESSION);
  listOrderItemPositionsMock.mockResolvedValue(shuffledItemRows());
  createOrderMock.mockResolvedValue({ ok: true, orderId: ORDER_ID, humanReadableId: "Figure", paymentIds: ["p"] });
  addOrderPaymentMock.mockResolvedValue({ ok: true, paymentId: "pay-1" });
});

describe("saveOrderFromDraftAction · the breakdown reaches the write path", () => {
  it("resolves each line's position against the item that carries it, in any read order (T3, T5)", async () => {
    const result = await saveOrderFromDraftAction(
      buildDraft([{ amount: 8000, paidAt: "2026-07-21" }]),
      null,
      [
        {
          paymentIndex: 0,
          lines: [
            { position: 1, amountMinor: 2000 },
            { position: 3, amountMinor: 3000 },
          ],
        },
      ],
      USAGE_ID,
    );

    expect(result).toMatchObject({ ok: true, paymentsRecorded: 1, skippedBreakdownIndexes: [], breakdownDropped: 0 });
    expect(createOrderMock.mock.calls[0][3][0].lines).toEqual([
      { position: 1, amountMinor: 2000 },
      { position: 3, amountMinor: 3000 },
    ]);
    expect(addOrderPaymentMock).not.toHaveBeenCalled();
  });
  it("refuses a non-existent transfer before writing the batch", async () => {
    const result = await saveOrderFromDraftAction(
      buildDraft(),
      null,
      [{ paymentIndex: 4, lines: [{ position: 1, amountMinor: 1 }] }],
      USAGE_ID,
    );
    expect(result).toEqual({ ok: false, code: "invalid-draft" });
    expect(createOrderMock).not.toHaveBeenCalled();
  });
});
