import { describe, expect, it } from "vitest";
import en from "@/i18n/locales/en/orders.json";
import es from "@/i18n/locales/es/orders.json";

describe("product arrival copy", () => {
  it.each([en, es])("names both dates in the arrival window", ({ products }) => {
    expect(products.arrivalRange).toContain("{from}");
    expect(products.arrivalRange).toContain("{to}");
    expect(products.arrivalWindow).toMatch(/^\p{Lu}/u);
  });
});
