import { expect, it } from "vitest";
import { safeRelativeReturnTo, withRelativeReturnTo } from "./safeRelativeReturnTo";

it("preserves encoded search characters through detail, edit and back navigation", () => {
  const q = "#42 % &";
  const listHref = `/en/deliveries?${new URLSearchParams({ q, status: "all", perPage: "50" })}`;
  const detailPath = "/en/deliveries/delivery-1";
  const readReturnTo = (href: string) => new URL(href, "https://pandatrack.local").searchParams.get("returnTo") ?? undefined;

  const detailHref = withRelativeReturnTo(detailPath, listHref);
  const editHref = withRelativeReturnTo(`${detailPath}/edit`, safeRelativeReturnTo(readReturnTo(detailHref)));
  const returnFromEdit = withRelativeReturnTo(detailPath, safeRelativeReturnTo(readReturnTo(editHref)));
  expect(returnFromEdit).toBe(detailHref);
  const restoredHref = safeRelativeReturnTo(readReturnTo(returnFromEdit));
  expect(restoredHref).toBe(listHref);
  expect(new URL(restoredHref!, "https://pandatrack.local").searchParams.get("q")).toBe(q);
});

it.each(["https://example.org", "//example.org", "/\\example.org", "/\t/example.org"])(
  "rejects off-site return target %s",
  (value) => expect(safeRelativeReturnTo(value)).toBeNull(),
);
