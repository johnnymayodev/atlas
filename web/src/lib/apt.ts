// The words for an apt job, and the choices for several at once. The host runs them: see job_apt in host/atlas-ctl.
import type { AptChoice, AptMode, AptPlan } from "../../../server/src/api-types";

export const APT_CONFIRM: Record<AptMode, string> = { full: "Update and upgrade", update: "Update lists", upgrade: "Upgrade" };

/** The command someone would type for the same result. Atlas never sends it: only the mode, and whether to use sudo. */
export function aptCommand(mode: AptMode, sudo: boolean): string {
  const apt = sudo ? "sudo apt" : "apt";
  return [...(mode === "upgrade" ? [] : [`${apt} update`]), ...(mode === "update" ? [] : [`${apt} upgrade -y`])].join(" && ");
}

/** VMs are often set up around sudo, containers around root. */
export const sudoByDefault = (isVm: boolean, plan: AptPlan) => isVm && plan.sudo;

/** What someone set for one of several guests. What's left out follows the default. */
export type AptSetting = { picked?: boolean; mode?: AptMode; sudo?: boolean };

/** What to run in one guest. `all` is the mode for those without one of their own. sudo is only asked for where it works. */
export function aptChoice(guest: { id: number; isVm: boolean }, plan: AptPlan, set: AptSetting, all: AptMode): AptChoice {
  return { id: guest.id, mode: set.mode ?? all, sudo: plan.sudo && (set.sudo ?? sudoByDefault(guest.isVm, plan)) };
}

/** The mode that all of them have, or null when they differ. */
export function commonMode(modes: AptMode[], all: AptMode): AptMode | null {
  const first = modes[0] ?? all;
  return modes.every((m) => m === first) ? first : null;
}
