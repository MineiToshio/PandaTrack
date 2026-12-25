import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { pressOutside } from "@/test/pressOutside";
import Sheet, { type SheetProps } from "../Sheet";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

function renderSheet(props: Partial<SheetProps> = {}) {
  const onOpenChange = vi.fn();
  render(
    <Sheet open title="Actions" onOpenChange={onOpenChange} {...props}>
      <input aria-label="Name" />
    </Sheet>,
  );
  return onOpenChange;
}

describe("Sheet, press outside", () => {
  it("closes by default, as menus and option lists expect", async () => {
    const onOpenChange = renderSheet();
    await pressOutside();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("does nothing when the caller turns it off", async () => {
    const onOpenChange = renderSheet({ closeOnOutsideClick: false });
    await pressOutside();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("keeps the close button and Esc working when turned off", async () => {
    const onOpenChange = renderSheet({ closeOnOutsideClick: false });
    fireEvent.click(screen.getByRole("button", { name: "close" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onOpenChange.mock.calls).toEqual([[false], [false]]);
  });

  it("brings the lost focus back to the panel, and Shift+Tab stays inside it", async () => {
    renderSheet({ closeOnOutsideClick: false });
    (document.activeElement as HTMLElement).blur();
    await pressOutside();
    expect(screen.getByRole("dialog")).toHaveFocus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(screen.getByLabelText("Name")).toHaveFocus();
  });
});

describe("Sheet, Esc and focus", () => {
  it("does not close with Esc when it cannot be dismissed", () => {
    const onOpenChange = renderSheet({ dismissible: false });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("leaves the focus where it is when the parent re-renders", () => {
    const sheet = () => (
      <Sheet open title="Actions" onOpenChange={() => {}}>
        <input aria-label="Name" />
        <input aria-label="Note" />
      </Sheet>
    );
    const view = render(sheet());
    screen.getByLabelText("Note").focus();
    view.rerender(sheet());
    expect(screen.getByLabelText("Note")).toHaveFocus();
  });
});
