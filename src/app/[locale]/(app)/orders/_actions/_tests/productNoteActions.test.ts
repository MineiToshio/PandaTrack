import { POSTHOG_EVENTS } from "@/lib/constants";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getSessionMock, saveOrderNoteMock, posthogCaptureMock, captureExceptionMock } = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
  saveOrderNoteMock: vi.fn(),
  posthogCaptureMock: vi.fn(),
  captureExceptionMock: vi.fn(),
}));

vi.mock("@/lib/auth/auth-server", () => ({ getSession: getSessionMock }));
vi.mock("@/lib/data/orders/orderMutations", () => ({ saveOrderNote: saveOrderNoteMock }));
vi.mock("@/lib/analytics/posthog-server", () => ({
  getPostHogClient: () => ({ capture: posthogCaptureMock, shutdown: vi.fn() }),
}));
vi.mock("@sentry/nextjs", () => ({ captureException: captureExceptionMock }));

import { saveProductNoteAction } from "../productNoteActions";

const PRODUCT_ID = "clh1234567890abcdefghijk";
const UPDATED_AT = new Date("2026-12-19T10:00:00.000Z");

describe("saveProductNoteAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSessionMock.mockResolvedValue({ user: { id: "user-1" } });
  });

  it("refuses without a session and never reaches the data layer", async () => {
    getSessionMock.mockResolvedValue(null);
    expect(await saveProductNoteAction(PRODUCT_ID, "note")).toEqual({ ok: false, error: "unauthorized" });
    expect(saveOrderNoteMock).not.toHaveBeenCalled();
  });

  it("refuses a malformed id or an over-long note at the boundary", async () => {
    expect(await saveProductNoteAction("not-a-cuid", "note")).toEqual({ ok: false, error: "validation" });
    expect(await saveProductNoteAction(PRODUCT_ID, "x".repeat(2001))).toEqual({ ok: false, error: "validation" });
    expect(saveOrderNoteMock).not.toHaveBeenCalled();
  });

  it("scopes the write to the signed-in collector and tracks a saved note", async () => {
    saveOrderNoteMock.mockResolvedValue({ ok: true, note: "Signed", updatedAt: UPDATED_AT, changed: true });

    const result = await saveProductNoteAction(PRODUCT_ID, "Signed");

    expect(saveOrderNoteMock).toHaveBeenCalledWith(PRODUCT_ID, "user-1", "Signed");
    expect(result).toEqual({ ok: true, note: "Signed", updatedAt: UPDATED_AT });
    expect(posthogCaptureMock).toHaveBeenCalledWith({
      distinctId: "user-1",
      event: POSTHOG_EVENTS.ORDER.PRODUCT_NOTE_SAVED,
      properties: { product_id: PRODUCT_ID },
    });
  });

  it("tracks a cleared note as a deletion", async () => {
    saveOrderNoteMock.mockResolvedValue({ ok: true, note: null, updatedAt: UPDATED_AT, changed: true });
    await saveProductNoteAction(PRODUCT_ID, null);
    expect(posthogCaptureMock).toHaveBeenCalledWith(
      expect.objectContaining({ event: POSTHOG_EVENTS.ORDER.PRODUCT_NOTE_DELETED }),
    );
  });

  it("tracks nothing when the stored note did not change", async () => {
    saveOrderNoteMock.mockResolvedValue({ ok: true, note: "Signed", updatedAt: UPDATED_AT, changed: false });
    expect(await saveProductNoteAction(PRODUCT_ID, "Signed")).toEqual({
      ok: true,
      note: "Signed",
      updatedAt: UPDATED_AT,
    });
    expect(posthogCaptureMock).not.toHaveBeenCalled();
  });

  it("answers not_found for a product the collector does not own, and server_error when the write throws", async () => {
    saveOrderNoteMock.mockResolvedValueOnce({ ok: false, error: "ORDER_NOT_FOUND" });
    expect(await saveProductNoteAction(PRODUCT_ID, "x")).toEqual({ ok: false, error: "not_found" });
    saveOrderNoteMock.mockRejectedValueOnce(new Error("db down"));
    expect(await saveProductNoteAction(PRODUCT_ID, "x")).toEqual({ ok: false, error: "server_error" });
  });

  it("still reports a committed note as saved when analytics fails afterwards", async () => {
    saveOrderNoteMock.mockResolvedValue({ ok: true, note: "Signed", updatedAt: UPDATED_AT, changed: true });
    posthogCaptureMock.mockImplementationOnce(() => {
      throw new Error("posthog down");
    });

    expect(await saveProductNoteAction(PRODUCT_ID, "Signed")).toEqual({
      ok: true,
      note: "Signed",
      updatedAt: UPDATED_AT,
    });
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
  });
});
