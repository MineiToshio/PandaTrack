import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import DatePickerInput from "@/components/core/DatePickerInput";

const DEC_10 = new Date(2026, 11, 10);

function renderPicker(props: Partial<React.ComponentProps<typeof DatePickerInput>> = {}) {
  const onChange = vi.fn();
  render(<DatePickerInput id="date" value={DEC_10} onChange={onChange} placeholder="Pick a date" {...props} />);
  const trigger = document.getElementById("date") as HTMLButtonElement;
  return { onChange, trigger, open: () => act(() => fireEvent.click(trigger)) };
}

const day = (label: RegExp) => screen.getByRole<HTMLButtonElement>("button", { name: label });

describe("DatePickerInput", () => {
  it("allows any day unless a limit is given", () => {
    const { open } = renderPicker();
    open();
    expect(day(/December 31st, 2026/).disabled).toBe(false);
  });

  it("refuses the days after maxDate and keeps maxDate itself", () => {
    const { open, onChange } = renderPicker({ maxDate: new Date(2026, 11, 23) });
    open();
    expect(day(/December 24th, 2026/).disabled).toBe(true);
    fireEvent.click(day(/December 23rd, 2026/));
    expect(onChange.mock.calls[0][0].getDate()).toBe(23);
  });

  it("speaks Spanish on a Spanish page and still starts the week on Sunday", () => {
    const { open } = renderPicker({ locale: "es" });
    open();
    expect(screen.getByText("diciembre 2026")).toBeTruthy();
    expect(day(/10 de diciembre de 2026/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ir al mes siguiente" })).toBeTruthy();
    expect(document.querySelector("thead th")?.getAttribute("aria-label")).toBe("domingo");
  });

  it("puts the label and the friendly value in the trigger's name", () => {
    const { trigger } = renderPicker({ inlineLabel: "When?", displayValue: "Today, 10 Dec" });
    expect(trigger.textContent).toBe("When? Today, 10 Dec");
  });

  it("leaves the focus on the trigger by default", () => {
    const { open, trigger } = renderPicker();
    trigger.focus();
    open();
    expect(document.activeElement).toBe(trigger);
  });

  it("closes with Esc and returns to the trigger without managing the focus otherwise", () => {
    const { open, trigger } = renderPicker();
    open();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("moves the focus into the calendar, and Esc closes only the calendar", () => {
    const outerEscape = vi.fn();
    document.addEventListener("keydown", outerEscape);
    const { open, trigger } = renderPicker({ manageFocus: true });
    open();
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(outerEscape).not.toHaveBeenCalled();
    document.removeEventListener("keydown", outerEscape);
  });
});
