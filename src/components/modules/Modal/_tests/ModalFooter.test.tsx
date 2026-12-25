import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Modal from "@/components/modules/Modal/Modal";
import { useIsMobile } from "@/hooks/useIsMobile";

vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: vi.fn() }));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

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
