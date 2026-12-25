import { useSyncExternalStore } from "react";

/** The `split` breakpoint of index.css. */
export const WIDE = "(min-width: 51.25rem)";

const query = matchMedia(WIDE);

/** Whether there's room for more than one column. Prefer the `split:` classes. */
export const useWide = () =>
  useSyncExternalStore(
    (fn) => {
      query.addEventListener("change", fn);
      return () => query.removeEventListener("change", fn);
    },
    () => query.matches,
  );
