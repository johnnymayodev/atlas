import { describe, expect, test } from "bun:test";
import { createViewStore } from "./view";

function fakeStorage(saved?: string) {
  const data = new Map(saved === undefined ? [] : [["atlas-view", saved]]);
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe("view preference", () => {
  test.each([
    [undefined, "console"],
    ["console", "console"],
    ["map", "map"],
    ["list", "console"],
    ["", "console"],
  ] as const)("saved %p shows the %s", (saved, view) => {
    expect(createViewStore(() => fakeStorage(saved)).get()).toBe(view);
  });

  test("a switch is remembered and tells the page once", () => {
    const storage = fakeStorage();
    const store = createViewStore(() => storage);
    let calls = 0;
    const stop = store.subscribe(() => calls++);
    store.set("map");
    store.set("map");
    expect(calls).toBe(1);
    expect(createViewStore(() => storage).get()).toBe("map");
    stop();
    store.set("console");
    expect(calls).toBe(1);
  });

  test("still switches when the browser blocks storage", () => {
    const store = createViewStore(() => {
      throw new Error("SecurityError");
    });
    expect(store.get()).toBe("console");
    store.set("map");
    expect(store.get()).toBe("map");
  });
});
