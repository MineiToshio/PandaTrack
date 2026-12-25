import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Modal from "../Modal";
import type { ModalProps } from "../Modal.types";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: () => true }));

const GRAB_BAR = ".mx-auto.h-1.w-9";
const DRAG_DISTANCE_PX = 400;
/** Vaul ignores a drag that starts within half a second of the sheet opening. */
const VAUL_OPEN_GRACE_MS = 1000;

function modal(props: Partial<ModalProps> & Pick<ModalProps, "onClose">) {
  return (
    <Modal isOpen title="Payment" {...props}>
      <input aria-label="Amount" />
      <p>Body</p>
    </Modal>
  );
}

/** Drags the sheet down by its content with a finger, through Vaul's real gesture code. */
function dragDown() {
  vi.setSystemTime(Date.now() + VAUL_OPEN_GRACE_MS);
  const target = screen.getByText("Body");
  const pointer = { pointerId: 1, pointerType: "touch", clientX: 0 };
  fireEvent.pointerDown(target, { ...pointer, clientY: 0 });
  fireEvent.pointerMove(target, { ...pointer, clientY: DRAG_DISTANCE_PX / 2 });
  fireEvent.pointerMove(target, { ...pointer, clientY: DRAG_DISTANCE_PX });
  fireEvent.pointerUp(target, { ...pointer, clientY: DRAG_DISTANCE_PX });
}

describe("dragging the mobile sheet down", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // Two things jsdom lacks and Vaul reads: pointer capture, and a computed transform in matrix form.
    Element.prototype.setPointerCapture = vi.fn();
    const realGetComputedStyle = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
      const style = realGetComputedStyle(element, pseudo);
      const offset = /translate3d\(0(?:px)?, (-?[\d.]+)px/.exec((element as HTMLElement).style.transform)?.[1];
      if (!offset) return style;
      return new Proxy(style, {
        get: (target, key) => (key === "transform" ? `matrix(1, 0, 0, 1, 0, ${offset})` : Reflect.get(target, key)),
      });
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Reflect.deleteProperty(Element.prototype, "setPointerCapture");
  });

  it("does nothing by default: no grab bar, and what was typed stays", () => {
    const onClose = vi.fn();
    render(modal({ onClose }));
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "50" } });
    expect(document.querySelector(GRAB_BAR)).toBeNull();
    dragDown();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog").style.transform).toBe("");
    expect(screen.getByLabelText("Amount")).toHaveValue("50");
  });

  it("closes, with its grab bar, when the caller opts in to loose gestures", () => {
    const onClose = vi.fn();
    render(modal({ onClose, closeOnOutsideClick: true }));
    expect(document.querySelector(GRAB_BAR)).not.toBeNull();
    dragDown();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("follows the caller when the modal changes mode while open", () => {
    const onClose = vi.fn();
    const view = render(modal({ onClose, closeOnOutsideClick: true }));
    view.rerender(modal({ onClose }));
    dragDown();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("offers no grab bar on a modal that cannot be dismissed", () => {
    const onClose = vi.fn();
    render(modal({ onClose, closeOnOutsideClick: true, dismissible: false }));
    expect(document.querySelector(GRAB_BAR)).toBeNull();
    dragDown();
    expect(onClose).not.toHaveBeenCalled();
  });
});
