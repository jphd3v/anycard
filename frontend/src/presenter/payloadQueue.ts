/**
 * The order in which the presenter shows the server's states: one at a time,
 * oldest first, each shown to its end before the next starts. A reset starts
 * a new generation, so a state still being shown can tell it is no longer
 * wanted. What showing a state means is the presenter's own; this module only
 * sequences it.
 */
export type PayloadQueueHooks<T> = {
  /** The next payload, just before it is shown; may hand back another. */
  take(payload: T): T;
  /** Shows one payload to its end; `remaining` payloads wait behind it. */
  show(
    payload: T,
    run: { generation: number; remaining: number }
  ): Promise<void>;
  /** After each payload has been shown. */
  shown(): void;
  /** When showing stops, however it stops (also when `show` throws). */
  stopped(): void;
  /** When the queue has run dry. Not called when showing threw. */
  drained(): void;
};

export function createPayloadQueue<T>(hooks: PayloadQueueHooks<T>) {
  let queue: T[] = [];
  let processing = false;
  let generation = 0;

  async function drain() {
    if (processing) return;
    processing = true;
    try {
      while (queue.length > 0) {
        const remaining = queue.length - 1;
        const payload = hooks.take(queue.shift()!);
        await hooks.show(payload, { generation, remaining });
        hooks.shown();
      }
    } finally {
      processing = false;
      hooks.stopped();
    }
    hooks.drained();
  }

  return {
    /**
     * Queues a payload and resolves once the queue it joined has been shown;
     * `queued` runs once it waits, before showing starts.
     */
    push(payload: T, queued: () => void): Promise<void> {
      queue.push(payload);
      queued();
      return drain();
    },
    /** Drops everything waiting except the newest payload. */
    keepNewest(): void {
      if (queue.length > 1) queue = [queue[queue.length - 1]];
    },
    /** Drops everything waiting and outdates the payload being shown. */
    reset(): void {
      generation += 1;
      queue = [];
    },
    /** Nothing is being shown and nothing waits. */
    isIdle: () => !processing && queue.length === 0,
    /** Nothing waits behind what is being shown. */
    hasNoBacklog: () => queue.length === 0,
    generation: () => generation,
  };
}

export type PayloadQueue<T> = ReturnType<typeof createPayloadQueue<T>>;
