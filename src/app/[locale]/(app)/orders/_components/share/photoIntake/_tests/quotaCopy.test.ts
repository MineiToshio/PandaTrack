import IntlMessageFormat from "intl-messageformat";
import { describe, expect, it } from "vitest";
import esImageIntake from "@/i18n/locales/es/imageIntake.json";
import esOrders from "@/i18n/locales/es/orders.json";

/**
 * The quota copy is quoted verbatim in the feature's design record, so these are assertions about
 * the exact sentences a collector reads, not about keys. They also compile every ICU pattern the
 * quota surfaces use, which is the one class of copy defect a mocked-translation component test
 * cannot catch: a malformed plural renders as a fallback at runtime, not as a failing build.
 */
function render(pattern: string, values: Record<string, unknown> = {}): string {
  return new IntlMessageFormat(pattern, "es").format(values) as string;
}

describe("photo quota copy (es)", () => {
  it("states what is left and the daily limit with the collector's own numbers", () => {
    expect(render(esImageIntake.form.remaining, { count: 17 })).toBe("Te quedan 17 este mes.");
    expect(render(esImageIntake.form.remaining, { count: 1 })).toBe("Te queda 1 este mes.");
    expect(render(esImageIntake.form.dailyOverflow, { count: 3, excess: 2 })).toBe(
      "Hoy puedes leer 3 fotos más. Quita 2.",
    );
  });

  it("names the button by how many photos it reads", () => {
    expect(render(esImageIntake.form.read, { count: 1 })).toBe("Leer foto");
    expect(render(esImageIntake.form.read, { count: 3 })).toBe("Leer 3 fotos");
  });

  it("states both numbers and both remedies on the single interruption", () => {
    expect(render(esImageIntake.quota.overflow, { attached: 5, remaining: 3, excess: 2 })).toBe(
      "Vas a subir 5 fotos y te quedan 3. Quita 2 o guarda el resto para el mes que viene.",
    );
  });

  it("states what ran out, when it renews, and that the manual route stays unlimited", () => {
    const title = render(esImageIntake.quota.exhaustedTitle, { limit: 20 });
    const body = render(esImageIntake.quota.exhausted, { renewalDate: "1 de agosto" });

    expect(`${title} ${body}`).toBe(
      "Ya usaste tus 20 fotos con IA de este mes. Se renuevan el 1 de agosto. " +
        "Puedes seguir registrando compras a mano, sin límite y con todas las funciones.",
    );
  });

  it("says foto everywhere, never extracción, crédito, or token", () => {
    const everySentence = Object.values(esImageIntake.quota).join(" ").toLowerCase();

    expect(everySentence).toContain("foto");
    expect(everySentence).not.toMatch(/extracci[óo]n|cr[ée]dito|token/);
  });

  it("renders the selector's remaining-photo line with the same wording", () => {
    expect(render(esOrders.createEntry.fromImage.photosRemaining, { count: 6 })).toBe("Te quedan 6 fotos este mes");
  });
});
