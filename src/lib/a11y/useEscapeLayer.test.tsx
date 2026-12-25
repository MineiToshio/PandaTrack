import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useEscapeLayer } from "./useEscapeLayer";

function Layer({ isOpen = true, onEscape }: { isOpen?: boolean; onEscape: () => void }) {
  useEscapeLayer(isOpen, onEscape);
  return null;
}

const pressEscape = () => fireEvent.keyDown(document.body, { key: "Escape" });

describe("useEscapeLayer", () => {
  it("keeps the layer opened last on top when only the one below re-renders with a new callback", () => {
    const below = vi.fn();
    const top = vi.fn();
    const belowView = render(<Layer onEscape={() => {}} />);
    const topView = render(<Layer onEscape={top} />);
    belowView.rerender(<Layer onEscape={below} />);
    pressEscape();
    expect([below.mock.calls.length, top.mock.calls.length]).toEqual([0, 1]);

    topView.unmount();
    pressEscape();
    expect([below.mock.calls.length, top.mock.calls.length]).toEqual([1, 1]);
  });

  it("goes by opening order, not by place in the tree", () => {
    const first = vi.fn();
    const second = vi.fn();
    const layers = (isFirstOpen: boolean) => (
      <>
        <Layer isOpen={isFirstOpen} onEscape={first} />
        <Layer onEscape={second} />
      </>
    );
    const view = render(layers(false));
    view.rerender(layers(true));
    pressEscape();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it("keeps the key from every other listener while a layer is open, and only then", () => {
    const outsider = vi.fn();
    document.addEventListener("keydown", outsider, true);
    const view = render(<Layer onEscape={vi.fn()} />);
    pressEscape();
    expect(outsider).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "a" });
    expect(outsider).toHaveBeenCalledTimes(1);
    view.unmount();
    pressEscape();
    expect(outsider).toHaveBeenCalledTimes(2);
    document.removeEventListener("keydown", outsider, true);
  });
});
