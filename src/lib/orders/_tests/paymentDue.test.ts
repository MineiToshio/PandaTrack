import { describe, expect, it } from "vitest";
import { formatPaymentDueMonth, isPaymentDueMonth, isPaymentOverdue, matchesPaymentDue } from "../paymentDue";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const payment = (from: string | null, to: string | null = null) => ({
  expectedDeliveryFrom: from ? day(from) : null,
  expectedDeliveryTo: to ? day(to) : null,
});

describe("isPaymentOverdue", () => {
  it("waits for the last day of the window to pass", () => {
    const window = payment("2026-07-01", "2026-07-20");
    expect(isPaymentOverdue(window, day("2026-07-15"))).toBe(false);
    expect(isPaymentOverdue(window, day("2026-07-20"))).toBe(false);
    expect(isPaymentOverdue(window, day("2026-07-21"))).toBe(true);
  });

  it("uses the only date there is when the window has one end", () => {
    for (const single of [payment("2026-07-10"), payment(null, "2026-07-10")]) {
      expect(isPaymentOverdue(single, day("2026-07-10"))).toBe(false);
      expect(isPaymentOverdue(single, day("2026-07-11"))).toBe(true);
    }
  });

  it("never calls a payment without a date overdue", () => {
    expect(isPaymentOverdue(payment(null), day("2026-07-11"))).toBe(false);
  });
});

describe("matchesPaymentDue", () => {
  const today = day("2026-07-15");

  it("counts a window across two months once, in the month it starts", () => {
    const window = payment("2026-08-25", "2026-09-05");
    expect(matchesPaymentDue(window, "2026-08", today)).toBe(true);
    expect(matchesPaymentDue(window, "2026-09", today)).toBe(false);
  });

  it("folds every earlier month into the current one, and only there", () => {
    const old = payment("2026-05-25", "2026-08-02");
    expect(matchesPaymentDue(old, "2026-07", today)).toBe(true);
    expect(matchesPaymentDue(old, "2026-06", today)).toBe(false);
    expect(matchesPaymentDue(old, "2026-05", today)).toBe(true);
    expect(matchesPaymentDue(payment("2026-08-01"), "2026-07", today)).toBe(false);
  });

  it("leaves out a payment without any date, and reads the only end a window has", () => {
    expect(matchesPaymentDue(payment(null), "2026-07", today)).toBe(false);
    expect(matchesPaymentDue(payment(null, "2026-07-20"), "2026-07", today)).toBe(true);
  });
});

describe("isPaymentDueMonth", () => {
  it("takes a real month and nothing else", () => {
    expect(isPaymentDueMonth(formatPaymentDueMonth({ year: 2026, month: 8 }))).toBe(true);
    for (const invalid of ["", "month", "overdue", "2026-13", "2026-00", "2026-8", "2026-08-01"]) {
      expect(isPaymentDueMonth(invalid)).toBe(false);
    }
  });
});
