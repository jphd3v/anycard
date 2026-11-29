import type { PresenterClock } from "../frontend/src/presenter/ports.js";

export const flushMicrotasks = () =>
  new Promise<void>((resolve) => setImmediate(resolve));

/** A presenter clock the test advances by hand; due timers run in order. */
export class FakeClock implements PresenterClock {
  private time = 0;
  private nextHandle = 1;
  private timers = new Map<number, { at: number; callback: () => void }>();

  now() {
    return this.time;
  }

  setTimeout(callback: () => void, ms: number) {
    const handle = this.nextHandle++;
    this.timers.set(handle, { at: this.time + ms, callback });
    return handle;
  }

  clearTimeout(handle: number) {
    this.timers.delete(handle);
  }

  requestFrame(callback: () => void) {
    this.setTimeout(callback, 16);
  }

  async advance(ms: number) {
    const end = this.time + ms;
    for (;;) {
      await flushMicrotasks();
      const due = [...this.timers.entries()]
        .filter(([, timer]) => timer.at <= end)
        .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!due) break;
      this.timers.delete(due[0]);
      this.time = due[1].at;
      due[1].callback();
    }
    this.time = end;
    await flushMicrotasks();
  }
}
