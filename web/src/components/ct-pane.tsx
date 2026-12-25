import { useEffect, useState } from "react";
import { StatusPill } from "@/components/status-pill";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { Atlas } from "@/hooks/use-atlas";
import { api, type CtView, type EventView, type PowerAction } from "@/lib/api";
import { bytes, duration, percent, shortDigest, shortImage } from "@/lib/format";
import { blockedReason, canOfferUpdate, ctName, ctStatus, isActive, type Status } from "@/lib/status";
import type { ActionRequest } from "./action-dialog";
import { JobPanel } from "./job-panel";
import { History, RestoreNotice, Section, Stat, StatGrid } from "./parts";

const POWER_DOING: Record<PowerAction, string> = {
  start: "Starting…",
  shutdown: "Shutting down…",
  stop: "Stopping…",
  reboot: "Rebooting…",
};

const POWER_FAILED: Record<PowerAction, string> = {
  start: "Start",
  shutdown: "Shutdown",
  stop: "Force stop",
  reboot: "Reboot",
};

export function CtPane({ ct, atlas, now, onAction }: {
  ct: CtView;
  atlas: Atlas;
  now: number;
  onAction: (a: ActionRequest) => void;
}) {
  const m = ct.managed;
  const events = useEvents(ct, atlas.power[ct.id] !== undefined);
  const memPct = percent(ct.mem, ct.maxmem);
  const diskPct = percent(ct.disk, ct.maxdisk);
  const up = ct.status === "running";
  const blocked = blockedReason(ct);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-xl font-semibold wrap-anywhere">{ctName(ct)}</h1>
            <StatusPill status={ctStatus(ct)} />
          </div>
          <p className="text-sm text-muted-foreground">
            CT {ct.id}
            {ct.ip && ` · ${ct.ip}`}
            {ct.status && ` · ${ct.status}`}
            {up && ct.uptime !== null && ` for ${duration(ct.uptime)}`}
          </p>
        </div>
        <PowerButtons ct={ct} atlas={atlas} onAction={onAction} />
      </header>

      {atlas.power[ct.id]?.error && (
        <Notice
          tone="bad"
          role="alert"
          actions={
            <Button size="sm" variant="secondary" onClick={() => atlas.dismissPowerError(ct.id)}>
              Dismiss
            </Button>
          }
        >
          {POWER_FAILED[atlas.power[ct.id]!.action]} failed: {atlas.power[ct.id]?.error}
        </Notice>
      )}
      <RestoreNotice ct={ct} now={now} onAction={onAction} />

      <StatGrid>
        <Stat
          label="CPU"
          value={up && ct.cpu !== null ? `${Math.round(ct.cpu * 100)}%` : "–"}
          sub={ct.cpus ? `of ${ct.cpus} core${ct.cpus === 1 ? "" : "s"}` : undefined}
          pct={up && ct.cpu !== null ? Math.min(100, Math.round(ct.cpu * 100)) : null}
        />
        <Stat
          label="Memory"
          value={up && memPct !== null ? `${memPct}%` : "–"}
          sub={up && ct.mem !== null && ct.maxmem ? `${bytes(ct.mem)} of ${bytes(ct.maxmem)}` : undefined}
          pct={up ? memPct : null}
        />
        <Stat
          label="Root disk"
          value={up && diskPct !== null ? `${diskPct}%` : "–"}
          sub={up && ct.disk !== null && ct.maxdisk ? `${bytes(ct.disk)} of ${bytes(ct.maxdisk)}` : undefined}
          pct={up ? diskPct : null}
        />
        <Stat
          label="Updates"
          value={!m ? "–" : m.updates === 0 ? "None" : `${m.updates} image${m.updates === 1 ? "" : "s"}`}
          sub={m && atlas.overview?.lastCheck == null ? "Not checked" : undefined}
        />
      </StatGrid>

      {m?.job && isActive(m.job) && <JobPanel id={ct.id} job={m.job} error={atlas.jobErrors[ct.id]} />}

      {m ? (
        <Section title="Docker containers">
          {m.images.length ? (
            <ImageRows ct={ct} />
          ) : (
            <p className="text-sm text-muted-foreground">None seen at the last check{up ? "" : ", because this container isn't running"}.</p>
          )}
          {canOfferUpdate(ct) && (
            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={blocked !== null} onClick={() => onAction({ kind: "update", id: ct.id })}>
                Update {m.updates} image{m.updates === 1 ? "" : "s"}
              </Button>
              {blocked && <p className="min-w-0 flex-1 basis-60 text-sm text-warning">{blocked}</p>}
            </div>
          )}
        </Section>
      ) : (
        <Notice tone="idle">
          {ct.self
            ? "Atlas runs here, so it can't power off or update this container itself. Use the Proxmox UI."
            : atlas.overview?.lastCheck == null
              ? "Atlas hasn't checked for updates yet. Press Check now to see which containers it manages."
              : "Atlas doesn't update this container, because it isn't in /etc/atlas/cts.conf. Status and power still work."}
        </Notice>
      )}

      {m?.job && !isActive(m.job) && <JobPanel id={ct.id} job={m.job} />}

      <Section title="History">
        {events.error ? <Notice tone="warn">{events.error}</Notice> : events.list && <History events={events.list} now={now} />}
      </Section>
    </div>
  );
}

function PowerButtons({ ct, atlas, onAction }: { ct: CtView; atlas: Atlas; onAction: (a: ActionRequest) => void }) {
  const power = atlas.power[ct.id];
  if (ct.self || ct.status === null) return null;
  if (power && !power.error) {
    return (
      <p role="status" className="py-1.5 text-sm text-muted-foreground">
        {POWER_DOING[power.action]}
      </p>
    );
  }
  const busy = isActive(ct.managed?.job);
  const button = (action: PowerAction, label: string, variant: "secondary" | "destructive" | "default" = "secondary") => (
    <Button size="sm" variant={variant} disabled={busy} onClick={() => onAction({ kind: "power", id: ct.id, action })}>
      {label}
    </Button>
  );
  return (
    <div className="flex flex-wrap gap-2">
      {ct.status === "running" ? (
        <>
          {button("reboot", "Reboot")}
          {button("shutdown", "Shut down")}
          {button("stop", "Force stop", "destructive")}
        </>
      ) : (
        button("start", "Start", "default")
      )}
    </div>
  );
}

const IMAGE_STATUS: Record<string, Status> = {
  update: { tone: "warn", text: "Update" },
  "up-to-date": { tone: "ok", text: "Up to date" },
  pinned: { tone: "idle", text: "Pinned" },
  unknown: { tone: "idle", text: "Couldn't check" },
};

function ImageRows({ ct }: { ct: CtView }) {
  return (
    <ul className="divide-y rounded-lg border bg-card text-sm">
      {ct.managed?.images.map((i) => (
        <li key={i.container} className="flex items-start gap-4 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="font-medium wrap-anywhere">
              {i.container}
              {(i.state !== "running" || (i.health && i.health !== "healthy")) && (
                <span className="font-normal text-destructive"> {i.state !== "running" ? i.state : i.health}</span>
              )}
            </p>
            <p className="font-mono text-xs/5 wrap-anywhere text-muted-foreground">{shortImage(i.image)}</p>
            {i.status === "update" && i.remoteDigest && (
              <p className="font-mono text-xs/5 text-muted-foreground">
                {shortDigest(i.imageId)} → <span className="text-warning">{shortDigest(i.remoteDigest)}</span>
              </p>
            )}
            {i.reason && <p className="text-xs/5 text-muted-foreground">{i.reason}</p>}
          </div>
          {IMAGE_STATUS[i.status] && <StatusPill status={IMAGE_STATUS[i.status]!} />}
        </li>
      ))}
    </ul>
  );
}

/** The CT's events, reloaded when something happened to it. */
function useEvents(ct: CtView, powering: boolean) {
  const [state, setState] = useState<{ id: number; list: EventView[] | null; error: string | null }>({
    id: ct.id,
    list: null,
    error: null,
  });
  const job = ct.managed?.job;
  const changed = [job?.kind, job?.started, job?.status, job?.resolution, ct.managed?.restore?.name, powering].join();
  useEffect(() => {
    let stale = false;
    api.ct(ct.id).then(
      (d) => !stale && setState({ id: ct.id, list: d.events, error: null }),
      (err: Error) => !stale && setState({ id: ct.id, list: null, error: err.message }),
    );
    return () => {
      stale = true;
    };
  }, [ct.id, changed]);
  return state.id === ct.id ? state : { list: null, error: null };
}
