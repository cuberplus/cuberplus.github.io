# Timer and Analyzer performance audit

**Site:** `http://127.0.0.1:5173/timer/` and `/analyzer/`

**Date:** December 12, 2026

**Outcome:** The biggest problems are full-history reads, eager analysis-cache writes, synchronous CSV export, and repeated dataset processing/transfers. Rendering the timer's 100 visible history rows is not the main problem.

## Implementation results and regression baseline

The original measurements below remain the unchanged pre-optimization baseline.
The implementation is **not yet signed off as snappy everywhere**: large initial
analysis computations, export throughput, and some filter/window changes still
miss the responsiveness targets. The original expanded-corpus pass stopped
before the uncapped old/new visual comparison; the production follow-up below
reports that comparison separately.

Implemented changes cover all five proposed categories: indexed compact summaries
with resumable scoped migration and lazy raw-record access; resident worker
analysis and dependency-specific chart caches; worker-side CSV export/file parsing;
revision-aware replay feedback with durable cache writes; and virtualized average
details with unchanged full-selection calculations. Lossless numeric snapshots,
scalar-only step visitors, chunked worker results, transferable chart buffers,
typed Timer sort indices, and lean history rows reduce additional allocation and
transfer costs. These delivered mechanisms are not a claim that every performance
acceptance target has been met.

The expanded isolated database contains **251,785 solves: 200,000 seeded synthetic
solves plus all 51,785 personal solves**. Synthetic solves are randomized imported
Cubeast records based on 467 representative templates, not 200,000 independently
recorded Bluetooth move streams. The combined corpus includes 528 native
recordings. Original browser data and saved preferences remain untouched.

The complete development-server pass ran all four scopes three times and exercised
phase presets, views, cases/sorting, filters, manual windows, point density,
chart expansion, Ao10000 details, saved-data reload, replay/Mistakes, Timer
sorting/statistics, pagination, CSV export, and CSV preview. It finished with
**zero JavaScript page errors and all 251,785 stored records intact**.
The five pre-existing filter exclusions remained: Analyzer showed
251,780 / 251,785 contributing solves.

All durations below are in seconds unless noted. "First" is the first load
in that scope during this pass, not a clean database or guaranteed cache miss.

| Scope | Timer first / repeats | Analyzer first / repeats |
| --- | ---: | ---: |
| Default (1,564 solves) | 3.66 / 1.35-1.69 | 3.69 / 3.14-3.71 |
| Practice/latest 10,000 | 6.19 / 3.03-3.35 | 9.44 / 6.01-6.36 |
| All sessions/latest 10,000 | 7.49 / 3.31-3.40 | 5.86 / 5.93-6.16 |
| All 251,785 solves | 15.65 / 3.67-3.68 | 8.31 / 8.56-9.17 |

| Expanded-corpus interaction | Latest complete pass |
| --- | ---: |
| Analyzer phase presets (PLL / OLL / F2L / Full), three samples each | 2.02-2.61 / 2.05-5.82 / 2.26-6.28 / 1.68-2.29 |
| Analyzer views (Progress / Technique / Records / All / return to Overview) | 0.75 / 6.25 / 1.70 / 5.69 / 0.34 |
| Enter Cases with phase change (PLL / OLL / F2L) | 4.03 / 2.88 / 2.51 |
| Sort Cases by Failure % (PLL / OLL / F2L) | 0.13 / 0.17 / 0.10 |
| Expand Average Time chart / open Filters | 0.12 / 0.29 |
| Maximum-time filter (45 / 300) | 3.69 / 1.96 |
| Enable manual window / set 2,500 / set 10,000 | 0.69 / 2.72 / 9.35 (input changes include debounce) |
| Points per graph (1,000 / 100) | 0.70 / 0.80 |
| Ao10000 chart-point dialog | 0.47; 24 rendered rows |
| Reload My saved solves | 0.63 |
| Open replay (Analyzer fastest solve / Timer history) | 0.42 / 0.15 |
| Finish cached Mistakes (Analyzer / Timer) | 0.13 / 0.14 |
| Timer first SPA entry from Analyzer | 3.64; longest main-thread task 754 ms |
| Timer history sort (Time / Turns / TPS / Solve) | 0.25 / 0.24 / 0.28 / 0.18 |
| Timer best Ao1000 dialog | 0.33; 24 rendered rows |
| Timer next history page | 0.14 |
| Full CSV export through completed download | 62.49; no observed main-thread long task |
| Temporary preview of full exported CSV through chart readiness | 26.44; longest main-thread task 265 ms |

These are development-server browser measurements, not production benchmarks,
and must not be interpreted as meeting the requested responsiveness everywhere.
Scope caches and feedback caches materially affect the results; cold and warm
measurements must remain separate. Unlike the previous complete pass, repeated
uncapped Timer loads no longer redo the approximately 11-second feedback rebuild.
The current pass does **not** establish a speedup for uncapped Analyzer or CSV
throughput: the earlier complete expanded-corpus pass measured 7.13-7.74 seconds
and 45.55 seconds respectively.

The complete 374,155,442-byte CSV exported by the UI matched the original raw
export byte-for-byte, with SHA-256
`be1024af4111943c35f88c6e2d88bab56f30e907fd691e9c8c30843d8925074d`.
This check includes the latest scalar-only export, batched fallback serialization,
chart visitors, and lean Timer row changes.

All 1,402 web/Analyzer tests, 3,896 Timer tests, six tooling tests, type checking,
lint, and the production build passed before the last lean-row change. After that
change, all 178 Timer App tests, type checking, lint, and the production build
passed again. The complete real-browser suite above then passed on the current
source. Existing build asset/chunk-size warnings remain; no lint suppression was
introduced.

### Uncapped production follow-up

**Disposition:** Keep the Timer, legacy migration, CSV export, and shared
rolling-average improvements. Do not keep the experimental Analyzer Overview
cache, chart preparation changes, or CSV preview changes. The measurements
below describe the experimental build unless noted. In a follow-up Playwright
run of the narrowed build on the same corpus, the first PLL switch took 2.21 s
(down from 23.21 s with the experimental cache) and All took 3.89 s. All was
still slower than the 1.69 s release sample. Timer startup and Analyzer
Overview screenshots again matched the release pixel-for-pixel, and the
complete export matched the release checksum.

The follow-up compared the built 1.1.41 release with the experimental build in
headless Edge on isolated copies of the same 251,785-solve corpus. Playwright
served each build's assets locally, disabled service workers, and used the same
dark theme, 1440x900 viewport, and display date. All four settled screenshots
matched exactly: Timer startup and history, Analyzer Overview, and the
Analyzer after changing filter, average-window, and point-density settings.
Both tools retained the expected solve counts and completed the full export
and temporary preview without browser page errors. Released and candidate
exports from these copies had identical SHA-256 hashes
(`ceaedf8add6d7776e8c982e6cc421d1f89d0a6eef93b4ae97ad57ed6b835640e`).
The synthetic timestamps were regenerated for this follow-up; this checksum
is for comparing these two builds, not for comparison with the older corpus.

The controlled warm comparison used the same audit sequence after the test
suite finished. The candidate's persisted Overview cache is much faster when
it hits, but it postpones detailed-data restoration to the first interaction
that needs it. The first PLL switch is a measurable regression even though
opening Overview and then switching phases is faster in total.

| Warm, uncapped browser workflow | 1.1.41 | Candidate |
| --- | ---: | ---: |
| Timer startup, including background jobs | 7.35 s | 5.32 s |
| Timer history sort by Time | 0.49 s | 0.24 s |
| Timer best Ao1000 details | 0.54 s | 0.25 s |
| Analyzer Overview through chart readiness | 90.27 s | 3.13 s |
| First PLL switch after opening Overview | 1.83 s | 23.21 s |
| All view | 1.69 s | 8.54 s |
| Maximum-time filter set to 45 seconds | 13.90 s | 4.03 s |
| Apply a 2,500-solve chart window | 2.98 s | 3.45 s |
| Apply a 10,000-solve chart window | 4.00 s | 4.24 s |
| Full CSV export with both export caches prewarmed | 53.17 s | 38.80 s |
| Full CSV preview through chart readiness | 22.34 s | 24.96 s |

These are single-run wall times, not thresholds. The earlier candidate reload
that did not show the cache-hit fast path took 103.91 seconds, so the 3.13-second
result is not a general reload guarantee. The warm export-only run followed
a completed export in each profile; first-export times are not comparable.

With identical schema-v2 copies of the corpus, time until usable Timer history
fell from 352.48 s to 324.23 s. Both builds reached schema v6 with the migration
complete and exactly 251,785 raw records and summaries. This was one run per
build and still took over five minutes.

In a separate alternating old/new calculation benchmark using 251,785 seeded
durations, the median time for the 2,500-solve rolling average fell from
707 ms to 541 ms; the 10,000-solve window fell from 607 ms to 404 ms. All
491,072 outputs matched exactly. These are calculation timings, not
click-to-render timings. The candidate production build and all 5,306
automated tests passed. Timing comparisons are opt-in; no wall-clock
assertions were added to the default suites.

### Remaining measured bottlenecks

The focused uncapped Analyzer profile attributed roughly 4.3 seconds to restoring
the full lossless snapshot (including 1.65 seconds of decompression, 1.04 seconds
of JSON parsing, and 1.28 seconds of row construction), and about 1.71 seconds to
phase projection. Those instrumented stages identify work, not a separate
production benchmark. Avoiding full-dataset restoration on the initial Overview
critical path and reusing compact phase results are the next priorities; any
reuse must preserve exact numeric values, filter context, and stale-result checks.

The expanded CSV still falls back to raw/native-compatible serialization for
51,783 personal rows. Worker isolation removes the main-thread freeze but does
not make their bounded IndexedDB reads and serialization fast enough. The latest
62.49-second export and 26.44-second preview remain unacceptable throughput
results, despite exact bytes and a responsive UI.

Large manual windows, first-use Technique/All/Cases, and occasional repeated
phase outliers also remain above target. Timer uncapped initial loads still have
613-742 ms main-thread tasks; the first SPA entry had a 754 ms task. Moving
remaining aggregate/sort preparation out of that critical path is still needed.

The first old/new Playwright comparison, with a 10,000-solve recent window over
the full stored corpus, found exact pixels and chart values for
all eight Analyzer captures: desktop/mobile Overview, PLL/OLL/F2L Cases,
Records, replay, and replay Mistakes. Timer history and the average-dialog top
also matched pixels exactly. It found two genuine remaining issues: Timer phase
comparison colors lost their recording-backed history, and virtualized
average-dialog middle/end scroll positions differed. Fixes and repeat captures
are required before visual sign-off.

Both visual issues have since been fixed. The repeated comparison passed all
**14 desktop/mobile captures** with identical visible text and chart data using
Playwright's image comparator (`threshold: 0.2`, zero differing perceptual
pixels). Thirteen captures were also exactly equal as decoded RGBA pixels.
F2L Cases had one rasterization-only pixel differing by at most 2/255 in a color
channel; all other pixels matched exactly. Captures include Timer history,
average-dialog top/middle/end, Analyzer Overview, PLL/OLL/F2L Cases, Records,
replay, and replay Mistakes.

A separate fresh legacy-copy check verified that small-session initialization
creates only **1,564 Default-session summaries**, retains all **251,785 raw
records**, and leaves global migration resumable. First startup, including
version-six raw-index creation on the legacy database and a fresh development
server, took **111.45 seconds**. This is a one-time migration result, not a warm
load result and not a claim of responsive cold initialization.

Version 1.1.41 contains these performance changes. The pre-optimization
comparison used version 1.1.40, which contains the streak-heading change.
The Analyzer source-line budget has been removed.

### How to spot regressions

Keep the full-volume browser run **opt-in**. The tables above are observed
references, not pass/fail thresholds. Use the existing tests for behavior and
work bounds; they complement but do not replace browser timing:

| Area | Existing regression coverage |
| --- | --- |
| Startup, scopes, migration, and warm reload | [`storage.test.ts`](../tests/timer/storage.test.ts) checks startup without completed-record reads, scoped/resumable migration, cache hits and invalidation; [`analysis.test.ts`](../tests/timer/analysis.test.ts) checks bounded, lossless snapshots. |
| Analyzer views, presets, cases, filters, windows, and points | [`ChartWorker.test.ts`](../tests/analyzer/ChartWorker.test.ts) and [`FilterPanelLogic.test.ts`](../tests/analyzer/FilterPanelLogic.test.ts) check chart and resident filter results; [`dataClient.test.ts`](../tests/site/dataClient.test.ts) checks ordered results and stale task handling. [`ChartPerformance.test.tsx`](../tests/analyzer/ChartPerformance.test.tsx) covers chart compute/render with mocks, not browser paints or worker transfers. |
| Timer sorting, paging, and statistics | [`app.test.ts`](../tests/timer/app.test.ts) checks history behavior; [`performance.test.ts`](../tests/timer/performance.test.ts) has an existing 50,000-solve statistics/PB check, not a browser sort or paging budget. |
| Replay and Mistakes | [`replay.test.ts`](../tests/timer/replay.test.ts) checks lazy recording/history reads; [`feedback.test.ts`](../tests/timer/feedback.test.ts) checks historical context and cancellation. |
| CSV export and preview | [`storage.test.ts`](../tests/timer/storage.test.ts) checks batched export parity; [`DataTasks.test.ts`](../tests/analyzer/DataTasks.test.ts) checks worker file-preview parity and scoped preparation. |
| Large average details | [`average-dialog.test.ts`](../tests/timer/average-dialog.test.ts) and the standalone [`check-average-dialog.mjs`](../tests/browser/check-average-dialog.mjs) cover rendering and scrolling without a wall-clock assertion. |

For changes touching a hot path, remeasure **only the affected rows** in an
isolated Playwright browser. Start with a non-private fixture for a quick check;
compare it with the same fixture on the reference version, not with the
251,785-solve numbers. Reserve the full-volume run for changes whose cost scales
with history size or for release investigation. Match the browser, machine,
viewport, build type, dataset shape, scope, action order, and cache state. Keep
legacy migration, first-in-scope loads, warm reloads, and cached Mistakes
separate. The expanded run waited for the relevant UI, pending worker work on
page loads and chart changes, and paint; export includes saving the download.
Do not time a click alone or include CPU profiling in a throughput comparison.

Record the commit, fixture, three matched samples, median/range, longest
main-thread task, and the relevant correctness result. Investigate if the new
median exceeds the matching reference range's upper end (or its single sample)
by **both 50% and 250 ms**; confirm with an alternating reference/current run
before calling it a regression. This is a manual review trigger, not a CI gate
or a substitute for the responsiveness goals below. Check blocking separately
from total time: for example, a repeatable multi-second export freeze is a
regression even if the download finishes sooner. Also flag unbounded average
rows, wrong solve counts/scope, or changed CSV bytes on the same fixture,
regardless of timing. No new wall-clock assertions or runs were added to the
default suite.

## Dataset and method

I verified **51,785 actual saved solves**, not a generated or bundled demo dataset:

| Session | Solves |
| --- | ---: |
| Practice | 36,282 |
| Default Session | 14,828 |
| Default | 527 |
| Daily Scramble | 76 |
| Tournament | 72 |
| **Total** | **51,785** |

I copied only this site's IndexedDB directory into isolated browser profiles. The original database and browser preferences were not modified. The application was not changed. Derived analysis could be updated in the disposable copies, allowing comparison of fresh and populated caches.

Measurements used installed Edge, headless, 1440 x 900, Dark theme, with no CPU/network throttling. This was the running **Vite development site**, not a production deployment. Analytics requests were blocked in the isolated contexts.

The baseline includes three reloads of each tool under four scopes: Default, Practice/latest 10,000, all sessions/latest 10,000, and all solves. A second original-data copy verified cache-miss stages. I also clicked phase presets, chart views, case grids and sorting, filters, chart settings, chart expansion, a chart point opening Ao10000, records/replay, replay Mistakes, timer statistics/history controls, pagination, and CSV export. Source anchors in the original findings below refer to the pre-optimization baseline, not current line numbers.

Load timings end when the timer history/session selector is ready or analyzer chart computation has finished and frames have painted. Asynchronous replay measurements wait for mistake analysis to finish, not merely for the disclosure to open. Interaction timings include automation/paint overhead; filter-input timings include debounce. Main-thread task durations come from browser performance observers, not an inferred production INP score.

The final isolated database still contained **51,785 solves**, and the final feature-verification run reported **zero JavaScript page errors**.

## What was slowest

### Page loads

These are the three baseline reload samples per scope. First samples can include cache initialization; later samples benefit from it.

| Scope | Timer median | Analyzer median | Analyzer observed range |
| --- | ---: | ---: | ---: |
| Default: 527 solves | 9.69 s | 10.00 s | 8.74-10.25 s |
| Practice: latest 10,000 | 9.65 s | 13.74 s | 11.51-21.79 s |
| All sessions: latest 10,000 | 10.94 s | 12.90 s | 11.92-21.65 s |
| All 51,785 solves | 11.96 s | 22.16 s | **17.52-82.59 s** |

The independent fresh-copy all-solves analyzer load took **79.33 seconds**, followed by **18.47 seconds** on a repeat. The all-solves screenshot showed **51,780 / 51,785** contributing solves: the current filters excluded five; they were not deleted.

### Interactions

| Feature | Measured wait | Main-thread evidence | Priority |
| --- | ---: | --- | --- |
| Timer: export all solves to CSV | **13.96 s** | **13.26 s single blocking task** | P0 |
| Analyzer: reload saved data | **17.41 s** | 1.10 s longest task | P0, shared loading fix |
| Analyzer replay: complete Mistakes analysis | **9.61 s** | **4.34 s longest task** | P1 |
| Analyzer: sliding window 2,500 / 10,000 | **5.51 / 5.34 s** | 2.95 / 3.01 s longest task | P1 |
| Analyzer: maximum solve-time filter changes | **4.46-4.58 s** | 1.63-1.72 s longest task | P1 |
| Timer replay: complete Mistakes analysis | **3.88 s** | Mostly asynchronous waiting in this sample | P1 |
| Analyzer: Full phase preset | **3.52 s median** | Up to 1.98 s longest task | P1 |
| Analyzer: PLL / F2L / OLL presets | **3.10 / 2.89 / 2.58 s medians** | Up to 1.99 s longest task | P1 |
| Analyzer: points per graph changes | **2.98-3.02 s** | 0.77-0.83 s longest task | P1 |
| Analyzer: Ao10000 chart-point details | **1.76 s** | 10,000 rendered rows; 91,584 page elements; 0.61 s longest task | P2 |
| Analyzer: open fastest-solve replay | 1.03 s | 0.09 s longest task | P2 |
| Timer: best Ao1000 details | 0.41 s | 1,000 rendered rows; 0.29 s longest task | P2 |
| Analyzer: switch chart views | 0.16-0.44 s | All charts was slowest, at 0.44 s | Lower priority |
| Case-grid sorting | 0.15-0.20 s | No multi-second stall | Lower priority |
| Timer: sorting after background work settled | 0.16-0.25 s | 0.08-0.17 s longest task | Lower priority |
| Timer: next history page | 0.11 s | No observed long task | Lower priority |

Phase medians use the baseline's three samples. Other interaction rows are representative individual measurements unless a range is shown. Entering Cases with a phase change took 2.77-3.46 seconds; sorting the resulting case grid was much faster. Expanding the average chart took 0.14 seconds.

## 1. P0: Remove full-history loading and cache writes from the critical path

### Evidence

Every measured timer reload read **all 51,785 raw records in 518 batches**, even when only the 527-solve Default session was selected. An independent unbatched read took **7.39 seconds**. Batching helps responsiveness but does not reduce the total payload.

The fresh-copy 79.33-second analyzer load broke down as follows:

| Data-worker stage | Time |
| --- | ---: |
| Read all raw solves | 6.44 s |
| Select recent/session solves | 0.23 s |
| `solveAnalysis` | 16.64 s |
| `markMistakes` | 2.28 s |
| `persistAnalysis` | **46.08 s** |

**51,763 analysis records changed.** The analyzer waited for their persistence before displaying the result. On the repeat, no analysis records changed, but reading still took 7.97 seconds, analysis 1.88 seconds, and JSON comparison/persistence preparation 2.12 seconds. The stages do not sum to the entire page load: worker startup, result preparation/transfers, main-thread processing, and painting also contribute.

The timer's sampled main-thread JS heap was approximately **570-590 MB even for Default**. Retaining both tools during SPA navigation produced a sample around 900 MB. These are transient heap observations, not proof of a memory leak.

Relevant code: `timer/src/Data/storage.ts:58,90`; `timer/src/Analysis/analyzer-data.ts:13-21`; `timer/src/Analysis/analysis.ts:30,112-121`.

### What I would change

1. **Add compact indexed summaries**, separate from raw recordings. Include ID, chronological timestamp, session, status, duration/penalties, turns/TPS, and a revision. Index chronological order, session plus chronological order, and status. Read the requested history page/session from this store; fetch a raw recording only for replay or other recording-dependent work. IndexedDB cannot project selected fields out of a large stored object, so adding an index alone is insufficient.
2. **Recover active attempts through a status index**, not by loading every completed recording at startup. Keep all-history PBs and numbering correct using compact summaries; do not silently apply the recent-solve limit to lifetime records.
3. **Separate cheap statistics from expensive move analysis.** Overview averages and records should not wait for every solve's detailed recording/pair analysis. Keep expensive analysis cached and request it for the feature/window that needs it.
4. **Store derived analysis separately and persist it after useful results are available.** Avoid rewriting the raw recording whenever a mistake-context cache changes. Use explicit revisions/dirty tracking instead of serializing entire analysis objects twice on every warm load.
5. **Use a persistent, app-owned worker for that background work.** Simply deleting `await persistAnalysis(...)` is not sufficient: the current `dataTask` client terminates its worker when the result arrives. Persistence must survive result delivery, be chunked, and retain the current protections against overwriting changed/deleted solves.

Deferring the measured 46-second stage alone would still leave substantial reading and analysis time. The indexed-summary and lazy-analysis changes are necessary too.

Backfill summaries in resumable chunks with visible progress. Save, import, delete, session changes, penalty edits, recovery, and reanalysis must keep raw data and summaries consistent. Preserve all 51,785 recordings.

## 2. P0: Make CSV export asynchronous

The export downloaded successfully, but its **13.26-second synchronous task** is the worst interaction freeze observed.

`timer/src/App.tsx:641` builds the entire CSV and Blob on the main thread. In `timer/src/Data/storage.ts:320-323`, `cubeastCSV` also calls CFOP analysis before entering its imported/native branches.

I would have an export worker read a consistent snapshot, serialize in batches, report progress, and return a Blob rather than a huge CSV string. The main thread should immediately acknowledge the click and remain usable. Avoid unnecessary CFOP work for imported fields already represented by trustworthy source data, while preserving any required rotation/analysis fields.

Keep the current export scope: it exports the entire saved history, not just the displayed session/recent page. Preserve CSV columns, timestamps, move recordings, source identity, penalties, DNF handling, and replay compatibility. Compare old/new output on native, Cubeast, and Acubemy fixtures before considering this complete.

## 3. P1: Keep analysis data resident; stop repeating work for every control

A phase click sends approximately **51,780 chart solves plus 51,785 record summaries** back to the chart worker. The synchronous `postMessage` call alone took roughly **0.3-0.8 seconds** in the measured all-history interactions.

Before that transfer, `FilterPanel.getDerivedStateFromProps` synchronously re-filters, hashes/marks mistakes, calculates benchmarks, and allocates compressed solve objects. This explains why a worker does not prevent multi-second main-thread stalls. Filtering also repeatedly reads/parses disabled-mistake preferences inside per-solve/per-mistake predicates.

Relevant code: `smartcubeanalyzer/src/Components/FilterPanel.tsx:131,191-240`; `smartcubeanalyzer/src/Components/ChartPanel.tsx:195-204`; `smartcubeanalyzer/src/Workers/chartWorker.ts:213`.

I would initialize a resident analysis worker once with a dataset revision, then send small filter/preset/window messages. Return chart datasets, counts, and solve IDs rather than full histories. Keep record summaries minimal and cache record/streak results independently of phase, graph-point count, and sliding-window settings.

Split invalidation by dependency: a phase change should reuse unchanged mistake marking; a point-count change should resample existing series; a session change should update the session-dependent records. Snapshot disabled preferences once per operation. Retain the previous charts until their replacements are ready, and discard obsolete requests rather than computing every intermediate input.

Compute only the requested chart family initially and reuse it when switching views. The existing worker builds the entire chart bundle even for Overview.

**Do not start by replacing Chart.js or rewriting the rolling-average algorithm.** Chart expansion and view switching were relatively fast. The instrumented warm record moving-average calls totaled about 48 ms, and the average-time builder about 56 ms; they are not responsible for the 79-second load.

## 4. P1: Stop loading all raw history for replay Mistakes

Opening an analyzer replay took about 1 second; completing its Mistakes section took **9.6 seconds**. Timer replay opened in 0.14 seconds, but its Mistakes result took **3.9 seconds** in the tested solve.

`timer/src/Components/analyzer-replay.tsx:40` passes `readSolves` as the history loader. `SolveMistakes.tsx:39` awaits that full raw read before calling the feedback worker. `shared/workers/dataClient.ts:29-31` then finds the session and identifies changed records by object identity; freshly read equivalent objects can therefore trigger another session-wide transfer.

I would reuse the resident analysis dataset/session facts, or read compact session summaries through an index. Fetch only the selected raw solve. Detect actual recording/revision changes rather than reference changes.

Preserve the existing mistake semantics: historical pause thresholds and case baselines can depend on context. Cache context-independent move facts separately from session/window-dependent thresholds; do not make replay fast by arbitrarily truncating the history or changing classifications.

## 5. P2: Bound average-detail DOM size

The Ao10000 dialog rendered **10,000 rows**, bringing the page to **91,584 elements**. The shared `timer/src/Components/AverageDialog.tsx:48` maps every row. Timer's normal history already uses 100-row pagination, but these dialogs do not.

I would paginate or virtualize the shared average-details table. Calculate the actual average, trimming, sorting, and sharing/export payload over the full selection, while rendering only visible rows. Preserve solve numbering, excluded-best/worst markings, keyboard navigation, and replay links.

This is worthwhile, but it is less urgent than the loading, export, and analysis-control bottlenecks.

## Delivery order and regression targets

I would implement this in separately measurable changes:

1. Remove critical-path derived-cache persistence and implement worker-based CSV export.
2. Introduce indexed compact summaries and lazy raw-record access for both tools, including active-attempt recovery.
3. Consolidate resident analysis, replay feedback, and dependency-specific caching; move filter derivation off the main thread.
4. Bound the shared average-detail tables, then tune the remaining chart presentation costs.

These are **engineering acceptance targets, not already-achieved speedups**. Measure on the same machine, after the one-time summary migration:

| Scenario | Target |
| --- | --- |
| Timer: selected session and first history page | Under 1 s |
| Analyzer: cached all-history Overview | Under 2 s |
| Phase/filter/window change | Immediate feedback; completed result under 1 s |
| Replay Mistakes with cached session facts | Under 1 s |
| CSV export | Immediate progress; no multi-second main-thread task |
| Average details | First page under 250 ms; DOM bounded independently of selection size |

For future opt-in browser investigations, use non-private fixtures at the sizes
needed to distinguish the issue (for example, 1,000, 10,000, 50,000, or 100,000).
As applicable, exercise cache misses/hits, SPA navigation between tools,
recent/all scopes, complete replay feedback, large average dialogs, and export.

Verify correctness alongside speed: unchanged solve counts/recordings, atomic summary updates, migration recovery, concurrent saves/deletes, exact session scopes, chronological tie-breaking, DNF and penalty handling, chopped averages, lifetime PBs/streaks, filtered case statistics, and replay identity.

The existing `tests/analyzer/ChartPerformance.test.tsx` mocks chart painting and uses a synchronous worker stub. Keep those useful computation checks, but supplement them: they cannot detect browser worker cloning, large IndexedDB reads, actual canvas/layout costs, or the export freeze measured here.

## Evidence

Private session artifacts retain the original measurements (excluding two
superseded harness measurements), CPU profiles, the complete expanded-corpus
results, and the 14 completed recent-window comparisons. Partial uncapped
captures are separate and do not constitute a completed comparison. Isolated
benchmark profiles, temporary CSVs, and caches were removed after the audit.
No raw recordings or private benchmark artifacts are included in the release.

## Modern Web Guidance

The original audit checked interaction profiling, heavy-script attribution, and
general performance guidance without changing application code. Implementation
verification additionally checked long-task guidance; heavy data processing stays
in workers, with bounded result messages rather than a new Scheduler API
dependency.
