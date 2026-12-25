import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ItemTypePicker from "@/app/[locale]/(app)/orders/_components/share/ItemTypePicker";
import Combobox from "@/components/core/Combobox";
import DateInput from "@/components/core/DateInput";
import DatePickerInput from "@/components/core/DatePickerInput";
import DateRangePickerInput from "@/components/core/DateRangePickerInput";
import MultiTagAutocomplete from "@/components/core/MultiTagAutocomplete";
import SearchableSelect from "@/components/core/SearchableSelect";
import Select from "@/components/core/Select";
import Tooltip from "@/components/core/Tooltip";
import FilterDrawer from "@/components/modules/FilterDrawer";
import { MobilePicker } from "@/components/modules/MobilePicker";
import { StoreCombobox } from "@/components/modules/StoreCombobox";
import { useIsMobile } from "@/hooks/useIsMobile";
import Modal from "../Modal";

vi.mock("next-intl", () => ({ useLocale: () => "en", useTranslations: () => (key: string) => key }));
vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: vi.fn() }));

const OPTIONS = [
  { value: "figure", label: "Figure" },
  { value: "manga", label: "Manga" },
];
const noop = () => {};

/** Something that keeps its own open state, for the layers whose parent owns it. */
function Toggled({ children }: { children: (open: boolean, setOpen: (open: boolean) => void) => ReactElement }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        open layer
      </button>
      {children(open, setOpen)}
    </>
  );
}

const clickTrigger = () => fireEvent.click(document.getElementById("field")!);
const focusField = () => act(() => document.getElementById("field")!.focus());
const clickToggle = () => fireEvent.click(screen.getByRole("button", { name: "open layer" }));
const dialogCount = () => document.querySelectorAll('[role="dialog"]').length;
const listCount = () => document.querySelectorAll('[role="listbox"]').length;
const tooltipCount = () => document.querySelectorAll('[role="tooltip"]').length;

type Layer = { name: string; element: ReactElement; open: () => void; count: () => number };

const LAYERS: Layer[] = [
  {
    name: "DatePickerInput",
    element: <DatePickerInput id="field" value={null} onChange={noop} placeholder="Day" />,
    open: clickTrigger,
    count: dialogCount,
  },
  {
    name: "DateRangePickerInput",
    element: (
      <DateRangePickerInput id="field" from={null} to={null} clearLabel="Clear" onChange={noop} placeholder="Range" />
    ),
    open: () => fireEvent.click(document.querySelector('[data-testid="layer"] [aria-haspopup="dialog"]')!),
    count: dialogCount,
  },
  {
    name: "DateInput",
    element: <DateInput id="field" value={null} onChange={noop} placeholder="Day" />,
    open: clickTrigger,
    count: dialogCount,
  },
  {
    name: "Select",
    element: <Select id="field" value="" onChange={noop} options={OPTIONS} aria-label="Type" />,
    open: clickTrigger,
    count: listCount,
  },
  {
    name: "Combobox",
    element: (
      <Combobox
        id="field"
        value={null}
        onChange={noop}
        options={OPTIONS}
        placeholder="Type"
        searchPlaceholder="Search"
      />
    ),
    open: clickTrigger,
    count: listCount,
  },
  {
    name: "SearchableSelect",
    element: (
      <SearchableSelect
        id="field"
        value={null}
        onChange={noop}
        options={OPTIONS}
        placeholder="Type"
        clearLabel="Clear"
        noResultsLabel="None"
      />
    ),
    open: focusField,
    count: listCount,
  },
  {
    name: "MultiTagAutocomplete",
    element: (
      <MultiTagAutocomplete
        id="field"
        options={OPTIONS}
        selectedValues={[]}
        onChange={noop}
        placeholder="Tags"
        removeItemAriaLabel={(label) => label}
      />
    ),
    open: focusField,
    count: listCount,
  },
  {
    name: "StoreCombobox searching in place",
    element: (
      <StoreCombobox
        id="field"
        options={[{ id: "1", name: "AmiAmi" }]}
        value={null}
        onChange={noop}
        placeholder="Store"
        emptyLabel="None"
        mobileTitle="Store"
        mobileSearchPlaceholder="Search"
        onCreate={async () => null}
        createLabel={(name) => name}
      />
    ),
    open: clickTrigger,
    count: listCount,
  },
  {
    name: "ItemTypePicker",
    element: (
      <Toggled>
        {(open, setOpen) => (
          <ItemTypePicker
            instanceId="1"
            value={null}
            productTypeKeys={["figure"]}
            tProductTypes={(key) => key}
            placeholder="Type"
            ariaLabelFor={(label) => label}
            open={open}
            onOpenChange={setOpen}
            onChange={noop}
          />
        )}
      </Toggled>
    ),
    open: clickToggle,
    count: listCount,
  },
  {
    name: "MobilePicker",
    element: (
      <Toggled>
        {(open, setOpen) => (
          <MobilePicker
            open={open}
            onOpenChange={setOpen}
            title="Type"
            searchable
            options={OPTIONS}
            selectedValue={null}
            onSelect={noop}
          />
        )}
      </Toggled>
    ),
    open: clickToggle,
    count: listCount,
  },
  {
    name: "FilterDrawer",
    element: (
      <Toggled>
        {(open, setOpen) => (
          <FilterDrawer
            open={open}
            onOpenChange={setOpen}
            title="Filters"
            sections={[]}
            values={{}}
            onChange={noop}
            onApply={noop}
            onClear={noop}
            applyLabel="Apply"
            clearLabel="Clear"
          />
        )}
      </Toggled>
    ),
    open: clickToggle,
    count: dialogCount,
  },
  {
    name: "a second Modal",
    element: (
      <Toggled>
        {(open, setOpen) => (
          <Modal isOpen={open} onClose={() => setOpen(false)} title="Celebration" closeOnOutsideClick>
            <p>Well done</p>
          </Modal>
        )}
      </Toggled>
    ),
    open: clickToggle,
    count: () => screen.queryAllByText("Well done").filter((node) => !node.closest('[data-state="closed"]')).length,
  },
  {
    name: "a centered Modal",
    element: (
      <Toggled>
        {(open, setOpen) => (
          <Modal isOpen={open} onClose={() => setOpen(false)} title="Celebration" presentation="centered">
            <p>Well done</p>
          </Modal>
        )}
      </Toggled>
    ),
    open: clickToggle,
    count: () => screen.queryAllByText("Well done").length,
  },
  {
    name: "Tooltip",
    element: <Tooltip content="Help">?</Tooltip>,
    open: () => act(() => screen.getByRole("button", { name: "?" }).focus()),
    count: tooltipCount,
  },
];

const pressEscape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

// Nothing here is mocked but the viewport: the phone case goes through Vaul and Radix.
describe.each([
  ["computer", false],
  ["phone", true],
])("Escape with something open over the modal on a %s", (_name, isMobile) => {
  beforeEach(() => {
    vi.mocked(useIsMobile).mockReturnValue(isMobile);
  });

  it.each(LAYERS)("closes only the $name, then the modal", ({ element, open, count }) => {
    const onClose = vi.fn();
    render(
      <Modal isOpen onClose={onClose} title="Payment">
        <input aria-label="Amount" />
        <div data-testid="layer">{element}</div>
      </Modal>,
    );
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "50" } });
    const closedCount = count();
    open();
    expect(count()).toBe(closedCount + 1);

    pressEscape();
    expect(count()).toBe(closedCount);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Amount")).toHaveValue("50");

    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes only the calendar while Escape is held down", () => {
    const onClose = vi.fn();
    render(
      <Modal isOpen onClose={onClose} title="Payment">
        <DatePickerInput id="field" value={null} onChange={noop} placeholder="Day" />
      </Modal>,
    );
    const closedCount = dialogCount();
    clickTrigger();

    pressEscape();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape", repeat: true });

    expect(dialogCount()).toBe(closedCount);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("leaves the modal below alone when the one on top cannot be dismissed", () => {
    const onClose = vi.fn();
    const onCloseTop = vi.fn();
    const both = (topOpen: boolean) => (
      <>
        <Modal isOpen onClose={onClose} title="Payment">
          <input aria-label="Amount" />
        </Modal>
        <Modal isOpen={topOpen} onClose={onCloseTop} title="Saving" dismissible={false} />
      </>
    );
    const view = render(both(false));
    view.rerender(both(true));
    pressEscape();
    expect(onCloseTop).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
