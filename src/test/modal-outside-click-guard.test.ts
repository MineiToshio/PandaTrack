import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every surface allowed to close from a loose gesture (a press outside, or dragging the mobile sheet
 * down), with how many of its modals do. Each one is only looked at or answered yes/no. A window
 * where something is typed, picked or uploaded never belongs here: the gesture would throw it away.
 */
const ALLOWED: Record<string, number> = {
  "src/app/[locale]/(app)/deliveries/[id]/_components/DeliveryCancelModal.tsx": 1,
  "src/app/[locale]/(app)/deliveries/_components/share/DeliveryEditForm.tsx": 1,
  // Its two plain confirms. The modes that show or edit the product stay out, so a third use is a review.
  "src/app/[locale]/(app)/orders/_components/ProductDetail/ProductDetailModal.tsx": 2,
  "src/app/[locale]/(app)/orders/_components/share/DiscrepancyModal.tsx": 1,
  "src/app/[locale]/(app)/orders/_components/share/photoIntake/IntakeUploadPanel.tsx": 1,
  "src/app/[locale]/(app)/settings/_components/AvatarRemoveModal.tsx": 1,
  "src/app/[locale]/(app)/settings/_components/SettingsProgressionSection.tsx": 1,
  "src/app/[locale]/(app)/stores/[slug]/_components/StoreGovernanceSummaryModal.tsx": 1,
  "src/app/[locale]/(app)/stores/_components/share/StoreForm/StoreForm.tsx": 1,
  "src/app/[locale]/(app)/stores/_components/share/StoreLogoZoom.tsx": 1,
  "src/components/modules/ProgressionCelebration.tsx": 3,
};

/** Where the prop is defined and implemented, rather than chosen. */
const OWNERS = ["src/components/modules/Modal/", "src/components/modules/Sheet/"];

/** Any mention that is not an explicit `={false}`: the bare attribute, an expression, or a spread object. */
function countOptIns(source: string): number {
  return source.match(/\bcloseOnOutsideClick\b(?!\s*(?:=\s*\{\s*false\s*\}|:\s*false\b))/g)?.length ?? 0;
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "_tests" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function findOptIns(): Record<string, number> {
  const root = process.cwd();
  return Object.fromEntries(
    sourceFiles(join(root, "src"))
      .map((path) => [relative(root, path).replaceAll("\\", "/"), countOptIns(readFileSync(path, "utf8"))] as const)
      .filter(([path, count]) => count > 0 && !OWNERS.some((owner) => path.startsWith(owner))),
  );
}

describe("modal outside click guard", () => {
  it("lets only the reviewed surfaces close from a press outside or a drag", () => {
    // Exact in both directions: a stale entry fails too, so the scan cannot go blind unnoticed.
    expect(
      findOptIns(),
      "`closeOnOutsideClick` lets a stray press or drag close the window. Add it here only when the " +
        "surface has no field, selection or file of its own (.agents/rules/modal-canonical-pattern.mdc).",
    ).toEqual(ALLOWED);
  });

  it("recognizes every way of opting in, and not the explicit opt-out", () => {
    expect(countOptIns("<Modal closeOnOutsideClick>")).toBe(1);
    expect(countOptIns("<Modal\n  closeOnOutsideClick\n  title={t}\n>")).toBe(1);
    expect(countOptIns("<Modal closeOnOutsideClick={!isDirty}>")).toBe(1);
    expect(countOptIns("const shared = { closeOnOutsideClick: true };")).toBe(1);
    expect(countOptIns("<Sheet closeOnOutsideClick={false}>")).toBe(0);
  });
});
