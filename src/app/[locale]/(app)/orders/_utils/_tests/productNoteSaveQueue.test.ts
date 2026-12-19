import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOTE_AUTOSAVE_DEBOUNCE_MS, ProductNoteSaveQueue, type ProductNoteSnapshot } from "../productNoteSaveQueue";

type Deferred = { note: string | null; resolve: (ok: boolean) => void; reject: (error: unknown) => void };

/** A queue whose every save waits until the test answers it, in the order the test chooses. */
function setup(initial: string | null) {
  const requests: Deferred[] = [];
  const snapshots: ProductNoteSnapshot[] = [];
  const onFailure = vi.fn();
  const queue = new ProductNoteSaveQueue({
    initial,
    save: (note) =>
      new Promise<boolean>((resolve, reject) => {
        requests.push({ note, resolve, reject });
      }),
    onChange: (snapshot) => snapshots.push(snapshot),
    onFailure,
  });
  /** Answers request `index` and lets the queue's promise chain run. */
  async function answer(index: number, ok: boolean | Error) {
    if (ok instanceof Error) requests[index].reject(ok);
    else requests[index].resolve(ok);
    await vi.advanceTimersByTimeAsync(0);
  }
  return { queue, requests, snapshots, onFailure, answer };
}

describe("ProductNoteSaveQueue", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows a keystroke at once and saves it only after the full typing pause", async () => {
    const { queue, requests, snapshots } = setup(null);
    queue.edit("Gift");
    expect(snapshots.at(-1)).toEqual({ draft: "Gift", status: "idle" });

    // Literal on purpose: the private-note cadence is 800ms across the app.
    await vi.advanceTimersByTimeAsync(799);
    expect(requests).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests.map((r) => r.note)).toEqual(["Gift"]);
  });

  it("trims what it stores, clears a blank note, and writes nothing for an unchanged one", async () => {
    const { queue, requests, answer } = setup("Signed");
    queue.edit("Signed  ");
    queue.flush();
    expect(requests).toHaveLength(0);

    queue.edit("  Obi  ");
    queue.flush();
    await answer(0, true);
    queue.edit("   ");
    queue.flush();
    expect(requests.map((r) => r.note)).toEqual(["Obi", null]);
  });

  it("sends the original text typed back during an in-flight save once that save lands (close mid-save)", async () => {
    const { queue, requests, answer } = setup("A");
    queue.edit("B");
    queue.flush();
    queue.edit("A");
    queue.flush(); // the modal closes
    expect(requests.map((r) => r.note)).toEqual(["B"]);

    await answer(0, true);
    expect(requests.map((r) => r.note)).toEqual(["B", "A"]);
    await answer(1, true);
    expect(queue.snapshot()).toEqual({ draft: "A", status: "saved" });
  });

  it("reverts a refusal to the last confirmed note, not to the note it opened with", async () => {
    const { queue, requests, answer, onFailure } = setup("A");
    queue.edit("B");
    queue.flush();
    await answer(0, true);
    queue.edit("C");
    queue.flush();
    await answer(1, false);

    expect(requests.map((r) => r.note)).toEqual(["B", "C"]);
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(queue.snapshot()).toEqual({ draft: "B", status: "idle" });
  });

  it("treats a thrown save like a refusal", async () => {
    const { queue, answer, onFailure } = setup("A");
    queue.edit("B");
    queue.flush();
    await answer(0, new Error("network"));
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(queue.snapshot().draft).toBe("A");
  });

  it("does not revert text typed after the refused save, and sends that newer text instead", async () => {
    const { queue, requests, answer } = setup("A");
    queue.edit("B");
    queue.flush();
    queue.edit("C");
    queue.flush(); // blur while B is out: waits, no second request
    await answer(0, false);

    expect(queue.snapshot().draft).toBe("C");
    expect(requests.map((r) => r.note)).toEqual(["B", "C"]);
  });

  it("ends consistent when a refusal lands while the refused text was typed back with a pause pending", async () => {
    const { queue, requests, answer } = setup("A");
    queue.edit("B");
    queue.flush();
    queue.edit("C");
    queue.edit("B"); // pause pending, same text as the request in flight
    await answer(0, false);
    await vi.advanceTimersByTimeAsync(NOTE_AUTOSAVE_DEBOUNCE_MS);

    // The refused text was the draft, so it reverts; nothing else is sent and nothing claims "saved".
    expect(requests.map((r) => r.note)).toEqual(["B"]);
    expect(queue.snapshot()).toEqual({ draft: "A", status: "idle" });
  });

  it("keeps one request in flight: a blur during an autosave is not a second write", async () => {
    const { queue, requests, answer } = setup(null);
    queue.edit("Gift");
    await vi.advanceTimersByTimeAsync(NOTE_AUTOSAVE_DEBOUNCE_MS);
    queue.flush();
    queue.flush();
    expect(requests).toHaveLength(1);
    await answer(0, true);
    expect(requests).toHaveLength(1);
    expect(queue.isSettled()).toBe(true);
  });

  it("says saved only while the draft matches what is stored", async () => {
    const { queue, answer, snapshots } = setup(null);
    queue.edit("B");
    queue.flush();
    expect(snapshots.at(-1)?.status).toBe("saving");
    await answer(0, true);
    expect(snapshots.at(-1)).toEqual({ draft: "B", status: "saved" });

    queue.edit("C");
    expect(snapshots.at(-1)).toEqual({ draft: "C", status: "idle" });
  });

  it("adopts a reloaded note only when nothing is pending", async () => {
    const { queue, answer } = setup("A");
    queue.edit("B");
    expect(queue.isSettled()).toBe(false);
    queue.flush();
    expect(queue.isSettled()).toBe(false);
    await answer(0, true);
    expect(queue.isSettled()).toBe(true);
    queue.reset("Z");
    expect(queue.snapshot()).toEqual({ draft: "Z", status: "idle" });
  });
});
