/**
 * Whether the online sign-in has settled: signed in, or known to stay signed
 * out. Until then the backend sees the app as nobody, so the connection
 * holds back its answers and commands.
 */
let settled = false;
const listeners = new Set<() => void>();

export const onlineAuth = {
  settled: (): boolean => settled,
  set(value: boolean): void {
    if (value === settled) return;
    settled = value;
    listeners.forEach((listener) => listener());
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
