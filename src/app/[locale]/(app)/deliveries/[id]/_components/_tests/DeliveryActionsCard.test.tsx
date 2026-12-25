import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import DeliveryActionsCard from "../DeliveryActionsCard";

// Predictable next-intl mock: labels resolve to their key so assertions are stable.
vi.mock("next-intl", () => ({
  useTranslations: () => Object.assign((key: string) => key, { rich: (key: string) => key }),
}));

type Props = Parameters<typeof DeliveryActionsCard>[0];

function renderCard(overrides: Partial<Props>) {
  const handlers = {
    onMarkDelivered: vi.fn(),
    onReopen: vi.fn(),
    onUndoArrival: vi.fn(),
    onCancel: vi.fn(),
    onDelete: vi.fn(),
  };
  render(
    <DeliveryActionsCard
      status="DELIVERED"
      isUndoneArrival={false}
      editHref="/en/deliveries/d1/edit"
      isReopening={false}
      {...handlers}
      {...overrides}
    />,
  );
  return handlers;
}
const actionNames = () =>
  [...screen.queryAllByRole("link"), ...screen.queryAllByRole("button")].map((action) => action.textContent);

describe("DeliveryActionsCard", () => {
  it("lets a received delivery be corrected or undone, never reopened", async () => {
    const { onUndoArrival, onReopen } = renderCard({});
    expect(actionNames()).toEqual(["detail.actions.correctArrival", "detail.actions.undoArrival"]);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/en/deliveries/d1/edit");
    expect(screen.getByText("detail.actions.deliveredHelper")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "detail.actions.undoArrival" }));
    expect(onUndoArrival).toHaveBeenCalledTimes(1);
    expect(onReopen).not.toHaveBeenCalled();
  });

  it("announces the undo in progress and blocks a second click, keeping its name", () => {
    renderCard({ isReopening: true });
    const undo = screen.getByRole("button", { name: "detail.actions.undoArrival" });
    expect(undo).toHaveAttribute("aria-busy", "true");
    expect(undo).toBeDisabled();
  });

  it("reopens a cancelled delivery, but not an undone arrival", () => {
    renderCard({ status: "CANCELLED" });
    expect(actionNames()).toEqual(["detail.actions.reopen", "detail.actions.delete"]);
  });

  it("only offers to delete an undone arrival and says where to log it again", () => {
    renderCard({ status: "CANCELLED", isUndoneArrival: true });
    expect(actionNames()).toEqual(["detail.actions.delete"]);
    expect(screen.getByText("detail.actions.undoneHelper")).toBeInTheDocument();
  });

  it("keeps every action of a delivery on its way", () => {
    renderCard({ status: "IN_TRANSIT" });
    expect(actionNames().sort()).toEqual(
      ["cancel", "delete", "edit", "markDelivered"].map((action) => `detail.actions.${action}`),
    );
  });
});
