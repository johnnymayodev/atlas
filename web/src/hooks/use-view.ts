import { useSyncExternalStore } from "react";
import { createViewStore } from "@/lib/view";

const store = createViewStore(() => localStorage);

export const setView = store.set;

/** The view this browser shows: the console or the map. */
export const useView = () => useSyncExternalStore(store.subscribe, store.get);
