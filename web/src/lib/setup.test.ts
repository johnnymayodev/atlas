import { describe, expect, test } from "bun:test";
import type { SetupItem } from "../../../server/src/api-types";
import { needsSetup, newOptional, textParts } from "./setup";

const item = (id: string, state: SetupItem["state"]): SetupItem => ({ id, title: id, state, detail: "", steps: [], action: null });

describe("setup checks", () => {
  const setup = [item("proxmox", "ok"), item("storage", "attention"), item("atlas-ctl", "optional"), item("vm-disks", "optional"), item("https", "unknown")];

  test("only what needs someone is counted", () => {
    expect(needsSetup(setup).map((i) => i.id)).toEqual(["storage"]);
  });

  test("something optional is announced until it was seen, but not the helper", () => {
    expect(newOptional(setup, []).map((i) => i.id)).toEqual(["vm-disks"]);
    expect(newOptional(setup, ["vm-disks"])).toEqual([]);
  });

  test("code and bold in a step", () => {
    expect(textParts("Press **Check again**, or run `a b`.")).toEqual([
      { kind: "text", text: "Press " },
      { kind: "bold", text: "Check again" },
      { kind: "text", text: ", or run " },
      { kind: "code", text: "a b" },
      { kind: "text", text: "." },
    ]);
    expect(textParts("plain")).toEqual([{ kind: "text", text: "plain" }]);
  });
});
