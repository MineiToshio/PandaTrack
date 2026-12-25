export type BalanceWrites = {
  /** Follows a write until the server answers, well or badly. Returns the same promise. */
  track: <Result>(write: Promise<Result>) => Promise<Result>;
  /** Some write has no answer yet, so whatever the server says now may already be old. */
  hasPending: () => boolean;
  /** Grows whenever a write starts or ends: two equal values mean nothing happened in between. */
  getVersion: () => number;
  /** Told on every start and every end. */
  subscribe: (listener: () => void) => () => void;
};

export function createBalanceWrites(): BalanceWrites {
  let pending = 0;
  let version = 0;
  const listeners = new Set<() => void>();

  function move(change: 1 | -1): void {
    pending += change;
    version += 1;
    [...listeners].forEach((listener) => listener());
  }

  return {
    track(write) {
      move(1);
      const end = () => move(-1);
      // First in line, so the write is over by the time its own caller hears the answer.
      write.then(end, end);
      return write;
    },
    hasPending: () => pending > 0,
    getVersion: () => version,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The writes of this tab. One instance, so a write outlives the screen that sent it. */
export const balanceWrites = createBalanceWrites();

/**
 * Wraps every call that can change what is left to pay. The router runs Server Actions in order, but
 * the read of what can be paid is a plain request that would overtake them and bring back a balance
 * from before the change the collector is already looking at.
 */
export const trackBalanceWrite = balanceWrites.track;
