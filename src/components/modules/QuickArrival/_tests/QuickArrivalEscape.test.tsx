import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useIsMobile } from "@/hooks/useIsMobile";
import QuickArrivalModal from "../QuickArrivalModal";

vi.mock("@/app/[locale]/(app)/_actions/settlementActions", () => ({
  getSettlementContextAction: vi.fn().mockResolvedValue({ ok: true, contexts: [] }),
}));
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => Object.assign((key: string) => key, { rich: (key: string) => key, has: () => true }),
}));
vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: vi.fn() }));

// The real modal and the real calendar, unlike the rest of this folder: this is about how they stack.
describe.each([
  ["computer", false],
  ["phone", true],
])("Escape with the arrival calendar open on a %s", (_name, isMobile) => {
  beforeEach(() => {
    vi.mocked(useIsMobile).mockReturnValue(isMobile);
  });

  it("closes only the calendar and keeps the chosen day", async () => {
    const onClose = vi.fn();
    render(
      <QuickArrivalModal
        isOpen
        onClose={onClose}
        subtitle="AmiAmi"
        items={[{ id: "product-1", name: "Nendoroid Miku", quantity: 1 }]}
        locale="en"
        onSubmit={vi.fn()}
      />,
    );
    await act(async () => {});
    const trigger = document.getElementById("quick-arrival-received")!;
    const initialDay = trigger.textContent;
    const calendar = () => document.querySelector('[role="dialog"] [role="grid"]');

    fireEvent.click(trigger);
    // The previous month always has selectable days, whatever day the test runs.
    fireEvent.click(screen.getByRole("button", { name: /previous month/i }));
    await act(async () => fireEvent.click(screen.getByText("15")));
    const chosenDay = trigger.textContent;
    expect(chosenDay).not.toBe(initialDay);

    fireEvent.click(trigger);
    expect(calendar()).not.toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(calendar()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(trigger).toHaveTextContent(chosenDay!);
    expect(trigger).toHaveFocus();

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
