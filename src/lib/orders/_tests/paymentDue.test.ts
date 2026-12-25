import { describe, expect, it } from "vitest";
import { formatPaymentDueAfter, formatPaymentDueMonth, isPaymentOverdue, matchesPaymentDue, parsePaymentDue } from "../paymentDue";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const payment = (from: string | null, to: string | null = null) => ({
  expectedDeliveryFrom: from ? day(from) : null,
  expectedDeliveryTo: to ? day(to) : null,
});
const month = (value: string) => ({ kind: "month", month: value }) as const;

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
    expect(matchesPaymentDue(window, month("2026-08"), today)).toBe(true);
    expect(matchesPaymentDue(window, month("2026-09"), today)).toBe(false);
  });

  it("folds every earlier month into the current one, and only there", () => {
    const old = payment("2026-05-25", "2026-08-02");
    expect(matchesPaymentDue(old, month("2026-07"), today)).toBe(true);
    expect(matchesPaymentDue(old, { kind: "overdue" }, today)).toBe(false);
    expect(matchesPaymentDue(old, month("2026-06"), today)).toBe(false);
    expect(matchesPaymentDue(old, month("2026-05"), today)).toBe(true);
    expect(matchesPaymentDue(payment("2026-08-01"), month("2026-07"), today)).toBe(false);
  });

  it("puts a payment without any date in its own group", () => {
    expect(matchesPaymentDue(payment(null), { kind: "none" }, today)).toBe(true);
    expect(matchesPaymentDue(payment(null), month("2026-07"), today)).toBe(false);
    expect(matchesPaymentDue(payment(null, "2026-07-20"), { kind: "none" }, today)).toBe(false);
    expect(matchesPaymentDue(payment(null, "2026-07-20"), month("2026-07"), today)).toBe(true);
  });
});

describe("a payment beyond a month", () => {
  it("takes only the windows that start later, never one without a date", () => {
    const after = { kind: "after", month: "2026-10" } as const;
    const today = day("2026-07-15");
    expect(matchesPaymentDue(payment("2026-11-01"), after, today)).toBe(true);
    expect(matchesPaymentDue(payment("2027-04-01", "2027-09-30"), after, today)).toBe(true);
    expect(matchesPaymentDue(payment("2026-10-31", "2026-11-15"), after, today)).toBe(false);
    expect(matchesPaymentDue(payment(null), after, today)).toBe(false);
  });

  it("round-trips through the link parameter", () => {
    expect(parsePaymentDue(formatPaymentDueAfter({ year: 2026, month: 9 }))).toEqual({ kind: "after", month: "2026-09" });
    expect(parsePaymentDue("after-2026-13")).toBeNull();
    expect(parsePaymentDue("after-")).toBeNull();
  });
});

describe("parsePaymentDue", () => {
  it("reads the three shapes and ignores anything else", () => {
    expect(parsePaymentDue("overdue")).toEqual({ kind: "overdue" });
    expect(parsePaymentDue("none")).toEqual({ kind: "none" });
    expect(parsePaymentDue(formatPaymentDueMonth({ year: 2026, month: 8 }))).toEqual(month("2026-08"));
    for (const invalid of ["", "month", "2026-13", "2026-00", "2026-8", "2026-08-01", "OVERDUE"]) {
      expect(parsePaymentDue(invalid)).toBeNull();
    }
  });
});
