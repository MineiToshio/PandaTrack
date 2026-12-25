import { describe, expect, it, vi } from "vitest";
import { createBalanceWrites } from "../balanceWrites";

describe("the writes still without an answer", () => {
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
