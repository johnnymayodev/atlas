import { DiskNotices } from "@/components/disk-notices";
import { JobNotices } from "@/components/job-notices";
import { CtLink } from "@/components/route-link";
import { SelfNotices } from "@/components/self-notices";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { Atlas } from "@/hooks/use-atlas";
import { NOT_ANSWERING, type Overview, type PowerAction } from "@/lib/api";
import { ctName, ctStatus, isBroken, selfJob } from "@/lib/status";
import { cn } from "@/lib/utils";

const POWER: Record<PowerAction, string> = { start: "Start", shutdown: "Shutdown", stop: "Force stop", reboot: "Reboot" };

/**
 * What went wrong and which disks are getting full, above every page. A power task can fail after its page was
 * left, so those are here too.
 */
export function AppNotices({ overview, atlas, selfOpen, now, openId, onUpdateCtl, className }: {
  overview: Overview;
  atlas: Atlas;
  /** The panel of Atlas's own CT is open. It covers these notices, so it shows the ones about Atlas itself. */
  selfOpen: boolean;
  now: number;
  /** The CT whose panel is open. Its failed power action shows there. */
  openId?: number;
  onUpdateCtl: () => void;
  className?: string;
}) {
  const failed = Object.entries(atlas.power).filter(([id, p]) => p.error && Number(id) !== openId);
  const dismiss = (onClick: () => void) => (
    <Button variant="secondary" onClick={onClick}>
      Dismiss
    </Button>
  );
  return (
    <div className={cn("flex flex-col gap-3 empty:hidden", className)}>
      {!selfOpen && <SelfNotices overview={overview} atlas={atlas} />}
      {atlas.loadError && !(atlas.loadError === NOT_ANSWERING && selfJob(overview.cts)) && (
        <Notice tone="bad" role="alert">
          {atlas.loadError} The page shows the last data it got.
        </Notice>
      )}
      {overview.proxmoxError &&
        (overview.proxmoxSetUp ? (
          <Notice tone="warn">
            <p>Can't read live status from Proxmox: {overview.proxmoxError}</p>
            <ProxmoxFix error={overview.proxmoxError} />
          </Notice>
        ) : (
          <Notice tone="warn">
            <p className="font-semibold">Atlas isn't connected to Proxmox yet.</p>
            <p>
              {sentenceAfterColon(overview.proxmoxError)} Set <Code>ATLAS_PVE_URL</Code> and <Code>ATLAS_PVE_TOKEN_SECRET</Code> under{" "}
              <Code>environment</Code> in Atlas's <Code>docker-compose.yml</Code>, then run <Code>docker compose up -d</Code>.
            </p>
          </Notice>
        ))}
      <BrokenNotice overview={overview} openId={openId} />
      <DiskNotices overview={overview} />
      {overview.atlasCtl.state === "outdated" && (
        <Notice tone="warn" role="status" actions={<Button onClick={onUpdateCtl}>Show the command</Button>}>
          The atlas-ctl on your Proxmox host doesn't match this version of Atlas. Some features may not work until you update it there.
        </Notice>
      )}
      <JobNotices cts={overview.cts} openId={openId} now={now} />
      {atlas.checkError && (
        <Notice tone="bad" role="alert" actions={dismiss(atlas.dismissCheckError)}>
          The check for updates failed: {atlas.checkError}
        </Notice>
      )}
      {failed.map(([key, p]) => {
        const id = Number(key);
        return (
          <Notice key={id} tone="bad" role="alert" actions={dismiss(() => atlas.dismissPowerError(id))}>
            {POWER[p.action]} of {ctName(overview.cts.find((c) => c.id === id) ?? { id, name: "" })} failed: {p.error}
          </Notice>
        );
      })}
    </div>
  );
}

/** "Proxmox isn't set up: X is missing" without its start, which the line above already says. */
const sentenceAfterColon = (text: string) => {
  const at = text.indexOf(": ");
  const rest = at < 0 ? text : text.slice(at + 2);
  return `${rest[0]?.toUpperCase() ?? ""}${rest.slice(1)}.`;
};

/** What to look at for the two causes Atlas can tell apart: the address, and the token. */
function ProxmoxFix({ error }: { error: string }) {
  const compose = (
    <>
      Atlas's <Code>docker-compose.yml</Code>
    </>
  );
  if (/rejected the API token|HTTP 403/.test(error)) {
    return (
      <p>
        Check <Code>ATLAS_PVE_TOKEN_ID</Code> and <Code>ATLAS_PVE_TOKEN_SECRET</Code> in {compose}, then run <Code>docker compose up -d</Code>.
      </p>
    );
  }
  if (/cannot reach|did not answer/.test(error)) {
    return (
      <p>
        Check that Proxmox is on and that <Code>ATLAS_PVE_URL</Code> in {compose} has the right address. After a change, run{" "}
        <Code>docker compose up -d</Code>.
      </p>
    );
  }
  return null;
}

const Code = ({ children }: { children: string }) => <code className="font-mono text-[0.92em]">{children}</code>;

/**
 * The containers where something is broken, by name, above every page: a row far down a long table is easy to
 * miss. Not the one whose panel is open.
 */
function BrokenNotice({ overview, openId }: { overview: Overview; openId?: number }) {
  const broken = overview.cts.filter((c) => c.id !== openId && isBroken(c));
  if (!broken.length) return null;
  return (
    <Notice tone="bad">
      <span className="font-semibold text-destructive">Needs you now:</span>{" "}
      {broken.map((ct, i) => {
        const { text } = ctStatus(ct);
        return (
          <span key={ct.id}>
            {i > 0 && ", "}
            <CtLink ct={ct} className="underline" /> {text[0]!.toLowerCase()}
            {text.slice(1)}
          </span>
        );
      })}
    </Notice>
  );
}
