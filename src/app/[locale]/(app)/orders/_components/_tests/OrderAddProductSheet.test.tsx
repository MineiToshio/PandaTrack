import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { pressOutside } from "@/test/pressOutside";
import OrderAddProductSheet from "../share/OrderAddProductSheet";

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));

function renderSheet() {
  const onOpenChange = vi.fn();
  const onSubmit = vi.fn();
  render(
    <OrderAddProductSheet
      open
      mode="create"
      currencyCode="PEN"
      productTypeKeys={["figure", "manga", "cards", "plush", "model", "book"]}
      tProductTypes={(key) => key}
      onOpenChange={onOpenChange}
      onSubmit={onSubmit}
    />,
  );
  fireEvent.change(screen.getByLabelText("nameLabel"), { target: { value: "Chopper figure" } });
  fireEvent.change(screen.getByRole("textbox", { name: /unitPriceLabel/ }), { target: { value: "150" } });
  return { onOpenChange, onSubmit };
}

describe("OrderAddProductSheet", () => {
  it("stays open with what was typed after a press outside", async () => {
    const { onOpenChange, onSubmit } = renderSheet();
    await pressOutside();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText("nameLabel")).toHaveValue("Chopper figure");
    expect(screen.getByRole("textbox", { name: /unitPriceLabel/ })).toHaveValue("150");
  });

  it("closes from the close button", () => {
    const { onOpenChange } = renderSheet();
    fireEvent.click(screen.getByRole("button", { name: "close" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("closes with Esc", () => {
    const { onOpenChange } = renderSheet();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it.each([
    ["the search box", () => screen.getByRole("searchbox")],
    ["an option", () => screen.getByRole("option", { name: "manga" })],
  ])("closes only the type picker with Esc from %s, and keeps what was typed", (_name, focused) => {
    const { onOpenChange } = renderSheet();
    fireEvent.click(document.querySelector('[aria-haspopup="dialog"]')!);
    const target = focused();
    act(() => target.focus());
    fireEvent.keyDown(target, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText("nameLabel")).toHaveValue("Chopper figure");
    expect(screen.getByRole("textbox", { name: /unitPriceLabel/ })).toHaveValue("150");
  });
});
