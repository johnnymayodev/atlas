// The words for an apt job. The host runs it: see job_apt in host/atlas-ctl.
import type { AptMode } from "../../../server/src/api-types";

export const APT_CONFIRM: Record<AptMode, string> = { full: "Update and upgrade", update: "Update lists", upgrade: "Upgrade" };

/** The command someone would type for the same result. Atlas never sends it: only the mode, and whether to use sudo. */
export function aptCommand(mode: AptMode, sudo: boolean): string {
  const apt = sudo ? "sudo apt" : "apt";
  return [...(mode === "upgrade" ? [] : [`${apt} update`]), ...(mode === "update" ? [] : [`${apt} upgrade -y`])].join(" && ");
}
