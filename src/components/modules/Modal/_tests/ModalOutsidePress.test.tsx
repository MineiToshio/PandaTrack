import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useIsMobile } from "@/hooks/useIsMobile";
import { pressOutside } from "@/test/pressOutside";
import Modal from "../Modal";
import type { ModalProps } from "../Modal.types";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: vi.fn() }));

function modal(props: Partial<ModalProps> & Pick<ModalProps, "onClose">) {
  return (
    <Modal isOpen title="Payment" {...props}>
      <input aria-label="Amount" />
    </Modal>
  );
}

// Both branches are the real ones: the phone case runs through Vaul and Radix, unmocked.
describe.each([
  ["computer", false, ["mouse"]],
  ["phone", true, ["mouse", "touch"]],
] as const)("a press outside the modal on a %s", (_name, isMobile, pointerTypes) => {
  beforeEach(() => {
    vi.mocked(useIsMobile).mockReturnValue(isMobile);
  });

  it.each(pointerTypes)("does nothing by default with a %s", async (pointerType) => {
    const onClose = vi.fn();
    render(modal({ onClose }));
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "50" } });
    await pressOutside(pointerType);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Amount")).toHaveValue("50");
  });

  it.each(pointerTypes)("closes with a %s when the caller opts in", async (pointerType) => {
    const onClose = vi.fn();
    render(modal({ onClose, closeOnOutsideClick: true }));
    await pressOutside(pointerType);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("follows the caller when the modal changes mode while open", async () => {
    const onClose = vi.fn();
    const view = render(modal({ onClose, closeOnOutsideClick: true }));
    view.rerender(modal({ onClose }));
    await pressOutside();
    expect(onClose).not.toHaveBeenCalled();
    view.rerender(modal({ onClose, closeOnOutsideClick: true }));
    await pressOutside();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the drag is off too", async () => {
    const onClose = vi.fn();
    render(modal({ onClose, dragToDismiss: false }));
    await pressOutside();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stays blocked when the modal is not dismissible, even opted in", async () => {
    const onClose = vi.fn();
    render(modal({ onClose, dismissible: false, closeOnOutsideClick: true }));
    await pressOutside();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "close" })).toBeNull();
  });

  it("still closes from the close button after a press outside", async () => {
    const onClose = vi.fn();
    render(modal({ onClose }));
    await pressOutside();
    fireEvent.click(screen.getByRole("button", { name: "close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("still closes with Esc after a press outside", async () => {
    const onClose = vi.fn();
    render(modal({ onClose }));
    await pressOutside();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("the focus after a press outside the desktop dialog", () => {
  beforeEach(() => {
    vi.mocked(useIsMobile).mockReturnValue(false);
  });

  it("comes back to the dialog, and Shift+Tab stays inside it", async () => {
    render(modal({ onClose: vi.fn() }));
    // What a browser does on a press over something that cannot be focused.
    (document.activeElement as HTMLElement).blur();
    await pressOutside();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveFocus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(screen.getByLabelText("Amount")).toHaveFocus();
  });

  it("is left alone while something still holds it", async () => {
    render(modal({ onClose: vi.fn() }));
    screen.getByLabelText("Amount").focus();
    await pressOutside();
    expect(screen.getByLabelText("Amount")).toHaveFocus();
  });
});
