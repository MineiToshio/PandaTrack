import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Toast from "@/components/core/Toast/Toast";
import type { ToastItem } from "@/contexts/ToastContext";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

const DURATION_MS = 4000;
const EXIT_MS = 280;

function renderToast(overrides: Partial<ToastItem> = {}) {
  const onRemove = vi.fn();
  const onUndo = vi.fn();
  render(
    <Toast
      toast={{
        id: "toast-1",
        message: "Paid",
        variant: "success",
        duration: DURATION_MS,
        action: { label: "Undo", onClick: onUndo },
        ...overrides,
      }}
      onRemove={onRemove}
    />,
  );
  return { onRemove, onUndo, toast: screen.getByRole("status"), undo: screen.getByRole("button", { name: "Undo" }) };
}

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("Toast countdown", () => {
  it("dismisses itself after its duration", () => {
    const { onRemove } = renderToast();
    advance(DURATION_MS + EXIT_MS);
    expect(onRemove).toHaveBeenCalledWith("toast-1");
  });

  it("stops under the pointer and resumes with the time that was left", () => {
    const { onRemove, toast } = renderToast();
    advance(3000);
    fireEvent.pointerEnter(toast);
    advance(60_000);
    expect(onRemove).not.toHaveBeenCalled();
    fireEvent.pointerLeave(toast);
    advance(900);
    expect(onRemove).not.toHaveBeenCalled();
    advance(100 + EXIT_MS);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it("stops while one of its controls has the focus", () => {
    const { onRemove, undo } = renderToast();
    act(() => undo.focus());
    advance(60_000);
    expect(onRemove).not.toHaveBeenCalled();
    act(() => undo.blur());
    advance(DURATION_MS + EXIT_MS);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});

describe("Toast onDismiss", () => {
  it("runs once, and not before the pointer lets the toast go", () => {
    const onDismiss = vi.fn();
    const { toast } = renderToast({ onDismiss });
    fireEvent.pointerEnter(toast);
    advance(60_000);
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.pointerLeave(toast);
    advance(DURATION_MS + EXIT_MS);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("runs after the action, which may still need what it clears", () => {
    const calls: string[] = [];
    const { undo } = renderToast({
      action: { label: "Undo", onClick: () => calls.push("action") },
      onDismiss: () => calls.push("dismiss"),
    });
    fireEvent.click(undo);
    expect(calls).toEqual(["action", "dismiss"]);
  });
});

describe("Toast focusAction", () => {
  it("never takes the focus by default", () => {
    const { toast } = renderToast();
    advance(100);
    expect(toast.contains(document.activeElement)).toBe(false);
  });

  it("focuses the notice, not its button, and still expires", () => {
    const { toast, onRemove } = renderToast({ focusAction: true });
    advance(100);
    expect(document.activeElement).toBe(toast);
    advance(DURATION_MS + EXIT_MS);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it("ignores a press that was meant for the screen that just closed", () => {
    const { undo, onUndo } = renderToast({ focusAction: true });
    advance(100);
    fireEvent.click(undo);
    expect(onUndo).not.toHaveBeenCalled();
    advance(600);
    fireEvent.click(undo);
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it("gives the focus back when it leaves", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    renderToast({ focusAction: true });
    advance(100);
    expect(document.activeElement).not.toBe(opener);
    advance(DURATION_MS);
    expect(document.activeElement).toBe(opener);
  });
});
