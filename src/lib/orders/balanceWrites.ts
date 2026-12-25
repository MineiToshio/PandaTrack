/**
 * How long a write may hold a read back, counted from its own start. The router can drop a Server
 * Action when a navigation crosses it, and that one never answers: without a limit, nothing could be
 * read again in this tab.
 */
export const WRITE_WAIT_MS = 10_000;

export type BalanceWrites = {
  /** Follows a write until the server answers, well or badly. Returns the same promise. */
  track: <Result>(write: Promise<Result>) => Promise<Result>;
  /** Some recent write has no answer yet, so whatever the server says now may already be old. */
  hasPending: () => boolean;
  /** Grows with every change `subscribe` tells: two equal values mean nothing happened in between. */
  getVersion: () => number;
  /** Told when a write starts, when it is given up and when it ends, even after being given up. */
  subscribe: (listener: () => void) => () => void;
};

export function createBalanceWrites(): BalanceWrites {
  let pending = 0;
  let version = 0;
  const listeners = new Set<() => void>();

  function announce(): void {
    version += 1;
    [...listeners].forEach((listener) => listener());
  }

  return {
    track(write) {
      let isBlocking = true;
      const release = () => {
        if (isBlocking) pending -= 1;
        isBlocking = false;
        clearTimeout(timer);
        announce();
      };
      const timer = setTimeout(release, WRITE_WAIT_MS);
      pending += 1;
      announce();
      // First in line, so the write is over by the time its own caller hears the answer.
      write.then(release, release);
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
