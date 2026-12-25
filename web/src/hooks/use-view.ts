import { useSyncExternalStore } from "react";
import { createViewStore, type View } from "@/lib/view";

const store = createViewStore(() => localStorage);

let switched = false;

export function setView(view: View) {
  switched = true;
  store.set(view);
}

/** Whether someone picked a view since the page loaded. */
export const viewSwitched = () => switched;

/** The view this browser shows: the console or the map. */
export const useView = () => useSyncExternalStore(store.subscribe, store.get);
