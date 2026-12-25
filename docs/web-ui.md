# Web UI

React app in `web/src/`. It only shows what `/api` says (`api.md`) and starts
the actions listed there.

## Layout

There are two views of the same data. People switch in the sidebar, the map's
toolbar or quick search, and each browser remembers its own choice. The URL stays,
so the same container stays open.

- **Console**, the default: a glass sidebar on the left and one page at a time on
  the right. The table below is about this view.
- **Map**: the host and its containers as connected nodes. See [The map](#the-map).

| URL | Page |
|---|---|
| `/` | All containers in groups, with host usage and the 5 latest events next to them |
| `/updates` | Containers with something to do, and those that couldn't be checked |
| `/activity` | The latest events |
| `/host` | Host usage and details |
| `/ct/:id` | One container. `/images`, `/updates` and `/power` after it open that tab |

The sidebar lists every container in ID order, so nothing moves when a state
changes. A colored dot marks one with something to do or a running job.

Below 51.25rem (820px, the `split` breakpoint in `index.css`) the sidebar is a
drawer behind the menu button in the top bar. Nothing scrolls sideways except
long log lines inside the log box, and the tabs on very narrow screens.

`App.tsx` loads the data and owns the dialogs. A view gets both as `ViewProps`
(`components/view.ts`) and only shows them.

| Path | What |
|---|---|
| `App.tsx` | Session, sign-in, data and dialogs |
| `components/console/` | The console: sidebar, pages, and a container's page |
| `components/map/` | The map: canvas, nodes and wires, and the panel. Its own file in the build, so only browsers that open the map download it |
| `lib/map-layout.ts`, `lib/map-camera.ts` | Where nodes and wires go, and what part of the map is on screen |
| `components/quick-search.tsx`, `lib/commands.ts` | Quick search, and what it finds |
| `components/app-notices.tsx` | What went wrong, above every page: no connection, Proxmox, a failed check or power action |
| `hooks/use-atlas.ts` | All server state and actions |
| `hooks/use-poll.ts`, `use-route.ts`, `use-now.ts` | Polling, URL paths, a ticking clock |
| `lib/route.ts`, `components/route-link.tsx` | What each URL path means, and links to them |
| `lib/view.ts`, `hooks/use-view.ts` | Which view this browser shows, `console` or `map` |
| `lib/status.ts` | What each CT's pill and callout say, which actions are offered, and which group it's in |
| `lib/ct-icon.ts` | Matches an icon to a CT by its images, then its name |
| `lib/steps.ts` | Turns the job log into steps |
| `components/ct/` | The parts of a container's page: callout, power, usage, images, job, history, facts |
| `components/usage-bars.tsx`, `host-usage.tsx` | Usage bars with the percentage and amount, and the host's details |
| `components/action-dialog.tsx` | The confirm dialog of every action |
| `components/docker-updates-dialog.tsx` | One-command Proxmox host pairing dialog for enabling Docker updates |
| `components/start-screen.tsx` | The card of sign-in and of errors without a page, and the loading text |
| `components/view-switch.tsx`, `check-updates.tsx`, `sign-out.tsx` | Controls both views have |
| `components/view-error.tsx` | Offers the console when the map can't be shown |
| `components/login.tsx` | Sign-in form, and first-run admin password creation when no password is set |
| `components/ui/` | shadcn-style parts on Base UI, and the glass surface |
| `lib/lens.ts`, `lib/lens-map.ts` | The bent rim of the glass |

## The map

`mapLayout` places the nodes. It looks at the container IDs only, so nothing moves
when a state changes. IDs run column by column from left to right. Every other
column sits half a row lower, which leaves each wire a gap to go through, so no
wire crosses a node. `lib/map-layout.test.ts` checks that for up to 100 containers.

A wire has the color of the container's state. It's dashed to a container that is
off, and thick while a job runs. A node also shows how long its job has been
running and how full its disk is. The steps are in the panel.

- Drag or scroll to move, Ctrl + scroll or pinch to zoom, **Fit** to see it all.
  Until someone moves it, the map fits itself to the window, below any notice.
- Nodes are links. Tab goes through them in ID order and brings each into view.
- `/ct/:id`, `/host` and `/activity` open a panel over the map. Escape closes it.
  On phones the map is a list under the host, and the panel a sheet from below.
- If the map can't be downloaded, Atlas says so and offers the console.

Nodes have no blur, and the dots move in one layer with the nodes. With 40
containers either would make dragging slow.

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

The Overview and Updates tabs start with a callout. It says what state the CT is
in and why, and has the buttons for it: Update, Roll back or Keep. The words come
from `ctSummary` in `lib/status.ts`.

The steps of a running job show on both tabs, and those of the last job on the
Updates tab. Values Atlas can't read show as "–". A failed power action shows
above every page until it's dismissed, because it can fail after you left the
container's page.

Each part in `components/ct/` takes the CT, the state from `use-atlas.ts` and
`onAction`, which opens the confirm dialog. A part never calls the API to change
something itself, so every screen that uses it asks first.

## Actions

Update, Keep, Roll back and all power actions ask first. The dialog names the
restore point type and the downtime, and stays open with the server's message
if the action is refused. Reboot, shutdown and force stop of a CT in
`ATLAS_CRITICAL_CTS` need a ticked box. Focus starts on that box, otherwise on
Cancel.

## Quick search

Opens from the sidebar, the phone's top bar, and Ctrl K or Cmd K. The shortcut
does nothing while another dialog is open.

It finds containers by name, ID, address or image, pages by name, and the other
view. Every word
has to match. Actions only show once something is typed, and only those the
container allows right now: none for Atlas's own CT or a busy one, and no
Update when it's blocked. Picking an action opens the confirm dialog.

`findCommands` in `lib/commands.ts` builds the list. The rules for power actions
are in `powerActions` in `lib/status.ts`, which the Power tab uses too.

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
| `clear` | Over a backdrop the app draws itself, never over scrolling content. The sidebar and the sign-in card, each with a warm light behind it |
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
- `ATLAS_STUB=new` starts before the password is set and the host is paired. To
  finish pairing, paste any `SHA256:` fingerprint of 43 characters.
- `ATLAS_STUB_CTS=40` makes a large host, and `0` an empty one.
- `ATLAS_STUB_STEP_MS=500` makes jobs run faster.

To see the production build with the same data, run `bun run build` and then
`NODE_ENV=production bun scripts/dev-stub.ts`. It serves both on port 8080.

Vite's `/api` proxy keeps the browser's `Host` header (`changeOrigin: false`).
Without that the same-origin check refuses every POST in development.
