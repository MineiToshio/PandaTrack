import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import imageIntake from "@/i18n/locales/en/imageIntake.json";
import common from "@/i18n/locales/en/common.json";
import components from "@/i18n/locales/en/components.json";
import { DAILY_PHOTO_CAP, MAX_IMAGE_FILE_BYTES } from "@/lib/imageIntake/constants";
import type { ImageIntakeDraft } from "@/lib/imageIntake/draftSchema";
import { deriveIntakeFill, type IntakeFill } from "@/lib/imageIntake/intakeFormFill";
import { IMAGE_INTAKE_ENTRY_SOURCE_FIELD, IMAGE_INTAKE_FILES_FIELD } from "../../../../_actions/imageIntakeContract";
import PhotoIntakePanel from "../PhotoIntakePanel";

const { extract, query, stash, sweep, session } = vi.hoisted(() => ({
  extract: vi.fn(),
  query: { value: "" },
  stash: vi.fn(),
  sweep: vi.fn(),
  session: vi.fn(),
}));

vi.mock("next/image", () => ({
  default: ({ alt }: { alt: string }) => <span data-testid="thumb" aria-label={alt} />,
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(query.value) }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("@/lib/auth/auth-client", () => ({ authClient: { getSession: session } }));
vi.mock("@/lib/pwa/shareStash", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/pwa/shareStash")>()),
  readAndClearShareStash: stash,
  sweepExpiredShareStash: sweep,
}));
vi.mock("../../../../_actions/imageIntakeExtractAction", () => ({ extractOrderFromImagesAction: extract }));

/** jsdom never fires `load` on an image, so only the measurement itself is stubbed. */
const dimensionsByUrl = new Map<string, { width: number; height: number }>();
vi.mock("@/lib/images/readImageDimensions", () => ({
  readImageDimensionsFromUrl: (url: string) => Promise.resolve(dimensionsByUrl.get(url) ?? null),
}));
const sourceByName = new Map<string, { width: number; height: number }>();
const preparedBytesByName = new Map<string, number>();
vi.mock("@/lib/images/compressForIntake", () => ({
  prepareSubmissionForIntake: async (files: File[]) => {
    const results = files.map((file) => ({
      segments: [
        {
          blob: new Blob([new Uint8Array(preparedBytesByName.get(file.name) ?? 1024)], { type: "image/webp" }),
          mimeType: "image/webp",
        },
      ],
      source: sourceByName.get(file.name) ?? { width: 1179, height: 2556 },
    }));
    const totalBytes = results.flatMap(({ segments }) => segments).reduce((sum, { blob }) => sum + blob.size, 0);
    return { results, totalBytes, webpQuality: 0.85, usedFallbackQuality: false, fits: totalBytes <= 3.5 * 1024 ** 2 };
  },
}));

type Quota = React.ComponentProps<typeof PhotoIntakePanel>["quota"];
const ROOM = {
  limit: 20,
  usedPhotos: 1,
  remaining: 19,
  periodKey: "2026-07",
  renewalAtIso: "2026-08-01T00:00:00.000Z",
} satisfies Quota;

const draft: ImageIntakeDraft = {
  store: {
    matchedStoreId: "store-1",
    name: { value: "Pop Dealer", source: "read" },
    phone: { value: null, source: null },
    candidates: [],
  },
  currency: { value: "PEN", source: "read" },
  orderDate: { value: "2026-07-20", source: "read" },
  totalCost: { value: 15000, source: "read" },
  groups: [
    {
      sourcePhrase: "el pack de Gojo",
      reason: "split",
      doubtful: false,
      priceSplit: "divided-lot",
      products: [
        { name: "Gojo", unitPrice: 7500, suggestedProductTypeKey: null, referenceUrl: null },
        { name: "Gojo (chase)", unitPrice: 7500, suggestedProductTypeKey: null, referenceUrl: null },
      ],
    },
  ],
  payments: [{ amount: { value: 5000, source: "read" }, paidAt: { value: "2026-07-20", source: "read" } }],
  delivery: null,
  warnings: [{ code: "price-split-uneven", detail: "el pack de Gojo" }],
};

const onRead = vi.fn();
const onClear = vi.fn();
const onReadingChange = vi.fn();

function Harness({ quota, hasEditedRead = false }: { quota: Quota; hasEditedRead?: boolean }) {
  const [read, setRead] = useState<{ fill: IntakeFill; photoCount: number } | null>(null);
  return (
    <PhotoIntakePanel
      userId="user-1"
      quota={quota}
      fill={read?.fill ?? null}
      photoCount={read?.photoCount ?? 0}
      hasKeptTyped={false}
      hasEditedRead={hasEditedRead}
      onRead={(reading) => {
        onRead(reading);
        setRead({
          fill: deriveIntakeFill(reading.draft, { photoCount: reading.photoCount, todayIso: "2026-08-01" }),
          photoCount: reading.photoCount,
        });
      }}
      onReadingChange={onReadingChange}
      onClear={() => {
        onClear();
        setRead(null);
      }}
    />
  );
}

function renderPanel(quota: Quota = ROOM, hasEditedRead = false) {
  return render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ imageIntake, common, components }}>
      <Harness quota={quota} hasEditedRead={hasEditedRead} />
    </NextIntlClientProvider>,
  );
}

const photo = (name: string, lastModified = 0) => new File(["x"], name, { type: "image/png", lastModified });

async function attach(...files: File[]) {
  await act(async () => {
    fireEvent.paste(document.body, {
      clipboardData: {
        types: ["Files"],
        items: files.map((file) => ({ kind: "file", type: file.type, getAsFile: () => file })),
        files,
      },
    });
  });
}

const readButton = () => screen.getByRole("button", { name: /^Read / });
const uploaded = (call = 0) => (extract.mock.calls[call][0] as FormData).getAll(IMAGE_INTAKE_FILES_FIELD) as File[];

beforeEach(() => {
  vi.clearAllMocks();
  query.value = "";
  dimensionsByUrl.clear();
  sourceByName.clear();
  preparedBytesByName.clear();
  session.mockResolvedValue({ data: null });
  stash.mockResolvedValue({ outcome: "empty" });
  extract.mockResolvedValue({ ok: true, draft, usageId: "usage-1", baseCurrencyCode: "PEN" });
  let nextUrl = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:preview-${nextUrl++}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe("before reading", () => {
  it("explains itself and offers no reading without photos", () => {
    renderPanel();
    expect(screen.getByText(/What you can upload:/)).toBeInTheDocument();
    expect(screen.getByText(/You have 19 left this month/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Read / })).toBeNull();
  });

  it("asks for a base currency instead of attaching photos without one", () => {
    renderPanel(null);
    expect(screen.getByRole("link", { name: "Go to settings" })).toHaveAttribute("href", "/en/settings");
    expect(screen.queryByText("Add photos")).toBeNull();
  });

  it("says when the monthly photos ran out and when they come back", () => {
    renderPanel({ ...ROOM, usedPhotos: 20, remaining: 0 });
    expect(screen.getByText("You have used your 20 AI photos for this month.")).toBeInTheDocument();
    expect(screen.getByText(/They renew on/)).toBeInTheDocument();
    expect(screen.queryByText("Add photos")).toBeNull();
  });

  it("stops a batch over the monthly balance with both numbers", async () => {
    renderPanel({ ...ROOM, usedPhotos: 18, remaining: 2 });
    await attach(photo("a.png"), photo("b.png"), photo("c.png"));
    expect(screen.getByText(/about to upload 3 photos and you have 2 left. Remove 1/)).toBeInTheDocument();
    expect(readButton()).toBeDisabled();
  });

  it("stops a batch over the daily limit, but never an unlimited account", async () => {
    const batch = Array.from({ length: DAILY_PHOTO_CAP + 1 }, (_, index) => photo(`${index}.png`));
    const { unmount } = renderPanel();
    await attach(...batch);
    expect(screen.getByText(`You can read ${DAILY_PHOTO_CAP} more photos today. Remove 1.`)).toBeInTheDocument();
    expect(readButton()).toBeDisabled();
    unmount();
    renderPanel({ ...ROOM, remaining: null, limit: null });
    await attach(...batch);
    expect(readButton()).toBeEnabled();
    expect(screen.queryByText(/left this month/)).toBeNull();
  });

  it("refuses a file that is not a photo", async () => {
    renderPanel();
    await attach(new File(["x"], "receipt.pdf", { type: "application/pdf" }));
    fireEvent.drop(screen.getByText("Add photos"), {
      dataTransfer: {
        types: ["Files"],
        items: [
          {
            kind: "file",
            type: "application/pdf",
            getAsFile: () => new File(["x"], "a.pdf", { type: "application/pdf" }),
          },
        ],
        files: [],
      },
    });
    expect(screen.getByText("Only PNG, JPEG and WebP images are accepted.")).toBeInTheDocument();
  });

  it("names a crop that is too wide as soon as it is attached, and lifts the refusal with it", async () => {
    dimensionsByUrl.set("blob:preview-1", { width: 3000, height: 300 });
    renderPanel();
    await attach(photo("chat.png"), photo("crop.png"));
    expect(
      await screen.findByText(/Photo 2 \(crop.png\): it is too wide.*3000 x 300 px.*at least 556 px/),
    ).toBeVisible();
    expect(readButton()).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Remove crop.png" }));
    expect(screen.queryByText(/too wide/)).toBeNull();
    expect(readButton()).toBeEnabled();
  });

  it("revokes every preview, removed or not", async () => {
    const { unmount } = renderPanel();
    await attach(photo("a.png"), photo("b.png"));
    await userEvent.click(screen.getByRole("button", { name: "Remove a.png" }));
    unmount();
    expect(vi.mocked(URL.revokeObjectURL).mock.calls.flat().sort()).toEqual(["blob:preview-0", "blob:preview-1"]);
  });
});

describe("reading", () => {
  it("reads once, only when asked, and says what it filled", async () => {
    let finish: (value: unknown) => void = () => undefined;
    extract.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    renderPanel();
    await attach(photo("a.png"));
    expect(extract).not.toHaveBeenCalled();
    const button = screen.getByRole("button", { name: "Read photo" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByText("Reading your photos")).toBeInTheDocument();
    expect(onReadingChange).toHaveBeenLastCalledWith(true);
    // A photo pasted meanwhile would belong to no reading.
    await attach(photo("late.png"));
    await waitFor(() => expect(extract).toHaveBeenCalledOnce());
    await act(async () => finish({ ok: true, draft, usageId: "usage-1", baseCurrencyCode: "PEN" }));

    expect(onRead).toHaveBeenCalledExactlyOnceWith({ draft, usageId: "usage-1", photoCount: 1 });
    expect(onReadingChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByText("We filled in the form with your photo").closest('[role="status"]')).toHaveTextContent(
      /We found the store, 2 products with their prices, and a payment of S\/\s?50\.00\. We did not see the arrival date\./,
    );
    expect(screen.getByText(/We split the S\/\s?150\.00 of “el pack de Gojo” evenly/)).toBeInTheDocument();
    expect(screen.getByText(/You have 18 left this month/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Read / })).toBeNull();
    expect(screen.queryByText(/What you can upload/)).toBeNull();
  });

  it("uploads the photos in the order on screen: by capture time, then as moved by hand", async () => {
    preparedBytesByName.set("old.png", 10).set("mid.png", 20).set("new.png", 30);
    renderPanel();
    await attach(photo("new.png", 300), photo("old.png", 100), photo("mid.png", 200));
    await userEvent.click(screen.getByRole("button", { name: "Move photo 3 earlier" }));
    await userEvent.click(readButton());
    await waitFor(() => expect(extract).toHaveBeenCalledOnce());
    expect(uploaded().map(({ size }) => size)).toEqual([10, 30, 20]);
  });

  it("reads everything again when a photo is added, warning about what it replaces", async () => {
    renderPanel(ROOM, true);
    await attach(photo("a.png"));
    await userEvent.click(readButton());
    await screen.findByText(/We filled in/);
    expect(screen.queryByText(/Reading again replaces them/)).toBeNull();
    await attach(photo("b.png"));
    expect(screen.getByText(/Reading again replaces them/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Read the 2 photos again" }));
    await waitFor(() => expect(extract).toHaveBeenCalledTimes(2));
    expect(uploaded(1)).toHaveLength(2);
  });

  it("removes the photos and what they filled together", async () => {
    renderPanel();
    await attach(photo("a.png"));
    await userEvent.click(readButton());
    await userEvent.click(await screen.findByRole("button", { name: /Remove the photos and what they filled/ }));
    expect(onClear).toHaveBeenCalledOnce();
    expect(screen.queryByTestId("thumb")).toBeNull();
    expect(screen.getByText(/What you can upload/)).toBeInTheDocument();
  });

  it("hides and shows the photos after reading", async () => {
    renderPanel();
    await attach(photo("a.png"));
    await userEvent.click(readButton());
    await userEvent.click(await screen.findByRole("button", { name: "Hide photos" }));
    expect(screen.getByTestId("thumb")).not.toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "View photo" }));
    expect(screen.getByTestId("thumb")).toBeVisible();
  });
});

describe("a reading that does not go through", () => {
  it("keeps the photos and says why, with a reference", async () => {
    extract.mockResolvedValue({ ok: false, code: "server-error" });
    renderPanel();
    await attach(photo("a.png"));
    await userEvent.click(readButton());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      /Something went wrong. Try again.*Your photos are still attached.*Failure reference/,
    );
    expect(readButton()).toBeEnabled();
    expect(onRead).not.toHaveBeenCalled();
  });

  it("survives a request that never comes back", async () => {
    extract.mockRejectedValue(new Error("killed"));
    renderPanel();
    await attach(photo("a.png"));
    await userEvent.click(readButton());
    expect(await screen.findByRole("alert")).toHaveTextContent(/Something went wrong/);
  });

  it("names a photo refused only once it was prepared, without sending anything", async () => {
    sourceByName.set("crop.png", { width: 3000, height: 300 });
    renderPanel();
    await attach(photo("crop.png"));
    await userEvent.click(readButton());
    expect(await screen.findByText(/crop.png.*too wide/)).toBeInTheDocument();
    expect(extract).not.toHaveBeenCalled();
  });

  it("judges weight on what is sent, naming the photo that is still too heavy", async () => {
    preparedBytesByName.set("dense.png", MAX_IMAGE_FILE_BYTES + 1);
    renderPanel();
    await attach(photo("dense.png"));
    await userEvent.click(readButton());
    expect(await screen.findByText(/dense.png.*even optimized/)).toBeInTheDocument();
    expect(extract).not.toHaveBeenCalled();
  });

  it("reads a photo that was heavy only before preparing it", async () => {
    renderPanel();
    await attach(new File([new Uint8Array(2.7 * 1024 ** 2)], "full.png", { type: "image/png" }));
    await userEvent.click(readButton());
    await waitFor(() => expect(extract).toHaveBeenCalledOnce());
  });

  it("says how many photos fit when all of them do not", async () => {
    const names = ["1.png", "2.png", "3.png", "4.png", "5.png"];
    names.forEach((name) => preparedBytesByName.set(name, 900 * 1024));
    renderPanel();
    await attach(...names.map((name) => photo(name)));
    await userEvent.click(readButton());
    expect(await screen.findByText(/Send the first 3/)).toBeInTheDocument();
    expect(extract).not.toHaveBeenCalled();
  });
});

describe("arriving from a share", () => {
  it("attaches the shared photos and waits for the button", async () => {
    query.value = "source=share";
    session.mockResolvedValue({ data: { session: { createdAt: "2026-08-01T00:00:00Z" } } });
    stash.mockResolvedValue({ outcome: "picked", pickup: { files: [photo("shared.png")], createdAt: Date.now() } });
    renderPanel();
    expect(await screen.findByTestId("thumb")).toBeInTheDocument();
    expect(stash).toHaveBeenCalledExactlyOnceWith({ sessionStartedAt: Date.parse("2026-08-01T00:00:00Z") });
    expect(extract).not.toHaveBeenCalled();
    await userEvent.click(readButton());
    await waitFor(() => expect(extract).toHaveBeenCalledOnce());
    expect((extract.mock.calls[0][0] as FormData).get(IMAGE_INTAKE_ENTRY_SOURCE_FIELD)).toBe("SHARE");
  });

  it.each([
    ["source=share", { outcome: "identity-changed" }, imageIntake.share.attach],
    ["source=share&stash=failed", null, imageIntake.share.failed],
    ["source=ios-shortcut", null, imageIntake.share.ios],
  ])("asks for the photos again when %s brings none", async (search, outcome, message) => {
    query.value = search;
    if (outcome) stash.mockResolvedValue(outcome);
    renderPanel();
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(sweep).toHaveBeenCalledTimes(outcome ? 0 : 1);
    await attach(photo("a.png"));
    expect(within(document.body).queryByText(message)).toBeNull();
  });
});
