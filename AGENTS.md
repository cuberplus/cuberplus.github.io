# Commit messages

Every commit subject must use the format `Release 1.X.YY: <changes>`.
Replace `1.X.YY` with the actual application version and `<changes>` with a short,
accurate summary of the changes actually made in that commit.

# Links

Never add underlined hyperlink text. Present navigation and external links as
clearly styled buttons, cards, or other polished interactive objects, preserving
semantic anchors for navigation and visible keyboard focus.

# Cube notation

Use lowercase letters for wide turns (`r`, `u`, `f`, `l`, `d`, `b`), never
`Rw`-style notation in saved or generated algorithms. Accept legacy aliases
on input and normalize them without changing the moves or user preferences.

# Strong typing

All new code files must be strongly typed wherever possible. Prefer TypeScript
(`.ts`/`.tsx`) for application code, tests, scripts, and configuration whenever
the runtime and tooling support it. Model known structures with precise types
rather than `any` or loosely typed dictionaries. When tooling requires
JavaScript, use precise JSDoc types and enable type checking wherever supported.

Explicit `any` is forbidden, including in tests and mocks. Keep tests and mocks
included in TypeScript checking.

# Warnings

Never suppress warnings. Investigate and resolve every warning encountered at
its source, including pre-existing and dependency warnings. Do not consider a
task complete while unexpected warnings remain. Rerun the affected checks to
verify that the underlying causes are fixed.

Warnings must fail lint, builds, scripts, tests, and browser runtime checks.
Do not hide output, downgrade warnings, skip or delete tests, raise warning or
timing limits, or relax configuration merely to obtain a passing result.
Never add diagnostic suppressions: no lint/type-check disable comments, Node
warning-disable flags or environment variables, muted build loggers, console
warning/error mocks, or runtime error filters.

Tests that deliberately exercise a diagnostic must assert it explicitly.
Use `expectDiagnostics` for intentional test diagnostics; it preserves output
and asserts exact counts and messages. Never use it to excuse warnings from
normal successful behavior. Keep the immutable warning handlers and their
bypass-regression tests enabled in CI.

Node scripts must fail on console errors as well as warnings, even if an error
is caught or the exit code is reset. Wait for Vite dependency scans to finish
before closing test servers; never silence their shutdown diagnostics.

Review dependency install scripts and approve only their exact versions in
`package.json`'s `allowScripts`. Run `npm run check:install-scripts` before
installing dependencies in CI, including optional platform-specific packages.
Re-review scripts when their versions change; never use blanket approvals.
Prefer compatible security patches; do not force major dependency upgrades
or add audit/deprecation ignores merely to obtain a clean report.
Keep the high/critical dependency-audit gate enabled in CI. It is an additional
security check, not permission to hide remaining moderate findings.

# Screenshots

## Explanatory text

Put explanatory blocks of text in an info tooltip using the circled "i" control.
Keep its trigger beside the label it explains, outside expandable content.

Always capture Timer, Scrambler, and Smartcube Analyzer screenshots in the **Dark**
theme, including homepage tool previews and documentation images. Dark is the
site default; do not change saved user preferences to take screenshots.

Use an isolated browser context and select Dark in `/options/` before capturing.
For automated screenshot-only contexts, initialize the theme before navigation:

```js
await context.addInitScript(() => localStorage.setItem('theme', 'dark'));
```

Wait for `html[data-theme="dark"]` and for the tool to finish rendering before
capturing. Do not overwrite a real user's saved theme preference. Tests may
exercise other themes, but screenshots of these three tools must use Dark.

## Homepage preview composition

Keep homepage previews at 1440 x 900 and visually inspect the images before
finishing. Refresh only the tools requested; preserve other approved previews.

- **Timer:** Show a representative completed CFOP solve above 10 seconds.
  Populate Cross, all four F2L pairs, OLL, and PLL with substantive, balanced
  timings; do not use a fast simulated solve or an unfinished Cross-only view.
  No "Simulated cube" text, daily-streak notifications, or PB overlays.
- **Smartcube Analyzer:** Frame the first few charts at the top of the chart
  area, not the upload controls or fastest-solves table. Load a full dataset
  such as Dev Solves and verify at least 2,500 contributing solves after
  filtering. Set the sliding window to at least 2,500 too, so windowed charts
  meet the same requirement. Resolve warnings, close menus, and wait for chart
  computation and animations to finish.

Do not generate these two previews from the small fixtures in
`tests/browser/check-solve-workflows.mts`. Its screenshot mode is only suitable for
Scrambler and Database.
