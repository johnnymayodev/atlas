# Web UI

React app in `web/src/`. It only shows what `/api` says (`api.md`) and starts
the actions listed there.

## Layout

A menu on the left and one page at a time on the right. A container opens in a
panel over the page it was opened from.

| URL | Page |
|---|---|
| `/` | Guests: the host's usage, and a table of all containers and VMs |
| `/updates` | Containers with something to do, and those that couldn't be checked |
| `/activity` | The latest events |
| `/host` | CPU and memory over time, the containers that use the most, details, `atlas-ctl`, and the disks of all VMs |
| `/settings` | What Atlas needs outside itself: what has to be fixed and how, what's optional, and what works |
| `/ct/:id` | One container, in the panel. The page behind it is Guests when the link is opened directly |
| `/vm/:id` | One VM, in the same panel |

Links from older versions with `/images`, `/updates` or `/power` after the ID
still open the container.

Below 51.25rem (820px, the `split` breakpoint in `index.css`) the menu is a bar at
the top, the panel covers the page, and the table keeps the name, the state and
the actions. Nothing scrolls sideways except long log lines inside the log box.

`App.tsx` loads the data and owns the dialogs. Every page and the panel get both
as `PageProps` (`components/page.ts`) and only show them.

| Path | What |
|---|---|
| `App.tsx` | Session, sign-in, data and dialogs |
| `components/nav.tsx` | The menu |
| `components/pages/` | One file per page |
| `components/guest-table.tsx`, `lib/guest-list.ts` | The table, and its filters, search and order |
| `components/panel.tsx` | The panel itself: title, Close, Escape, and where the keyboard goes |
| `components/ct-panel.tsx`, `components/ct/` | What's in it for a container: callout, job, power, usage, images, facts, history. A VM's panel uses the job, charts and history too |
| `components/vm-panel.tsx`, `components/vm/` | What's in it for a VM. The Host page shows the disks part too |
| `components/usage-chart.tsx`, `lib/chart.ts` | Charts, and the numbers behind them |
| `components/quick-search.tsx`, `lib/commands.ts` | Quick search, and what it finds |
| `components/app-notices.tsx` | What went wrong, above every page: no connection, a failed check or power action, and the notices below |
| `components/setup-notices.tsx`, `lib/setup.ts` | What has to be fixed outside Atlas, as part of those notices, and which checks show where |
| `components/job-notices.tsx` | An update, shrink or package update that failed and left no restore point, as part of those notices. Also for VMs |
| `components/disk-notices.tsx`, `lib/disk.ts` | Which disks are getting full, as part of those notices, and the words for it |
| `components/self-notices.tsx` | Atlas is restarting, or was updated. Above every page, or in the panel of Atlas's own CT |
| `components/action-dialog.tsx` | The confirm dialog of every action but shrinking and updating packages. Updating or rolling back a critical CT asks for the same tick as rebooting it; only the power actions are also checked by the server |
| `components/shrink-dialog.tsx`, `lib/shrink.ts` | The dialog that asks for a new disk size, and the check of that number |
| `components/apt-dialog.tsx`, `lib/apt.ts` | The dialog that asks which apt commands to run, and the words for them |
| `components/apt-many-dialog.tsx` | The same for several containers and VMs at once, from the Guests page |
| `components/docker-updates-dialog.tsx` | One-command Proxmox host pairing dialog for enabling Docker updates, or for updating `atlas-ctl` |
| `components/login.tsx` | Sign-in form, and first-run admin password creation when no password is set |
| `components/start-screen.tsx` | The card of sign-in and of errors without a page, and the loading text |
| `components/check-updates.tsx` | Check now, or a notice with Enable updates while the host isn't paired |
| `components/parts.tsx`, `components/ui/` | Shared parts, and shadcn-style parts on Base UI |
| `hooks/use-atlas.ts`, `hooks/use-history.ts` | All server state and actions, and the history of one chart |
| `hooks/use-poll.ts`, `use-route.ts`, `use-now.ts`, `use-dismissed.ts` | Polling, URL paths, a ticking clock, which notices were dismissed in this browser |
| `lib/route.ts`, `components/route-link.tsx` | What each URL path means, and links to them |
| `lib/status.ts` | What each CT's pill and callout say, and which actions are offered |
| `lib/ct-icon.ts` | Matches an icon to a CT by its images, then its name |
| `lib/steps.ts` | Turns the job log into steps |

## The table

Rows are in ID order, so nothing moves when a state changes. A click on a column
sorts by it, a second click turns the order around, and a third goes back to ID
order. Usage starts with the highest. Rows without a value go last.

VMs are in the same table, with a screen icon and "VM" before their ID. They have no
apps, image updates or power actions here. While a package update runs, the row says so.
How system packages are updated is [below](#updating-system-packages). Their disk is the fullest
filesystem their guest agent reports, or a dash without one. Pointing at it shows the
path, or why there's nothing. Their memory is never marked as too high, because it
counts the guest's own file cache. A click on a VM opens [its panel](#a-vms-panel). When
only the VMs can't be read, a line above the table says why they're missing.

Search looks at the name, ID, address and images. Every word has to match.
"Needs attention" shows the containers with an update or a decision, an app that's
unhealthy or not running, a critical container that's off, or a disk that's almost
full, also one of a VM. A job that only runs isn't one of them. With that filter on, the rows are in
order of how soon they need someone, until a column is picked: what's broken, then an
almost full disk, then a decision, then an update. The number in the menu is another count: what the
Updates page lists.

The last cell of the strip above the table is the verdict. It keeps problems apart
from what only waits for a review: "2 problems, 6 more to review", "No problems, 8 to
review" or "Nothing needs attention". A problem is something broken or a disk that's
almost full; a review is an update or a decision. Pressing it turns the filter on. It
only says there are no problems after a check from the last 25 hours (a day, and
an hour for the daily check to come round), with Proxmox readable. When that check
is more than an hour old, the green line says its age ("as of 14 hours ago"). The counts are only about containers.
An almost full VM disk or storage isn't in them and gets its own red line
below, with its name as a link to the VM's panel or the Host page ("Also almost full: nas
/srv"). An image that couldn't
be checked or an app that exited keeps the line from going green ("No problems, 1 not
fully checked"). So do apps Atlas is still looking at or that are still starting
("No problems so far, still checking 2"; next to problems it reads "1 problem, 2 more to review, still checking 1"). Under a green line, a grey one says how many running containers aren't managed, because their apps aren't checked. Under a "No problems" line too. Before the first check, a red line ends with "apps not checked", or "checking apps…" while that check runs. On a desktop at least 1280 px wide, the page makes room for an open panel, so the line, Check now and the row buttons stay in view. The page lays itself out by the room it has, not by the window: next to the panel the host cells go two by two, and the table keeps its header, status and apps columns when it has 672 px of room, which is from a 1376 px window. With less it lists the containers with their state under the name. Narrower windows keep the panel on top of the page. On a phone this cell comes first. Containers where something
is broken are also named in a red line above every page ("Needs you now").

Once the host is paired, Atlas checks by itself every `ATLAS_CHECK_HOURS` (24 by
default, 0 for never). It does what Check now does, and only reads. Every 15 minutes
it looks whether a check is due, so a failed one is tried again then. When the last
check is still more than 25 hours old, the page header says so in amber, because app
health and updates may have changed since.

A click anywhere on a row opens the panel. Its button is Update, Review when
the panel has a choice to make, or See why when the update is blocked, an app is
broken or the disk is almost full. Only Start on a critical container that's off is
a filled button there: the rest are quiet, so that row stands out. Check now is
filled only while there's no check from the last 25 hours. The menu next to it has the power actions. Usage
bars turn amber from 80% and red from 90%. For disks, those limits are
`ATLAS_DISK_WARN_PERCENT` and `ATLAS_DISK_CRITICAL_PERCENT`, and such a row also
has a colored edge. A row where something is broken has a red edge too. Where the table is too narrow for the disk column, the percent
is below the name.

## Disk warnings

Above every page there is one box with a line for disks that are almost full and a
line for those getting full. Each names the containers, VM filesystems and storage
with their percent. A container or a VM opens its panel, the storage leads to the Host
page, and pointing at one shows its used and total size. The box can't be dismissed:
it goes when there is space again. `api.md` says what counts. On the Guests page
the box only names VM disks that are getting full: the rows, the Storage cell and the
line on all containers already show the rest there.

The storage bar on the Guests page also says when the guests are allotted more
than the storage holds. The Virtual machines box on the Host page has every filesystem
of each VM when its guest agent says so, otherwise its allocated size and why there's
no usage. A VM's name there opens its panel.

## Charts

The host and each container have CPU and memory for the last hour, day or week.
The range applies to all charts. Atlas stores none of this: Proxmox keeps it, and
`api.md` says how it's read.

The last point is the live value shown next to the chart. When Proxmox has no
value, for example while a container was off, the line has a gap. The axis ends at
the first round number above the peak, so a quiet container still shows a shape.
Pointing at a chart shows the value and time there. Under a week's chart the labels
are days, without the time. Screen readers get the current
and highest value.

## Status pills

| Pill | When |
|---|---|
| This app | The CT in `ATLAS_SELF_CT`, when it isn't in `cts.conf`. Otherwise it gets the pills below. It never has power buttons |
| Updates not set up / Not checked yet | The host isn't paired, or there was no check yet, so nobody knows which CTs are in `cts.conf` |
| Not managed | Not in `/etc/atlas/cts.conf`. Power still works |
| Updating / Shrinking disk / Updating packages / Rolling back | A job runs. Power buttons are off |
| Checking the app… | A job just ended, or the CT booted (also when it was restarted in Proxmox), and Atlas hasn't looked at the Docker containers since. What the check before saw isn't shown as the state now. Atlas looks again by itself, and Update isn't offered until it has. An update that was found before stays on the Updates page without its button. With a restore point open, Keep and Roll back are both quiet buttons until Atlas has seen the app again, and the Keep dialog says the app's state isn't known. The same goes while its health check is still starting, and when the last check found no Docker containers in it ("No containers seen"). Keep is also a quiet button while the container is off. After Keep, a green line says that the restore point was deleted, because on the Updates page the row goes away with it. With the container's panel open, the line is in the panel. It goes away on another page, when the panel closes and in another container's panel |
| App starting | A Docker container's health check hadn't answered yet at the last check. Blue, not green: it may still fail. Update is a quiet button then, and its dialog warns that the restore point may contain a broken app |
| Keep or roll back | The update is healthy, or the disk is smaller, and the restore point is still on disk. If the app was unhealthy or not running at a later check, the pill is that instead, and Roll back is the main button. Whenever something went wrong, Roll back comes first |
| Update failed / Shrink failed / Rollback failed | The job failed or was interrupted, restore point still on disk. After a failed rollback the second button reads Delete restore point, not Keep as it is, and the text says the restore point may be the only copy. That button is red |
| Critical and off | A CT in `ATLAS_CRITICAL_CTS` is stopped. Red, with a Start button in the row and the panel. It wins over "Keep or roll back": Start is the main button until it runs |
| App is off | A managed CT that's stopped and has no update. Grey, and not counted as needing attention. The verdict mentions it ("No problems, 1 managed container off") |
| No containers seen | A managed CT runs, but the last check found no Docker container in it: Docker may be down, or the app was taken down. Amber, with a `pct exec … docker ps -a` command to copy. It counts under Needs attention, has a See why button in its row, and the line above the table doesn't say "No problems" while there is one |
| App unhealthy | One of its running Docker containers said it was unhealthy at the last check. Also shown while Proxmox can't be read: what the last check saw still counts |
| App not running | Docker keeps restarting one of its containers, or gave up on it (`restarting`, `dead`), or none of its Docker containers ran at the last check. The panel shows a `pct exec … docker logs` command to copy. Atlas never runs it |
| Update available / N updates | New images, with an Update button |
| Update blocked | New images, but the CT is stopped or low on disk. It has its own icon and no Update button. The panel and the Updates page say why |
| Couldn't check | A registry didn't answer for at least one image. Amber, with its own icon |
| App stopped | Nothing else to say, but one of its Docker containers had exited while others ran. Amber and not counted as needing attention: one-time setup containers do that |
| Up to date | None of the above |

"Update blocked" is only a hint from the last check. atlas-ctl's preflight
decides, and the dialog shows its reason if it refuses.

## A container's panel

It starts with a callout. That says what state the CT is in and why, and has the
buttons for it: Update, Roll back or Keep. While the host isn't paired, the button
is Enable updates. When the text says to press Check now, that button is there too,
and a container that isn't managed shows the lines to add to `cts.conf`. A disk that's
getting full gets a line that says what to do, and no Shrink disk button. When it's
almost full and nothing is broken, that line comes first, under "Disk almost full".
After a rollback, Update is a quiet button, and its dialog warns that the same update
may fail again. After a start, a reboot or a rollback, Atlas checks the container's apps again by
itself about half a minute later, and again after 90 seconds and 3 minutes, then
for about half an hour, while an app is still starting or not running. The server follows the power task itself, so
this doesn't need the page to stay open. The panel's activity lists only what happened to
this container, not the checks of the whole host. Commands to
run elsewhere have a Copy button; Atlas never runs them. Update, Keep
and Roll back are off while a power action runs. For a managed container, Images come
before the usage charts. The log stays open after a job that failed. The words come from `ctSummary` in
`lib/status.ts`. The steps of the running or last job come next. When a job
starts, the panel scrolls up to them.

While a power action runs, the top of the panel says so ("Starting…") in place of the state from before, without its buttons, and a container that's being started or rebooted isn't named in "Needs you now". After a power action went through, the panel says so. When Proxmox is set up but can't be read, the notice
above the page names what to check: the address, or the API token.

Values Atlas can't read show as "–". A failed power action shows next to the power
buttons and above every page until it's dismissed, because it can fail after you
closed the panel.

An update or shrink that stopped before any change, or failed and was rolled back,
and a package update that failed, leaves no restore point, and the row looks as it did before. So a notice above
every page says so for a day, with Review and Dismiss. What was dismissed is kept
in the browser.

Escape closes the panel, and the keyboard goes back to where it was.

Each part in `components/ct/` takes the CT, the state from `use-atlas.ts` and
`onAction`, which opens the confirm dialog. A part never calls the API to change
something itself, so every screen that uses it asks first.

## A VM's panel

The same panel, with what Atlas knows about a VM. When a filesystem is getting full, it
starts with a line that says how much is left and what to do. The steps of the
running or last package update come next, then System packages, the usage with the
CPU and memory charts and every filesystem, details, and the VM's activity. Without a
guest agent it says why there's no disk usage, and links to Settings when that can be
set up. Atlas doesn't check a VM's apps and doesn't turn VMs on or off, so there are no
images and no power buttons. A note under the charts says that the memory can include
the VM's own file cache.

## Actions

Update, Keep, Roll back and all power actions ask first. The dialog names the
images, the restore point type and the downtime, and stays open as it was, with
the server's message, if the action is refused. Reboot, shutdown and force stop of a CT in
`ATLAS_CRITICAL_CTS` need a ticked box. Focus starts on that box, otherwise on
Cancel. Once an update or rollback has started, the container's panel opens with
its steps, and the keyboard goes to its title. Screen readers hear each step and
the result.

## Shrinking a disk

"Shrink disk" is below the root disk in the panel's usage. It isn't there for
Atlas's own CT, while a job or power action runs, while there's an open restore
point, or while the host isn't paired. Quick search doesn't offer it.

The dialog first asks the host what's possible, which takes a few seconds. Then it
shows the smallest and largest size, how full the new disk would be, how much
space the backup needs, the downtime, and which host folders are mounted. It
starts with a size that leaves the new disk about 60% full, inside that range, and
marks the fullness when Atlas would warn about such a disk. If the host can't be
asked, the dialog has Try again. A size outside the range can't be sent. If the CT
can't be shrunk, the dialog only says why. A CT in `ATLAS_CRITICAL_CTS` needs a
ticked box here too.

The job, its log and Keep or Roll back work as for an update, also for a CT that
isn't in `cts.conf`.

An update of Atlas doesn't update `atlas-ctl`. If that's too old to shrink disks,
the dialog says so and has a button that shows the setup command, which installs
the one that belongs to this version.

## Updating system packages

"Update packages" runs apt in a container or a VM. It's in the panel of both, under
System packages. It works for every container and VM that runs,
also for those that aren't in `cts.conf`, and not while a job runs, while there's an
open restore point, or while the host isn't paired. Quick search and the row menu
don't offer it. Atlas can't know beforehand whether a guest has apt and sudo. The
host checks that when the dialog opens, which takes a few seconds, and the dialog
shows the reason when apt can't run there.

The dialog has three choices: both, only update the package lists, or only upgrade the
packages. Under it is the command that amounts to. A box for sudo is only there when
sudo is installed in the guest and doesn't ask for a password. It starts ticked for a
VM and unticked for a container. The dialog also says
that there's no restore point, that services may restart, and that changed
configuration files stay as they are. For a container in `ATLAS_CRITICAL_CTS`, an
upgrade needs a ticked box; only getting the package lists doesn't. The server
doesn't check that box.

### In several at once

"Update packages" at the top of the Guests page lists every container and VM where a
single one could be updated, and says how many it leaves out. Nothing is picked at
first. Each row has its own choice of both, only update or only upgrade, and its own
sudo box under the same rules as above. The choice at the top sets all rows, and a row
can still be changed after that. Atlas doesn't remember the choices.

The host looks into 4 guests at a time when the dialog opens. A row can already be
picked meanwhile, and one where apt can't run says why and can't be picked. The
button works once everything picked was looked into. When an upgrade is picked for a
container in `ATLAS_CRITICAL_CTS`, a box has to be ticked, which names the containers. Picking
another critical one asks for a new tick.

The jobs run at the same time, with Atlas's own container last. When all of them
started, the dialog closes and the table shows where apt runs. When some didn't, it
stays open: those rows say why and stay picked, so they can be tried again.
Results come as Activity entries and, for a failed one, as a notice.

### While it runs, and after

The steps, log and result are shown like those of an update, without Keep or Roll
back. When the packages ask for a reboot, the result says so, and Atlas leaves that
to you. That goes away once the guest was rebooted, which for a VM has to be done from
Proxmox (see `update-flow.md`). If `atlas-ctl` is too old for this, the dialog has the same button as for
shrinking.

## Settings

Shows the setup checks of the API (see "Setup checks" in `api.md`): everything
outside Atlas that it depends on. People shouldn't have to read release notes to
find out that they have to change something on the host or in their compose file.

- **What needs fixing** comes first, each with what's wrong and numbered steps with
  commands to copy. The menu shows how many there are, and a notice above every
  other page names them until they're fixed. It can't be dismissed.
- **Optional** is what Atlas works without. When nothing needs fixing, a notice
  names what's new there. It goes away for good in that browser with Dismiss or
  after a visit to Settings. It doesn't name `atlas-ctl`, because the pages that
  need it already have Enable updates.
- **Can't tell yet** and **Working** are a line each.

Check again makes Atlas look at everything right now. Without it, it finds out by
itself after a while.

On phones Settings is an icon next to Search, because the bar has no room for a
fifth page.

## atlas-ctl

When the host's `atlas-ctl` isn't the one that belongs to this version of Atlas,
that's one of the [setup checks](#settings). Its button on the Settings page shows
the setup command. The dialog waits for the command to report back and then says it's done.
The command works for 15 minutes. After that the dialog says it has expired and
offers a new one.

The Host page has a box for it: its status, when it was last asked, how many
containers it can update, the command, and Check again for when it was replaced in
another way. Atlas can't replace it or edit `cts.conf` itself (see `security.md`).

## When Atlas updates itself

The API is gone while Atlas restarts. As long as the last known job of Atlas's
own CT was running, the page says that it's restarting instead of showing an
error, and keeps polling. A 502, 503 or 504 without Atlas's own error in it
counts as gone too: that's a reverse proxy answering in its place.

The page itself is still the old one after that. When `version` in the overview
differs from the first one the page saw, a notice offers to reload it.

Atlas's own CT has a "Set up Atlas updates" button while it isn't in `cts.conf`.
It opens the pairing dialog to run the setup command again.

## Quick search

Opens from the menu, and with Ctrl K or Cmd K. The shortcut
does nothing while another dialog is open.

It finds containers by name, ID, address or image, VMs by name or ID, and pages by
name. Guests is also found as containers or VMs. A VM has no actions here. Every word
has to match. Actions only show once something is typed, and only those the
container allows right now: none for a busy one, no power for Atlas's own CT, and
no Update when it's blocked. Picking an action opens the confirm dialog. Once it's confirmed,
the container's panel opens, also for a power action, because the container may be
nowhere on the page. A stopped container or VM says so next to its ID.

`findCommands` in `lib/commands.ts` builds the list. The rules for power actions
are in `powerActions` in `lib/status.ts`, which the panel and the table use too.

## Polling

| What | Every |
|---|---|
| Overview | 10 s |
| Running jobs and the open log | 2.5 s |
| Power tasks | 1.5 s |
| Charts of the last hour | 60 s |
| Charts of the last day or week | 5 min |

A poll waits for the last answer first, and stops while the tab is hidden.
The overview loads again when a job ends and 5 s later, after the server's own
re-check. Polling counts as activity, so the 12 h session doesn't end while a
tab stays visible.

## Job steps

The steps come from atlas-ctl's own `[YYYY-mm-dd HH:MM:SS] …` log lines, never
from docker's output. If you change those lines in `host/atlas-ctl`, update
`lib/steps.ts`; `lib/web.test.ts` fails when they no longer match. An update or
shrink that rolled itself back gets "Roll back" as an extra step. A shrink leaves
out some steps for a CT that was off or isn't in `cts.conf`; they show as skipped.
A package update only lists the steps that were asked for.

## Look

Follows the system color scheme. Dark is true black with white text. No
looping animations: a running job shows a static marker and the elapsed time.

Blue is for the main button, links and chart lines. Green, amber and red are only
for state, always with the state in words. The font is Instrument Sans, built into
the web assets, so the page loads nothing from outside.

The colors are tokens in `index.css`. `lib/contrast.test.ts` reads them and
fails when text on any surface drops below 4.5:1.

## Working on it without the server

`bun run dev:stub` runs the real API with a made-up server in memory
(`scripts/dev-stub.ts`). Password: `atlas-dev-stub`.

- CT 210's update fails its health check, CT 204, CT 206, VM 303 and
  the storage are low on disk, VM 302 has no guest agent, CT 205 is
  stopped, CT 209 has an open restore point, force stop fails on CT 204, and
  CT 201 is marked as critical.
- CT 202 has a bind mount, CT 205 isn't in `cts.conf` and is stopped, and CT 208
  doesn't start after a shrink. All three have room to shrink.
- Packages can be updated in everything that runs. The upgrade fails in CT 204, CT
  208 can't download all its package lists, VM 303 needs a reboot afterwards, and
  VM 302 is refused. Only CT 203 and VM 301 have sudo.
- `ATLAS_STUB=old-ctl` has an `atlas-ctl` that's too old to shrink disks or update
  packages.
- CT 211 is Atlas. Its update stops the stub server for a few seconds and starts
  it as a newer version. `ATLAS_STUB=bad-release` makes that update fail and roll
  back.
- `ATLAS_STUB=setup` has things to fix outside Atlas: a token without
  `VM.PowerMgmt`, a storage that doesn't exist, an outdated `atlas-ctl`, and a
  mistake in `cts.conf` that shows once the setup command has run.
- `ATLAS_STUB=pve-down` makes Proxmox unreachable.
- `ATLAS_STUB=new` starts before the password is set and the host is paired. To
  finish pairing, paste any `SHA256:` fingerprint of 43 characters.
- `ATLAS_STUB_CTS=40` makes a large host, and `0` an empty one.
- `ATLAS_STUB_STEP_MS=500` makes jobs run faster.

To see the production build with the same data, run `bun run build` and then
`NODE_ENV=production bun scripts/dev-stub.ts`. It serves both on port 8080.

Vite's `/api` proxy keeps the browser's `Host` header (`changeOrigin: false`).
Without that the same-origin check refuses every POST in development.
