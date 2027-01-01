// What the "Shrink disk" dialog says about a size.
import type { ShrinkPlan } from "../../../server/src/api-types";

const GiB = 1024 ** 3;

/** A size atlas-ctl would take for this plan, or why it wouldn't. */
export function checkSize(text: string, plan: ShrinkPlan): { gib: number } | { problem: string } {
  const { minGib, maxGib } = plan;
  if (minGib === null || maxGib === null || minGib > maxGib) return { problem: "This disk can't get smaller." };
  if (!/^[1-9][0-9]{0,3}$/.test(text.trim())) return { problem: "Enter a whole number of GiB." };
  const gib = Number(text);
  if (gib < minGib) return { problem: `Too small. It needs at least ${minGib} GiB.` };
  if (gib > maxGib) return { problem: `Too large. It can be at most ${maxGib} GiB.` };
  return { gib };
}

/** How full the new disk would be, in percent. */
export const fullAfter = (plan: ShrinkPlan, gib: number) => (plan.used === null ? null : Math.ceil((plan.used * 100) / (gib * GiB)));
