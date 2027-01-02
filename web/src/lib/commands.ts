// What quick search finds. No DOM here, so it can be tested.
import type { CtView, PowerAction, VmView } from "../../../server/src/api-types";
import { shortImage } from "./format";
import { ctPath, PAGE_TITLE, PAGES, type Page, pagePath, vmPath } from "./route";
import { type ConfirmRequest, blockedReason, canOfferUpdate, ctName, decision, isActive, POWER_LABEL, powerActions, vmName } from "./status";

export type Command = { id: string; label: string } & (
  | { type: "ct"; ct: CtView; path: string; detail: string }
  | { type: "vm"; path: string; detail: string }
  | { type: "page"; page: Page; path: string }
  | { type: "action"; action: ConfirmRequest }
);

export type CommandGroup = { label: string; items: Command[] };

/** Other words people type for a power action. */
const ALSO: Record<PowerAction, string> = { start: "boot turn on", reboot: "restart", shutdown: "shutdown stop turn off", stop: "kill" };

/** Other words people type for a page. */
const PAGE_ALSO: Partial<Record<Page, string>> = { guests: "containers cts vms virtual machines", settings: "setup problems fix help health permissions" };

/**
 * Containers by name, ID, address or image, VMs by name or ID, then pages, then actions. Every word
 * has to match. Without a query there are no actions, because each container has
 * a few. `powering` holds the CTs with a power task running.
 */
export function findCommands(cts: CtView[], vms: VmView[], powering: ReadonlySet<number>, query: string): CommandGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const typed = words.join(" ");
  const matches = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const rank = (label: string) => (label.toLowerCase() === typed ? 0 : label.toLowerCase().startsWith(typed) ? 1 : 2);
  /** Best match first. The rest keeps its order. */
  const sorted = <T extends Command>(list: T[]) => list.sort((a, b) => rank(a.label) - rank(b.label));

  const containers = cts.flatMap((ct): Command[] => {
    const about = `${ctName(ct)} CT ${ct.id} ${ct.ip ?? ""}`;
    const images = (ct.managed?.images ?? []).map((i) => `${i.container} ${shortImage(i.image)}`);
    if (!matches([about, ...images].join(" "))) return [];
    // Say which image it was, when that's why the CT is here.
    const image = matches(about) ? -1 : images.findIndex((i) => words.some((w) => !about.toLowerCase().includes(w) && i.toLowerCase().includes(w)));
    const detail = image >= 0 ? shortImage(ct.managed!.images[image]!.image) : `CT ${ct.id}${ct.ip ? `, ${ct.ip}` : ""}${ct.status === "stopped" ? ", stopped" : ""}`;
    return [{ type: "ct", id: `ct-${ct.id}`, label: ctName(ct), ct, path: ctPath(ct.id), detail }];
  });
  const machines = vms
    .filter((vm) => matches(`${vmName(vm)} VM ${vm.id}`))
    .map((vm): Command => ({ type: "vm", id: `vm-${vm.id}`, label: vmName(vm), path: vmPath(vm.id), detail: `VM ${vm.id}${vm.status === "stopped" ? ", stopped" : ""}` }));
  const pages: Command[] = PAGES.filter((p) => matches(`${PAGE_TITLE[p]} ${PAGE_ALSO[p] ?? ""}`)).map(
    (page): Command => ({ type: "page", id: page, label: PAGE_TITLE[page], page, path: pagePath(page) }),
  );
  const actions = !words.length
    ? []
    : cts.flatMap((ct) =>
        actionsOf(ct, powering.has(ct.id))
          .filter(({ label, also }) => matches(`${label} CT ${ct.id} ${also ?? ""}`))
          .map(({ label, action }): Command => {
            const what = action.kind === "power" ? action.action : action.kind;
            return { type: "action", id: `${what}-${ct.id}`, label, action };
          }),
      );

  return [
    { label: "Containers", items: sorted(containers) },
    { label: "Virtual machines", items: sorted(machines) },
    { label: "Pages", items: sorted(pages) },
    { label: "Actions", items: sorted(actions) },
  ].filter((g) => g.items.length > 0);
}

/** Only what the CT's own panel would let you press right now. */
function actionsOf(ct: CtView, powering: boolean): { label: string; also?: string; action: ConfirmRequest }[] {
  // A reboot or shutdown under way would pull the container from under an update.
  if (isActive(ct.job) || powering) return [];
  const { id } = ct;
  const name = ctName(ct);
  const d = decision(ct);
  return [
    ...(canOfferUpdate(ct) && !blockedReason(ct) ? [{ label: `Update ${name}`, action: { kind: "update", id } as const }] : []),
    ...(d?.rollback ? [{ label: `Roll back ${name}`, also: "rollback", action: { kind: "rollback", id } as const }] : []),
    ...(d ? [{ label: d.keepLabel === "Keep as it is" ? `Keep ${name} as it is` : `${d.keepLabel} of ${name}`, action: { kind: "keep", id } as const }] : []),
    ...powerActions(ct).map((action) => ({ label: `${POWER_LABEL[action]} ${name}`, also: ALSO[action], action: { kind: "power", id, action } as const })),
  ];
}
