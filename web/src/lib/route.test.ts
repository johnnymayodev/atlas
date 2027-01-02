import { describe, expect, test } from "bun:test";
import { ctPath, pageOf, PAGES, pagePath, parseRoute, vmPath } from "./route";

describe("routes", () => {
  test("every page, container and VM survives a round trip", () => {
    for (const page of PAGES) expect(parseRoute(pagePath(page))).toEqual({ page });
    expect(ctPath(207)).toBe("/ct/207");
    expect(parseRoute(ctPath(207))).toEqual({ page: "ct", id: 207 });
    expect(vmPath(303)).toBe("/vm/303");
    expect(parseRoute(vmPath(303))).toEqual({ page: "vm", id: 303 });
    expect(parseRoute("/vm/303/")).toEqual({ page: "vm", id: 303 });
  });

  test.each(["/ct/207/", "/ct/207/images", "/ct/207/power/", "/ct/207/nope"])("the old link %p still opens the container", (path) => {
    expect(parseRoute(path)).toEqual({ page: "ct", id: 207 });
  });

  test.each(["/nope", "/ct", "/ct/abc", "/ct/-1", "/ct/2.5", "/ct/207/images/more", "/vm", "/vm/abc", "/vm/303/images", "/updates/x", "/constructor", ""])(
    "%p opens the list of guests",
    (path) => {
      expect(parseRoute(path)).toEqual({ page: "guests" });
    },
  );

  test("a container or a VM shows over the page it was opened from", () => {
    expect(pageOf("/ct/207", "updates")).toBe("updates");
    expect(pageOf("/vm/303", "host")).toBe("host");
    expect(pageOf("/vm/303", "vm")).toBe("guests");
    // A pasted link, or a history entry from something else.
    for (const under of [undefined, null, "ct", "nope", 3]) expect(pageOf("/ct/207", under)).toBe("guests");
    expect(pageOf("/host", "updates")).toBe("host");
  });
});
