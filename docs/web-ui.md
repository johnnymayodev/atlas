# Web UI

React app in `web/src/`. It only shows what `/api` says (`api.md`) and starts
the actions listed there.

## Layout

A split view. The container list is always on the left. The right pane shows
the host overview at `/`, or one container at `/ct/:id`.

Below 54rem (the `split` breakpoint in `index.css`, 864px) it is one column:
the overview with the 5 latest events, then the list. A container's page
replaces both and has a "← Containers" link. Nothing scrolls sideways except
long log lines inside the log box.

| Path | What |
|---|---|
| `App.tsx` | Session, sign-in, the split view |
| `hooks/use-atlas.ts` | All server state and actions |
| `hooks/use-poll.ts`, `use-route.ts`, `use-now.ts` | Polling, URL paths, a ticking clock |
| `lib/route.ts` | What each URL path means |
| `lib/view.ts`, `hooks/use-view.ts` | Which view this browser shows, `console` or `map`. No screen uses it yet |
| `lib/status.ts` | What each CT's pill and callout say, which actions are offered, and which group it's in |
| `lib/ct-icon.ts` | Matches an icon to a CT by its images, then its name |
| `lib/steps.ts` | Turns the job log into steps |
| `components/ct-pane.tsx` | A container's page. Only puts the parts from `components/ct/` in order |
| `components/ct/` | The parts of a container's page: callout, power, usage, images, job, history, facts |
| `components/usage-bars.tsx` | Usage bars with the percentage and amount |
| `components/action-dialog.tsx` | The confirm dialog of every action |
| `components/docker-updates-dialog.tsx` | One-command Proxmox host pairing dialog for enabling Docker updates |
| `components/login.tsx` | Sign-in form, and first-run admin password creation when no password is set |
| `components/ui/` | shadcn-style parts on Base UI, and the glass surface |
| `lib/lens.ts`, `lib/lens-map.ts` | The bent rim of the glass |

## Status pills

| Pill | When |
|---|---|
| This app | The CT in `ATLAS_SELF_CT`. No power or update buttons |
| Not managed | Not in `/etc/atlas/cts.conf`, or not checked yet. Power still works |
| Updating / Rolling back | A job runs. Power buttons are off |
| Keep or roll back | The update is healthy and its restore point is still on disk |
| Update failed / Rollback failed | The job failed or was interrupted, restore point still on disk |
| Update available / N updates | New images, with an Update button |
| Update blocked | New images, but the CT is stopped or low on disk. The page says why |
| Couldn't check | A registry didn't answer for at least one image |
| Up to date | None of the above |

"Update blocked" is only a hint from the last check. atlas-ctl's preflight
decides, and the dialog shows its reason if it refuses.

## A container's page

The callout at the top says what state the CT is in and why, and has the buttons
for it: Update, Roll back or Keep. The words come from `ctSummary` in
`lib/status.ts`. A failed power action shows above it until it's dismissed. The
overview uses the same callout for every open restore point.

A running job shows right under the callout. A finished one moves below the
images. Values Atlas can't read show as "–".

Each part in `components/ct/` takes the CT, the state from `use-atlas.ts` and
`onAction`, which opens the confirm dialog. A part never calls the API to change
something itself, so every screen that uses it asks first.

## Actions

Update, Keep, Roll back and all power actions ask first. The dialog names the
restore point type and the downtime, and stays open with the server's message
if the action is refused. Focus starts on Cancel. Reboot, shutdown and force
stop of a CT in `ATLAS_CRITICAL_CTS` need a ticked box.

## Polling

| What | Every |
|---|---|
| Overview | 10 s |
| Running jobs and the open log | 2.5 s |
| Power tasks | 1.5 s |

A poll waits for the last answer first, and stops while the tab is hidden.
The overview loads again when a job ends and 5 s later, after the server's own
re-check. Polling counts as activity, so the 12 h session doesn't end while a
tab stays visible.

## Job steps

The steps come from atlas-ctl's own `[YYYY-mm-dd HH:MM:SS] …` log lines, never
from docker's output. If you change those lines in `host/atlas-ctl`, update
`lib/steps.ts`; `lib/web.test.ts` fails when they no longer match.

## Look

Follows the system color scheme. Dark is true black with white text. No
looping animations: a running job shows a static marker and the elapsed time.

Buttons are black or white. Color is only for state: a dot with the state in
words, or the tint of a notice. The font is Instrument Sans, built into the web
assets, so the page loads nothing from outside.

Glass is only for things that float over the page, such as dialogs. Lists and
page content stay flat. `components/ui/glass.tsx` has three kinds:

| Kind | Use |
|---|---|
| `clear` | Over a backdrop the app draws itself, never over scrolling content |
| `regular` | Bars the page scrolls under |
| `thick` | Panels and dialogs with a lot to read |

`lens` also bends the backdrop at the rim (`lib/lens.ts`). That works in
Chromium only. Other browsers show a plain blur, and people who ask their system
for less transparency get a solid surface.

The colors are tokens in `index.css`. `lib/contrast.test.ts` reads them and
fails when text on the page or on any glass drops below 4.5:1, even without blur.

## Working on it without the server

`bun run dev:stub` runs the real API with a made-up server in memory
(`scripts/dev-stub.ts`). Password: `atlas-dev-stub`.

- CT 210's update fails its health check, CT 206 is low on disk, CT 205 is
  stopped, CT 209 has an open restore point, force stop fails on CT 204, and
  CT 201 is marked as critical.
- `ATLAS_STUB=pve-down` makes Proxmox unreachable.
- `ATLAS_STUB_STEP_MS=500` makes jobs run faster.

Vite's `/api` proxy keeps the browser's `Host` header (`changeOrigin: false`).
Without that the same-origin check refuses every POST in development.
