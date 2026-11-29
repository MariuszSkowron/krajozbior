import { useSyncExternalStore } from "react";

// Mała flaga w pamięci strony, którą ustawia komponent kliencki jednej części strony, a czyta
// inny (np. menu w układzie, które nie jest potomkiem strony). Na serwerze i w pierwszym
// renderze w przeglądarce (hydracja) flaga jest wyłączona, więc HTML się zgadza.
export type PageFlag = Readonly<{
  set: (value: boolean) => void;
  use: () => boolean;
}>;

export function createPageFlag(): PageFlag {
  let value = false;
  const listeners = new Set<() => void>();

  const subscribe = (listener: () => void) => {
    listeners.add(listener);

    return () => {
      listeners.delete(listener);
    };
  };

  return {
    set(next) {
      if (next !== value) {
        value = next;
        listeners.forEach((listener) => listener());
      }
    },
    use: () =>
      useSyncExternalStore(
        subscribe,
        () => value,
        () => false,
      ),
  };
}
