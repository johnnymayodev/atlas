// Which setup checks show where. The server decides what's wrong and how to fix it (server/src/setup.ts).
import type { SetupItem } from "../../../server/src/api-types";

/** Broken, or has to be done: in the menu and above every page until it's fixed. */
export const needsSetup = (setup: SetupItem[]) => setup.filter((i) => i.state === "attention");

/**
 * What else could be set up, until someone has seen it. So a new version of Atlas that can do more with a
 * change on the host says so once. Not the helper: the pages that need it have their own Enable updates.
 */
export const newOptional = (setup: SetupItem[], seen: readonly string[]) =>
  setup.filter((i) => i.state === "optional" && i.id !== "atlas-ctl" && !seen.includes(i.id));

export type TextPart = { kind: "text" | "code" | "bold"; text: string };

/** `code` and **bold** in a step's text. */
export function textParts(text: string): TextPart[] {
  return text
    .split(/(`[^`]+`|\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((part): TextPart => {
      if (part.startsWith("`") && part.length > 2) return { kind: "code", text: part.slice(1, -1) };
      if (part.startsWith("**") && part.length > 4) return { kind: "bold", text: part.slice(2, -2) };
      return { kind: "text", text: part };
    });
}
