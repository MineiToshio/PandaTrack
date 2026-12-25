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

/**
 * `<Sheet>` closes on a press outside unless told otherwise, so silence is an opt-in there. Every
 * sheet that keeps that default, with how many times: menus and option lists only.
 */
const ALLOWED_LOOSE_SHEETS: Record<string, number> = {
  "src/app/[locale]/(app)/deliveries/[id]/_components/DeliveryActionsSheet.tsx": 1,
  "src/components/modules/MobilePicker/MobilePicker.tsx": 1,
};

/** The one sheet with something typed in it. */
const FORM_SHEET = "src/app/[locale]/(app)/orders/_components/share/OrderAddProductSheet.tsx";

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

/** The attributes of each `<Sheet>` opening tag: a `>` inside braces or quotes does not end it. */
function sheetTags(source: string): string[] {
  return [...source.matchAll(/<Sheet(?=[\s/>])/g)].map(({ index }) => {
    let depth = 0;
    let quote = "";
    let end = index;
    for (; end < source.length; end += 1) {
      const char = source[end];
      if (quote) {
        if (char === quote) quote = "";
      } else if (char === "{") depth += 1;
      else if (char === "}") depth -= 1;
      else if (depth === 0 && (char === '"' || char === "'")) quote = char;
      else if (depth === 0 && char === ">") break;
    }
    return source.slice(index, end + 1);
  });
}

function countLooseSheets(source: string): number {
  return sheetTags(source).filter((tag) => !/\bcloseOnOutsideClick\s*=\s*\{\s*false\s*\}/.test(tag)).length;
}

function readSources(): Array<readonly [string, string]> {
  const root = process.cwd();
  return sourceFiles(join(root, "src")).map(
    (path) => [relative(root, path).replaceAll("\\", "/"), readFileSync(path, "utf8")] as const,
  );
}

function countPerFile(count: (source: string) => number): Record<string, number> {
  return Object.fromEntries(
    readSources()
      .map(([path, source]) => [path, count(source)] as const)
      .filter(([path, found]) => found > 0 && !OWNERS.some((owner) => path.startsWith(owner))),
  );
}

describe("modal outside click guard", () => {
  it("lets only the reviewed surfaces close from a press outside or a drag", () => {
    // Exact in both directions: a stale entry fails too, so the scan cannot go blind unnoticed.
    expect(
      countPerFile(countOptIns),
      "`closeOnOutsideClick` lets a stray press or drag close the window. Add it here only when the " +
        "surface has no field, selection or file of its own (.agents/rules/modal-canonical-pattern.mdc).",
    ).toEqual(ALLOWED);
  });

  it("lets only menus and option lists keep the sheet's default of closing from a press outside", () => {
    expect(
      countPerFile(countLooseSheets),
      "A `<Sheet>` closes from a stray press unless it passes `closeOnOutsideClick={false}`. Add it " +
        "here only when it has no field or selection to lose.",
    ).toEqual(ALLOWED_LOOSE_SHEETS);
    // The scan sees the form sheet, so leaving it out of the list above means it opts out.
    const formSheet = readSources().find(([path]) => path === FORM_SHEET)?.[1] ?? "";
    expect(sheetTags(formSheet)).toHaveLength(1);
    expect(countLooseSheets(formSheet)).toBe(0);
  });

  it("imports the sheet under its own name, so the scan cannot miss a use", () => {
    const aliases = readSources().flatMap(([, source]) =>
      [...source.matchAll(/import\s+(\w+)[^;]*?from\s+"@\/components\/modules\/Sheet(?:\/Sheet)?"/g)].map(
        (match) => match[1],
      ),
    );
    expect(aliases.length).toBeGreaterThan(0);
    expect(aliases.filter((name) => name !== "Sheet" && name !== "type")).toEqual([]);
  });

  it("reads a whole sheet tag, past arrows and comparisons inside it", () => {
    expect(countLooseSheets("<Sheet open={a > 1} onOpenChange={() => close()}>")).toBe(1);
    expect(countLooseSheets('<Sheet title="a > b" closeOnOutsideClick={false}>')).toBe(0);
    expect(countLooseSheets("<Sheet onOpenChange={() => close()}\n  closeOnOutsideClick={false}\n>")).toBe(0);
    expect(countLooseSheets("<Sheet closeOnOutsideClick={!isDirty}>")).toBe(1);
    expect(countLooseSheets("<SheetProps>")).toBe(0);
  });

  it("recognizes every way of opting in, and not the explicit opt-out", () => {
    expect(countOptIns("<Modal closeOnOutsideClick>")).toBe(1);
    expect(countOptIns("<Modal\n  closeOnOutsideClick\n  title={t}\n>")).toBe(1);
    expect(countOptIns("<Modal closeOnOutsideClick={!isDirty}>")).toBe(1);
    expect(countOptIns("const shared = { closeOnOutsideClick: true };")).toBe(1);
    expect(countOptIns("<Sheet closeOnOutsideClick={false}>")).toBe(0);
  });
});
