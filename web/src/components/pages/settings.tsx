import { CircleCheck, CircleDashed, type LucideIcon, TriangleAlert } from "lucide-react";
import { CopyBlock } from "@/components/copy-block";
import type { PageProps } from "@/components/page";
import { Box, PageHeader } from "@/components/parts";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { SetupItem } from "@/lib/api";
import { PAGE_TITLE } from "@/lib/route";
import { needsSetup, textParts } from "@/lib/setup";
import { cn } from "@/lib/utils";

/** Everything outside Atlas that it depends on: what doesn't work, how to fix it, and what's fine. */
export function SettingsPage({ overview, atlas, onEnableUpdates, onUpdateCtl }: PageProps) {
  const { setup } = overview;
  const needed = needsSetup(setup);
  const of = (state: SetupItem["state"]) => setup.filter((i) => i.state === state);
  const run = (action: NonNullable<SetupItem["action"]>) => (action.dialog === "ctl" ? onUpdateCtl() : onEnableUpdates());
  return (
    <>
      <PageHeader
        title={PAGE_TITLE.settings}
        action={
          <Button variant={needed.length ? "default" : "secondary"} disabled={atlas.checkingSetup} focusableWhenDisabled onClick={atlas.checkSetup}>
            {atlas.checkingSetup ? "Checking…" : "Check again"}
          </Button>
        }
      />
      <div className="flex max-w-3xl flex-col gap-3">
        {atlas.setupError && (
          <Notice tone="bad" role="alert">
            {atlas.setupError}
          </Notice>
        )}
        <Notice tone={needed.length ? "warn" : "ok"} role="status">
          <p className="font-semibold">
            {needed.length === 0 ? "Nothing needs fixing outside Atlas." : needed.length === 1 ? "1 thing needs fixing outside Atlas." : `${needed.length} things need fixing outside Atlas.`}
          </p>
          <p className="text-muted-foreground">
            Atlas can't change your Proxmox host or its own compose file. This page shows what it needs there and how to do it. Atlas keeps looking and tells you when that changes.
          </p>
        </Notice>
        {needed.map((item) => (
          <Box key={item.id} title={item.title} icon={<StateIcon state={item.state} />}>
            <p className="wrap-anywhere">{item.detail}</p>
            <Steps item={item} onAction={run} />
          </Box>
        ))}
        {of("optional").length > 0 && (
          <Box title="Optional" aside="Atlas works without these">
            <ul className="divide-y">
              {of("optional").map((item) => (
                <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                  <h3 className="font-semibold">{item.title}</h3>
                  <p className="text-muted-foreground wrap-anywhere">{item.detail}</p>
                  <details className="mt-1">
                    <summary className="w-fit cursor-pointer rounded-sm py-1 max-split:py-3">
                      How to set it up<span className="sr-only">: {item.title}</span>
                    </summary>
                    <div className="mt-2">
                      <Steps item={item} onAction={run} />
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          </Box>
        )}
        <Short title="Can't tell yet" items={of("unknown")} />
        <Short title="Working" items={of("ok")} />
      </div>
    </>
  );
}

const ICON: Record<SetupItem["state"], [LucideIcon, string]> = {
  ok: [CircleCheck, "text-success"],
  attention: [TriangleAlert, "text-warning"],
  optional: [CircleDashed, "text-muted-foreground"],
  unknown: [CircleDashed, "text-muted-foreground"],
};

function StateIcon({ state }: { state: SetupItem["state"] }) {
  const [Icon, color] = ICON[state];
  return <Icon aria-hidden className={cn("size-4 shrink-0", color)} />;
}

/** Checks without anything to do, a line each. */
function Short({ title, items }: { title: string; items: SetupItem[] }) {
  if (!items.length) return null;
  return (
    <Box title={title}>
      <ul className="divide-y">
        {items.map((item) => (
          <li key={item.id} className="flex gap-2.5 py-2 first:pt-0 last:pb-0">
            <span className="mt-0.5">
              <StateIcon state={item.state} />
            </span>
            <div className="min-w-0 wrap-anywhere">
              <p className="font-medium">{item.title}</p>
              <p className="text-muted-foreground">{item.detail}</p>
            </div>
          </li>
        ))}
      </ul>
    </Box>
  );
}

/** What to do, in order. The button of the setup dialog is in the step that names it. */
function Steps({ item, onAction }: { item: SetupItem; onAction: (action: NonNullable<SetupItem["action"]>) => void }) {
  const { steps, action } = item;
  return (
    <ol className={cn("flex flex-col gap-4", steps.length > 1 && "list-decimal pl-5 marker:text-muted-foreground")}>
      {steps.map((step, i) => (
        <li key={step.text} className={cn(steps.length === 1 && "list-none")}>
          <p className="wrap-anywhere">
            {textParts(step.text).map((part, n) =>
              part.kind === "code" ? (
                <code key={n} className="font-mono text-[0.92em]">
                  {part.text}
                </code>
              ) : part.kind === "bold" ? (
                <strong key={n} className="font-semibold">
                  {part.text}
                </strong>
              ) : (
                part.text
              ),
            )}
          </p>
          {step.code && <CopyBlock label={`${item.title}, step ${i + 1}`} text={step.code} />}
          {action && step.text.includes(`**${action.label}**`) && (
            <Button className="mt-2" onClick={() => onAction(action)}>
              {action.label}
            </Button>
          )}
        </li>
      ))}
    </ol>
  );
}
