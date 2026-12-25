import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import DeliveryStickyActionBar from "../DeliveryStickyActionBar";

// Predictable next-intl mock: labels resolve to their key so assertions are stable.
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

type Props = Parameters<typeof DeliveryStickyActionBar>[0];

function renderBar(overrides: Partial<Props>) {
  const handlers = {
    onMarkDelivered: vi.fn(),
    onReopen: vi.fn(),
    onUndoArrival: vi.fn(),
    onDelete: vi.fn(),
    onOpenActionsSheet: vi.fn(),
  };
  render(
    <DeliveryStickyActionBar
      deliveryId="d1"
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

describe("DeliveryStickyActionBar", () => {
  it("undoes or corrects a received delivery", async () => {
    const { onUndoArrival, onReopen } = renderBar({});
    expect(screen.getByRole("link", { name: "detail.actions.correctArrival" })).toHaveAttribute(
      "href",
      "/en/deliveries/d1/edit",
    );
    await userEvent.click(screen.getByRole("button", { name: "detail.stickyBar.undoArrival" }));
    expect(onUndoArrival).toHaveBeenCalledTimes(1);
    expect(onReopen).not.toHaveBeenCalled();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("announces the undo in progress and blocks a second tap", () => {
    renderBar({ isReopening: true });
    const undo = screen.getByRole("button", { name: "detail.stickyBar.undoArrival" });
    expect(undo).toHaveAttribute("aria-busy", "true");
    expect(undo).toBeDisabled();
  });

  it("announces the reopen of a cancelled delivery with a translated label", () => {
    renderBar({ status: "CANCELLED", isReopening: true });
    const reopen = screen.getByRole("button", { name: "detail.stickyBar.reopening" });
    expect(reopen).toHaveAttribute("aria-busy", "true");
    expect(reopen).toBeDisabled();
    expect(screen.queryByText("…")).toBeNull();
  });

  it("only offers to delete an undone arrival", async () => {
    const { onDelete } = renderBar({ status: "CANCELLED", isUndoneArrival: true });
    expect(screen.getAllByRole("button")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "detail.actions.delete" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});
