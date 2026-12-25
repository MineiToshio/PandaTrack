import { afterEach, describe, expect, it, vi } from "vitest";
import { createBalanceWrites, WRITE_WAIT_MS } from "../balanceWrites";

describe("the writes still without an answer", () => {
  afterEach(() => vi.useRealTimers());

  it("gives up each one after its own time, and still tells if it ends later", async () => {
    vi.useFakeTimers();
    const writes = createBalanceWrites();
    let end = () => {};
    void writes.track(new Promise<void>((resolve) => (end = resolve)));
    await vi.advanceTimersByTimeAsync(WRITE_WAIT_MS - 1);
    void writes.track(new Promise(() => {}));
    const listener = vi.fn();
    writes.subscribe(listener);
    await vi.advanceTimersByTimeAsync(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(writes.hasPending()).toBe(true);
    end();
    await vi.advanceTimersByTimeAsync(0);
    expect(listener).toHaveBeenCalledTimes(2);
    // The late end takes nothing from the one still waiting.
    expect(writes.hasPending()).toBe(true);
    await vi.advanceTimersByTimeAsync(WRITE_WAIT_MS);
    expect(writes.hasPending()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it("keeps nothing of a write once it has ended", async () => {
    vi.useFakeTimers();
    const writes = createBalanceWrites();
    await writes.track(Promise.resolve());
    expect(vi.getTimerCount()).toBe(0);
  });

  it("counts each one from the call until its answer, good or bad, and tells both", async () => {
    const writes = createBalanceWrites();
    const listener = vi.fn();
    const stop = writes.subscribe(listener);
    const saved = writes.track(Promise.resolve("saved"));
    const refused = writes.track(Promise.reject(new Error("refused")));
    expect(writes.hasPending()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
    await expect(saved).resolves.toBe("saved");
    await expect(refused).rejects.toThrow("refused");
    expect(writes.hasPending()).toBe(false);
    expect(writes.getVersion()).toBe(4);
    expect(listener).toHaveBeenCalledTimes(4);
    stop();
    await writes.track(Promise.resolve());
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it("is over by the time whoever wrote hears the answer", async () => {
    const writes = createBalanceWrites();
    const seen = await writes.track(Promise.resolve()).then(() => writes.hasPending());
    expect(seen).toBe(false);
  });
});
