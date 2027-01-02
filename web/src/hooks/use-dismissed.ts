import { useCallback, useState } from "react";

const read = (key: string): string[] => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "[]") as string[];
  } catch {
    return [];
  }
};

/** What was dismissed, kept in this browser under `key`. */
export function useDismissed(key: string): [dismissed: string[], setDismissed: (next: string[]) => void] {
  const [dismissed, setState] = useState(() => read(key));
  const setDismissed = useCallback(
    (next: string[]) => {
      setState(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Private windows may refuse. It stays dismissed until the page is loaded again.
      }
    },
    [key],
  );
  return [dismissed, setDismissed];
}
