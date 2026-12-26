# CuberPlus

A browser-based suite for smart-cube timing, solve analysis, algorithm learning,
and printable practice worksheets. One React/Vite app serves all tools at
[cuberplus.com](https://cuberplus.com).

| Tool | Route | Purpose |
| --- | --- | --- |
| Timer | `/timer/` | Bluetooth timing, CFOP splits, replay, sessions, and records |
| Smartcube Analyzer | `/analyzer/` | Timing, efficiency, mistakes, and case-level statistics |
| Scrambler | `/scrambler/` | Optimal partial-cube practice worksheets |
| Algorithm database | `/database/` | F2L, Advanced F2L, OLL, and PLL algorithms and favorites |
| Options | `/options/` | Theme, time precision, CSV imports, and cloud backups |
| Shared solves | `/share/` | Signed-out, read-only solve and average snapshots |

## Screenshots

Timer, Scrambler, and Analyzer documentation screenshots use **Dark**, without
changing the site's default Aurora theme.

![Timer with CFOP timeline](src/Assets/Timer.png)
![Smartcube Analyzer dashboard](src/Assets/SmartcubeAnalyzer.png)
![Scrambler practice worksheet](src/Assets/Scrambler.png)
![Algorithm database](src/Assets/Database.png)

## Develop

CuberPlus is licensed under GNU GPL version 3; see `license.md`.
Third-party dependencies retain their own licenses and copyright notices.
The installed production dependencies use GPLv3-compatible licenses, including
`cubing`'s `MPL-2.0 OR GPL-3.0-or-later` option.

Use Node.js 24.11+ (24 LTS recommended) and Git. Run every command from the repository root:

```powershell
npm run check:install-scripts
npm ci
npm start
```

Development serves the site at `http://127.0.0.1:5173`. There are no separate
per-tool installations or builds. All cube solvers, chart workers, and
dependencies are bundled.

```powershell
npm test
npm run build
npm run preview
```

`npm run setup:hooks` installs the tracked pre-push hook for an existing clone;
`npm ci` also installs it automatically. Every non-deletion push requires a clean
working tree and runs `npm run check:release` and `npm run validate`: release
naming/version policy, install-script policy, the strict build (typecheck and
lint), and every Jest and tooling suite. Dependency auditing is not a local gate.
Every validation stage records its duration
and exit status in ignored `test-results/validation/latest.json` and a rolling
50-run `history.json`. A failure stops the push before upload. Check out the commit
being pushed first; commits remain quick.
Existing non-CuberPlus hooks are not replaced automatically.

The separate **Dependency audit (advisory)** GitHub check runs on PRs, main pushes,
and daily. It is not a required check and cannot block merge or deployment.
Findings at every severity and unavailable assessments generate visible warning
annotations, an Actions summary, and complete audit logs. Dependabot alerts stay
enabled under **Security > Dependabot**, independently of this workflow.
Required build/test jobs use `npm ci --no-audit` to avoid duplicate feed checks.
The explicit `npm run audit:dependencies` command still requires network access
and returns its actual failure status; a failed advisory check is never disguised
as a clean audit.
When Microsoft's package proxy is configured, the audit command uses the
Microsoft npm-public feed already referenced by the lockfile. This changes only
audit routing, not dependency installation or other registries. Native npm still
audits every dependency and reports high/critical findings as a failed advisory check; registry errors
remain failures, never clean audit reports. Transient rate limits and network
outages get at most three complete attempts, with 30/60-second minimum backoffs
and visible diagnostics. Vulnerability findings and configuration errors are not
retried. This is bounded recovery, not a fix for an unavailable upstream; it does
not add per-package multi-registry fallback. The official npm registry remains
the default outside the recognized Microsoft proxy configuration.

Changes to `main` must go through a PR with successful `build`, `test:web`,
`test:timer`, `test:tooling`, `Release policy`, and `Required owner review` checks.
Every PR must increase `APP_VERSION` above `main`, even for tooling or docs.
Full CI runs on PR source changes and pushes to `main`, not feature-branch
pushes. A separate release-policy workflow validates PR title edits without
restarting or cancelling the build and test suites.
Every Jest and native tooling test file targets below five seconds, including
import/setup time. Overruns are reported but never block validation or release.
Unit tests use small
representative CSV fixtures; the full production demo exports are unchanged.
Jest runs small files first so cold transformer startup fits the same budget.
Local validation runs all Jest projects together without filesystem transform
caches, avoiding repeated startup and cached-transform stalls on Windows.
Heap cleanup every eight files prevents old environments accumulating without
collecting after every file.
Native tooling files run serially to avoid competing cold tool startups.
Versions use `A.BB.CC` with leading zeros, for example `1.01.00`.
Use `npm run version:bump` to increment once: `1.01.99` rolls to `1.02.00`
(and `1.99.99` to `2.00.00`). Only skip versions when explicitly requested:
`npm run version:bump -- 1.02.00`. CI allows any strictly higher, correctly
formatted version, including intentional skips.
Use `release/<version>/<short-kebab-case-description>` branches and
`Release <version>: <short summary>` PR titles and commit subjects.
`npm run release:prepare -- "<short summary>"` derives these values, bumps only
when no pending higher version exists, verifies the owner login and required
production secret names, and idempotently restores the exact trusted
owner-review workflow event policy if needed. A repaired policy triggers
reevaluation on trusted `main`; required checks and review rules remain intact.
PRs authored by
`mpfeifer1` do not need an additional reviewer. Other authors must get approval
from `mpfeifer1` on the current commit; new commits or a dismissed approval require
another approval. The review-policy workflow executes only trusted default-branch
code, including when evaluating forks. GitHub protection is the authoritative
gate: local hooks alone can be bypassed or missing in another clone.

PRs use squash merging only, retaining the release title as the commit subject.
GitHub secret scanning and push protection are enabled. Production uses
GitHub Pages' Actions source: after all `Tests` jobs pass on `main`, deployment
downloads that run's exact build artifact and checks that its commit is still
current. Failed, PR, non-main and stale CI runs do not publish. Manual
`npm run deploy` is intentionally blocked; pushing `gh-pages` no longer deploys
the site.

The build typechecks and lints application code, tests, mocks, shared modules,
maintenance scripts, and Vite configuration before writing `build/`. Compiler and lint
rules reject implicit returns, unused declarations, implicit dictionary-property
access, unsafe types, and redundant assertions. Preview serves that directory at
`http://127.0.0.1:4173`. With preview running, browser checks use locally installed
Microsoft Edge:

```powershell
npm run test:site
node tests\browser\check-timer-data.mts
node tests\browser\check-solve-workflows.mts
```

Jest uses isolated CommonJS transforms without experimental VM modules. The strict
build typechecks application code and tests once; Jest transpiles individual
files without repeating whole-project TypeScript compilation for each project.
Tests include independent cube-model comparisons, parser fixtures, component
behavior, and load-time/solver performance budgets. Production declarations
must not use `any` or `unknown`. Analyzer production lines must remain flat or
shrinking; tests are exempt. See the root and Analyzer `AGENTS.md` files for
contributor instructions.
ESLint also caps classic cyclomatic complexity at 130 per function.

Maintenance scripts run with Node's TypeScript support:

```powershell
node scripts\capture-database.ts
node scripts\generate-case-images.ts
node scripts\update-alternatives.ts
```

`npm run test:tooling` checks the scripts, early theme bootstrap, and raw grid
stylesheet delivery; it also runs as part of `npm test`. The grid stylesheet is
read directly from the installed dependency and emitted without CSS minification,
which preserves its cascade layers without maintaining a duplicate copy.

Node warnings and console errors fail guarded commands, including diagnostics
logged during teardown. Dependency install scripts require exact-version
`allowScripts` approvals, checked before CI installation and by `preinstall`.
CI also runs `npm run audit:dependencies` to reject high/critical findings;
remaining moderate findings stay visible and are not ignored.

## Repository layout

All automated checks live in `tests/`: `site`, `timer`, `analyzer`, and
`scrambler` contain Jest suites; `mocks` holds shared test doubles; `browser`
contains the Playwright workflow checks.

Site pages live in `src/Pages`, alongside the existing `database`, `cloud`,
and `pwa` modules. Timer separates `Components`, `Core`, `Analysis`, `Data`,
`Bluetooth`, `Hooks`, and `CSS`. Analyzer separates `Components`, `Models`,
`Data`, `Analysis`, `Charts`, `Workers`, `Helpers`, and `CSS`. Shared cube,
statistics, worker, configuration, and UI code lives under `shared/`.

## Timer

Use Chrome or Edge on Windows over HTTPS or localhost. Connect a compatible
Bluetooth cube, or choose **Try simulated cube**. Some encrypted cubes require
a Bluetooth MAC address; the Timer links to instructions for finding it.
The Bluetooth dependency's checked-in patch is applied by `npm ci`.
Connection and GATT discovery have separate 15-second deadlines.

Follow the highlighted scramble moves. The first solve turn starts timing,
the solving turn stops it, and the next scramble prepares automatically.
Wrong turns produce shortened undo instructions. At ten correction moves,
the local solver finds a fresh path to solved, then restarts the same scramble;
incoming moves remain buffered during calculation. These recovery paths are
short and fast, not guaranteed minimum-move solutions. Only confirm calibration
when the physical cube is solved.
Calibration also requests a hardware reset on cubes advertising that capability;
other cubes retain the local solved-state confirmation.

The CFOP timeline follows the first aligned cross, four solved F2L pairs,
OLL, and PLL including final AUF. Recognition/execution splits are inferred
from move gaps, not measured thinking time. Skips consume no time.
Click the finished timeline or a history **View** action to open solve details.
Native recordings support playback, timeline seeking, individual moves,
retries, reversible +2/DNF buttons, and deletion. Case buttons open a
single-case algorithm modal instead of navigating away.
The controls below mistakes can rerun analysis or override the cross color.
Derived analysis, estimated mistake costs, and replay boundaries are cached
locally and regenerated after restoring a backup. Imported chart analysis reuses the supplied splits;
recorded replay boundaries are derived and saved when a replay is opened.
Insights show mistakes with drills as clickable chips and other mistakes as gray
ovals. Analyzer solve histograms display whole-second bins and integer counts,
independent of the site's time precision setting.

History and raw move timings are saved in this browser's IndexedDB. Interrupted
attempts remain DNFs. Current and best Single, Ao5, Ao12, Ao100, and Ao1000
are session-specific; best records examine every rolling window. Averages
trim 5% from each end, rounded up. Any DNF left after trimming makes the result
DNF; insufficient data shows `--`. Retries are excluded from best records.
Daily streaks count finished attempts, including DNFs, across sessions and use
the local finish date. Reloads and imports restore history without replaying
notifications.

Options control inspection penalties, over-turn penalties, PB notifications,
favorite-algorithm mistakes, and individually hidden timer/cube/progress visuals.
Site-wide time precision changes display only, not recorded timing.
Native turn counts use QTM; CSV face/slice counts use recorded face turns.

## Solve imports and backups

### Public solve sharing

Use **Share** in any replay or **Share average / Share solves** in Timer
and Analyzer detail dialogs (including those opened from notifications and charts).
Publishing stores sanitized solves in an unlisted public catalog in **the
publishing user's Google Drive**, then creates a small reference file per link.
Overlapping ao1000 shares store 1,001 distinct solves, not 2,000. Content hashes
deduplicate recordings independently of their position in an average. Catalog
additions are immutable batches, so updating an average does not duplicate old
recordings in retained Drive revisions. An edited solve gets a new immutable
version; older links keep their original result and trimming.
No CuberPlus backend is needed. Snapshots retain times, dates, penalties, scrambles, step analysis and
available replay moves, but exclude names, device/session labels, original source
IDs and notes. Recipients need no account; viewing never imports or saves solves.
Anyone with a share link can also download the other published solves in the
catalog files it references. Revoking a link deletes only its reference file;
catalog solves stay public for reuse, including solves from revoked links.
Use **Options > Shared solves > Delete all shared data** to remove all links
and catalog files without touching private backups. Deleting a catalog file
directly in Drive also breaks links that need it. Downloaded copies cannot be recalled.
Google Drive's own UI may expose the Drive file owner's identity.

Site configuration: enable Google Drive API, set `VITE_GOOGLE_CLIENT_ID` and
`VITE_GOOGLE_DRIVE_API_KEY` (see `.env.example`), and add the non-sensitive
`drive.file` scope to the OAuth consent screen. Restrict the public API key to the
Drive API and the site's HTTP referrers, including development origins if needed.
Publishing requests file permission separately from private app-data backup
permission. Sharing authorization is kept only in memory. Anonymous reads count
against the site's Google API quota, while files use each user's own storage.
OneDrive backups still work, but publishing currently requires Google Drive.
Selections are limited to 10,000 solves; catalog files and recipient downloads
(references plus the catalog batches needed for playback) are limited to 32 MiB.
Failed anonymous verification does not yield a link; publishing attempts to
remove the new reference file, but reusable catalog data may remain. Legacy
self-contained snapshot links still work.

For the complete, ordered Google Console and local setup instructions, see
[Google Drive sharing setup](docs/google-drive-sharing-setup.md).

In **Options > Import solves**, select one or more Cubeast or Acubemy CSV
exports. Validated solves merge into the local database without replacing
existing solves. IDs are namespaced by source, and repeated imports skip
duplicates. Original dates, sessions, timings, method, and step analysis are
retained. Timer labels the source; Analyzer filters distinguish **Cubeast**,
**Acubemy**, and **CuberPlus**. Timed Cubeast solutions (or step recordings) and
Acubemy move/timestamp streams rebuild native replay, seeking, and retries.
Rotations and slice moves are normalized without inventing device clocks.
Recordings must match the scramble and finish solved unless the export reports
DNF; missing or inconsistent streams remain analysis-only. JSON backups and CSV
exports retain rebuilt turns, including incomplete attempts.
Reimporting can add a replay to an existing analysis-only solve without replacing
local edits. Source timestamps are retained; playback never moves backward.

**Choose CSV File** in Analyzer remains a temporary, non-persistent analysis.
Export finished Timer history as CSV for analysis elsewhere. Lossless JSON
backups use compact `timer-v2` turn tuples:
`[move, elapsed, hostTime, localTimestamp, cubeTimestamp, serial?]`.
Restoration accepts `timer-v1` and `timer-v2`, validates native cube states and
move timelines, and preserves imported analysis. Unused gyro/orientation
samples are discarded. Large imports remain limited by browser memory.

Optional Google Drive or Microsoft OneDrive backups include solves, recordings,
settings, sessions, custom algorithms, favorites, and Unlearn selections.
Connect your account in Options; automatic triggers are every 100 solves or
a Single/Ao5/Ao12 PB. They require the site to be open and authorized.
Backups are compressed and merge by solve ID: local data wins on backup,
cloud data wins on restore, and local-only solves remain. Restore reloads the
site. This is backup, not live sync; local deletions do not delete cloud copies.
The site owner must configure public OAuth application IDs; see `.env.example`.

## Trainer

Blitzes and smart-cube drills always use a physical **white-top, green-front**
grip, even when different or random cross/front colors are selected. Those
options recolor the virtual cases only; do not reset or scramble the physical
cube between cases.

Use **Share result** on a completed Blitz, a saved Blitz run, or practice timings
to share its case-by-case text summary through the device's share sheet, or copy
the text. This needs no cloud account and does not publish a public file.

The whole disconnected **Cube** button blinks on every page where it appears.
Open cube setup to stop the animation; reduced-motion preferences keep the
button static.
Trainer and Timer use the same cube setup dialog, including saved-cube
selection, the optional Bluetooth MAC address field and its help, and connected
cube state controls.

The visible site requests a screen wake lock on every page, including Blitz
countdowns, drills, Timer and Analyzer. It releases the lock while hidden and
reacquires it when visible again. Browsers without Screen Wake Lock support,
permissions or power-saving settings can still allow the screen to sleep.

## Smartcube Analyzer

Opening Analyzer immediately loads local saved solves. An empty database
loads the bundled **Dev Solves** dataset. Additional demo datasets cover both
export formats, different methods, missing case analysis, and unsorted input.
Export Cubeast CSVs from its solve log, then download them from its exports
page; export Acubemy CSVs through Settings > Export Data.

Filter by source, method, session, date, time, inspection, cross color, cases,
cleanliness, or skips. Step presets focus on Cross+1, F2L, OLL, PLL, or the
full solve. Charts include moving averages and deviation, recognition and
execution splits, TPS, turns, efficiency, inspection, streaks, daily bests,
current records, and record history. Step drilldowns show case timings,
algorithm success/efficiency, orientation/permutation groups, and relative
step proportions. Some charts depend on the selected method and steps.

Standard records use the same trimming, penalties, and DNF rules as Timer;
Ao1000 excludes the fastest and slowest 50 attempts. Local analysis retains
native timing precision, and both pages default to two displayed decimal places.
Compare Analyzer's **Current Records** with Timer's **Best**, not **Current**,
using the same solves: Analyzer initially selects all sessions (including
Retries), the most-used method, the past five years, and solve/inspection times
up to 300 seconds. Timer uses the selected session and excludes Retries from
best records. Analyzer's rolling-chart window adjusts automatically, up to 1000;
its standard Ao1000 record always uses 1000 attempts regardless of that window.

The fastest-solves table sorts by every column, with Full Step immediately
after Time. Mistake drilldowns separate unusually slow Cross, F2L, OLL, PLL,
and other method steps. Other signals include excess moves, long recognition
or AUF, undos, and redundant turns; tooltips explain the exact rules.
Missing data cannot establish that a solve was mistake-free.

Timings are normalized across sources. Leading Cubeast AUFs move from
recognition to execution; Acubemy gyro rotations are removed from move counts
and solution strings. Time between the prior step's last turn and the current
step's first turn is recognition. Optional four-segment charts separate
recognition, pre-AUF, core execution, and post-AUF. Missing inspection remains
missing instead of being fabricated.

Chart points, averages, histograms, categories, cases, and streaks support
drilldowns. Local solves open native details; temporary external CSV solves
retain source-site links.

## Algorithm database

Browse F2L, Advanced F2L, OLL, and PLL cases and alternative algorithms.
Favorite algorithms appear first; **Un-Favorite All** clears favorites without
removing custom algorithms or Unlearn choices. You can validate and add custom
algorithms, discover favorites from recent native solves, and learn recurring
OLL/PLL algorithms. Unlearn flags their use as mistakes. Native recognition
supports 41 standard F2L, 57 OLL, and 21 PLL cases independent of algorithm,
AUF, and cross color; ambiguous or nonstandard cases may remain unlabeled.

## Scrambler

The default is **20 X-Cross scrambles, 4-8 QTM**. Bounds describe optimal
solution length, not scramble-algorithm length. Targets include Cross,
X-Cross, a 2x2x2 block, and XX-Cross with adjacent or diagonal pairs.
Choose any or fixed colors/pairs. HTM counts half turns once; QTM counts them
twice. U is white, F green, and R red, with algorithms in that original frame.
These are practice scrambles, not WCA uniform random-state scrambles.

An iterative-deepening solver with admissible pattern databases proves the
shortest solution across all permitted targets. It does not pad solutions
to satisfy the minimum. Generation balances requested lengths, can shorten
seed scrambles, and keeps completed rows when filters are rare or impossible.
An individual search is bounded at 30 seconds; a batch at three minutes.
Stopping terminates the worker immediately. Tables are built lazily and reused.

Choose grid columns or add custom columns, then **Print sheet** for a
grid-only portrait worksheet. Letter and A4 fit 20 rows per full page, repeat
column headings, and adapt font sizes to custom columns. Cube nets are local SVGs.
See [Timer design](timer/DESIGN.md) and [Scrambler design](scrambler/design.md)
for architecture and hardware/search integrity details.

## Hosting and releases

The static build needs no application backend. Serve it from a host's root
over HTTP(S), not `file://`, so workers load correctly. The installed PWA works
offline after its first successful load. In-app navigation keeps visited tools
mounted, retaining Timer's Bluetooth connection; reloads, closing the app, or
browser suspension can interrupt it. Installing an update requires confirmation.

**Ask before every version bump, commit, push, or deployment.** With explicit
approval, update the shared `APP_VERSION`, commit and push, then run
`npm run deploy` from the root. This builds the entire site and publishes
`build/` to `gh-pages`, including the shared custom domain.
