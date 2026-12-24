import { parseDecimalToMinorUnits } from "../money/parseDecimalToMinorUnits";
import { describe, expect, it } from "vitest";
import {
  isValidNonNegativeDecimal,
  isValidPositiveDecimal,
  isValidRate,
  parseRateInput,
  sanitizeDecimalInput,
  sanitizeRateInput,
} from "../decimalInput";

describe("decimal input", () => {
  it.each(["12.345", "1a2.5b", "1,234", "1,23.45", "2,3,4", "-25", "75.5.0", "1e2"])(
    "preserves and rejects %s",
    (raw) => {
      expect(sanitizeDecimalInput(raw)).toBe(raw);
      expect(parseDecimalToMinorUnits(raw)).toBeNull();
    },
  );

  it.each([
    ["75,50", 7550],
    ["1,234.50", 123450],
    ["3,5", 350],
  ])("parses %s without multiplying the debt", (raw, minor) => {
    expect(parseDecimalToMinorUnits(raw)).toBe(minor);
    expect(parseDecimalToMinorUnits(sanitizeDecimalInput(raw))).toBe(minor);
  });

  it("retains invalid fractional text for correction in whole currencies", () => {
    expect(sanitizeDecimalInput("43000.50", "CLP")).toBe("43000.50");
    expect(parseDecimalToMinorUnits("43000,50", "CLP")).toBeNull();
  });
});

describe("isValidPositiveDecimal", () => {
  it("accepts up to two decimals by default", () => {
    expect(isValidPositiveDecimal("25")).toBe(true);
    expect(isValidPositiveDecimal("25.99")).toBe(true);
    expect(isValidPositiveDecimal("25.999")).toBe(false);
    expect(isValidPositiveDecimal("0")).toBe(false);
  });

  it("rejects any decimal for zero-decimal currencies", () => {
    expect(isValidPositiveDecimal("43000", "CLP")).toBe(true);
    expect(isValidPositiveDecimal("43000.5", "CLP")).toBe(false);
    expect(isValidPositiveDecimal("100.00", "JPY")).toBe(false);
  });
});

describe("isValidNonNegativeDecimal", () => {
  it("accepts zero and positive within the exponent", () => {
    expect(isValidNonNegativeDecimal("0")).toBe(true);
    expect(isValidNonNegativeDecimal("0.00")).toBe(true);
    expect(isValidNonNegativeDecimal("12.50")).toBe(true);
    expect(isValidNonNegativeDecimal("12.505")).toBe(false);
  });

  it("stays currency-aware for zero-decimal currencies", () => {
    expect(isValidNonNegativeDecimal("0", "CLP")).toBe(true);
    expect(isValidNonNegativeDecimal("43000", "CLP")).toBe(true);
    expect(isValidNonNegativeDecimal("43000.5", "CLP")).toBe(false);
  });
});

describe("sanitizeRateInput", () => {
  it("keeps up to six fraction digits so small rates stay typeable", () => {
    expect(parseRateInput(sanitizeRateInput("3,751234"))).toBe(3.751234);
    expect(sanitizeRateInput("0.001080")).toBe("0.001080");
    expect(sanitizeRateInput("0.0006500")).toBe("0.0006500");
    expect(sanitizeRateInput("1a.08b47")).toBe("1a.08b47");
  });
});

describe("isValidRate", () => {
  it("accepts a positive rate with up to six decimals", () => {
    expect(isValidRate("0.00108")).toBe(true);
    expect(isValidRate("1.084700")).toBe(true);
    expect(isValidRate("0.0000001")).toBe(false);
    expect(isValidRate("0")).toBe(false);
  });
});

it("lets the user type a grouped amount one character at a time", () => {
  const typed = Array.from("1,234.50").reduce((input, key) => sanitizeDecimalInput(input + key), "");
  expect(parseDecimalToMinorUnits(typed)).toBe(123450);
});

it("trims exterior spaces for every amount validator", () => {
  expect(isValidNonNegativeDecimal(" 75.50 ")).toBe(true);
  expect(isValidPositiveDecimal(" 75,50 ")).toBe(true);
  expect(isValidRate(" 3,75 ")).toBe(true);
  expect(isValidRate("1.00000001")).toBe(false);
});
