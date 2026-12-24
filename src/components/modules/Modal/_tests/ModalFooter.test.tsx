import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Modal from "@/components/modules/Modal/Modal";
import { useIsMobile } from "@/hooks/useIsMobile";

vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: vi.fn() }));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

const GRAB_HANDLE = ".mx-auto.h-1.w-9";

describe.each([
  ["dialog", false],
  ["sheet", true],
])("Modal custom footer in the %s", (_name, isMobile) => {
  beforeEach(() => {
    vi.mocked(useIsMobile).mockReturnValue(isMobile);
  });

  it("replaces the action buttons with the given content", () => {
    render(
      <Modal
        isOpen
        onClose={vi.fn()}
        title="Pay"
        footer={<p>Total</p>}
        primaryAction={{ label: "OK", onClick: vi.fn() }}
      >
        <p>body</p>
      </Modal>,
    );
    expect(screen.getByText("Total").closest("footer")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "OK" })).toBeNull();
  });

  it("renders no footer without one", () => {
    render(
      <Modal isOpen onClose={vi.fn()} title="Pay">
        <p>body</p>
      </Modal>,
    );
    expect(document.querySelector("footer")).toBeNull();
  });
});

describe("Modal dragToDismiss", () => {
  beforeEach(() => {
    vi.mocked(useIsMobile).mockReturnValue(true);
  });

  it("shows the grab handle by default", () => {
    render(
      <Modal isOpen onClose={vi.fn()} title="Pay">
        <p>body</p>
      </Modal>,
    );
    expect(document.querySelector(GRAB_HANDLE)).not.toBeNull();
  });

  it("hides the handle when off and still closes with the close button and Esc", () => {
    const onClose = vi.fn();
    render(
      <Modal isOpen onClose={onClose} title="Pay" dragToDismiss={false}>
        <p>body</p>
      </Modal>,
    );
    expect(document.querySelector(GRAB_HANDLE)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
