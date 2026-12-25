import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import DateRangePickerInput from "@/components/core/DateRangePickerInput";

describe("DateRangePickerInput, Esc", () => {
  it("closes the calendar and returns the focus to the trigger", () => {
    render(
      <DateRangePickerInput
        id="range"
        from={null}
        to={null}
        onChange={vi.fn()}
        placeholder="Pick a range"
        clearLabel="Clear"
      />,
    );
    const trigger = screen.getByRole("button", { name: "Pick a range" });
    fireEvent.click(trigger);
    screen.getByRole("button", { name: /next month/i }).focus();

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();
  });
});
