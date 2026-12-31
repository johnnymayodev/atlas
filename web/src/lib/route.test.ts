import { describe, expect, test } from "bun:test";
import { ctPath, pageOf, PAGES, pagePath, parseRoute } from "./route";

describe("routes", () => {
  test("every page and container survives a round trip", () => {
    for (const page of PAGES) expect(parseRoute(pagePath(page))).toEqual({ page });
    expect(ctPath(207)).toBe("/ct/207");
    expect(parseRoute(ctPath(207))).toEqual({ page: "ct", id: 207 });
  });

  test.each(["/ct/207/", "/ct/207/images", "/ct/207/power/", "/ct/207/nope"])("the old link %p still opens the container", (path) => {
    expect(parseRoute(path)).toEqual({ page: "ct", id: 207 });
  });

  test.each(["/nope", "/ct", "/ct/abc", "/ct/-1", "/ct/2.5", "/ct/207/images/more", "/updates/x", "/constructor", ""])(
    "%p opens the container list",
    (path) => {
      expect(parseRoute(path)).toEqual({ page: "containers" });
    },
  );

  test("a container shows over the page it was opened from", () => {
    expect(pageOf("/ct/207", "updates")).toBe("updates");
    // A pasted link, or a history entry from something else.
    for (const under of [undefined, null, "ct", "nope", 3]) expect(pageOf("/ct/207", under)).toBe("containers");
    expect(pageOf("/host", "updates")).toBe("host");
  });
});
