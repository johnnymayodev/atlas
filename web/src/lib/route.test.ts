import { describe, expect, test } from "bun:test";
import { CT_TABS, ctPath, mapPanel, PAGES, pagePath, parseRoute } from "./route";

describe("routes", () => {
  test("every page and tab survives a round trip", () => {
    for (const page of PAGES) expect(parseRoute(pagePath(page))).toEqual({ page });
    for (const tab of CT_TABS) expect(parseRoute(ctPath(207, tab))).toEqual({ page: "ct", id: 207, tab });
  });

  test("container links keep their old form", () => {
    expect(ctPath(207)).toBe("/ct/207");
    expect(parseRoute("/ct/207/")).toEqual({ page: "ct", id: 207, tab: "overview" });
  });

  test.each(["/nope", "/ct", "/ct/abc", "/ct/-1", "/ct/2.5", "/ct/207/images/more", "/updates/x", "/constructor", ""])(
    "%p opens the container list",
    (path) => {
      expect(parseRoute(path)).toEqual({ page: "containers" });
    },
  );

  test("an unknown tab opens the overview tab", () => {
    expect(parseRoute("/ct/207/nope")).toEqual({ page: "ct", id: 207, tab: "overview" });
  });

  test("the map opens a panel for a container or the host", () => {
    expect(["/", "/updates", "/activity", "/host", "/ct/207", "/ct/207/power"].map((p) => mapPanel(parseRoute(p)))).toEqual([
      null,
      null,
      "host",
      "host",
      207,
      207,
    ]);
  });
});
