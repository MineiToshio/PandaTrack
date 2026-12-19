/** Same cadence as the canonical `PrivateNoteCard`: save 800ms after the last keystroke. */
export const NOTE_AUTOSAVE_DEBOUNCE_MS = 800;

export type ProductNoteStatus = "idle" | "saving" | "saved";

export type ProductNoteSnapshot = {
  /** What the field shows: the optimistic state. */
  draft: string;
  status: ProductNoteStatus;
};

type ProductNoteSaveQueueOptions = {
  /** The note as stored when the queue starts. */
  initial: string | null;
  /** Writes one note (`null` clears it). Resolves `true` once stored; `false` or a throw is a refusal. */
  save: (note: string | null) => Promise<boolean>;
  onChange: (snapshot: ProductNoteSnapshot) => void;
  onFailure: () => void;
  debounceMs?: number;
};

function normalize(value: string | null) {
  return (value ?? "").trim();
}

/**
 * Serializes the saves of one product's private note so that, however fast the collector types,
 * blurs or closes, the newest text is the one that ends up stored.
 *
 * - One request in flight at a time. A save asked for meanwhile waits, and when the request
 *   settles the queue compares the current draft with the last confirmed value and sends the draft
 *   if they still differ. A blur during an autosave is therefore not a second write, and a value
 *   typed back to what is stored is still sent if an older different value is in flight.
 * - `confirmed` is the last value the server accepted, never the value the field opened with: a
 *   refusal reverts to it, and only when the refused value is still the current draft (text typed
 *   since is newer, so it is sent instead).
 * - "saved" is shown only while the draft equals the confirmed value.
 *
 * It lives outside React so it outlasts the field: the modal can switch to a confirmation, close,
 * or reopen while a request is still in flight, and the field remounts from {@link snapshot}.
 */
export class ProductNoteSaveQueue {
  private draft: string;
  private confirmed: string;
  private inFlight: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastSaveOk = false;
  private readonly options: ProductNoteSaveQueueOptions;

  constructor(options: ProductNoteSaveQueueOptions) {
    this.options = options;
    this.draft = options.initial ?? "";
    this.confirmed = normalize(options.initial);
  }

  snapshot(): ProductNoteSnapshot {
    const status: ProductNoteStatus =
      this.inFlight !== null
        ? "saving"
        : this.lastSaveOk && normalize(this.draft) === this.confirmed
          ? "saved"
          : "idle";
    return { draft: this.draft, status };
  }

  /** Nothing typed is waiting to be stored, and nothing is on its way. */
  isSettled(): boolean {
    return this.inFlight === null && this.timer === null && normalize(this.draft) === this.confirmed;
  }

  /** Adopts a freshly loaded note. Only call it while {@link isSettled}. */
  reset(note: string | null) {
    this.draft = note ?? "";
    this.confirmed = normalize(note);
    this.lastSaveOk = false;
  }

  /** A keystroke: show it at once, and save once the typing pauses. */
  edit(value: string) {
    this.draft = value;
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      this.pump();
    }, this.options.debounceMs ?? NOTE_AUTOSAVE_DEBOUNCE_MS);
    this.emit();
  }

  /** Blur or close: save now instead of waiting for the pause. */
  flush() {
    this.clearTimer();
    this.pump();
  }

  private clearTimer() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private emit() {
    this.options.onChange(this.snapshot());
  }

  private pump() {
    if (this.inFlight !== null) return;
    const target = normalize(this.draft);
    if (target === this.confirmed) {
      this.emit();
      return;
    }
    this.inFlight = target;
    this.emit();
    this.options
      .save(target.length > 0 ? target : null)
      .catch(() => false)
      .then((ok) => this.settle(target, ok));
  }

  private settle(sent: string, ok: boolean) {
    this.inFlight = null;
    this.lastSaveOk = ok;
    if (ok) {
      this.confirmed = sent;
    } else {
      if (normalize(this.draft) === sent) this.draft = this.confirmed;
      this.options.onFailure();
    }
    // A newer draft typed meanwhile, with no pause pending to send it, goes out now.
    if (this.timer === null) this.pump();
    else this.emit();
  }
}
