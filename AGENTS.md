# Commit messages

Every commit subject must use the format `Release A.BB.CC: <changes>`.
Replace `A.BB.CC` with the actual application version and `<changes>` with a short,
accurate summary of the changes actually made in that commit.

# Pull requests and validation

Always work on a feature branch and merge through a pull request; never push
changes directly to `main`, including as an administrator.
Name branches `release/<APP_VERSION>/<short-kebab-case-description>`.
Use `Release <APP_VERSION>: <short summary>` for PR titles and commit subjects.
Bump `shared/config/version.ts` above the current `main` version in every PR,
including documentation and tooling changes. Do not update a branch merely
because `main` advances. If reported conflicts or an obsolete version block
the PR, merge `origin/main` without rebasing or force-pushing, and bump only
if required to exceed `main`. Keep the PR title aligned with its final version.
New versions must use `A.BB.CC`: the second and third components always have two
digits, including leading zeros (for example `1.01.00`). Unless the user explicitly
requests skipping versions, increment exactly once with `npm run version:bump`.
Roll `1.01.99` to `1.02.00`; roll `1.99.99` to `2.00.00`. Intentional larger jumps
are allowed when requested, using `npm run version:bump -- <target-version>`.
Do not change historical commit subjects or stored old version strings.

Run `npm run setup:hooks` in existing clones; dependency installation also
installs the tracked pre-push hook. Push only the checked-out, committed, clean
working tree. The hook runs the release policy and `npm run validate` before
upload: install-script policy, typecheck, lint, production build, and all
web/timer/tooling tests. Dependency audits are advisory, not a local or merge
gate. Validation records stage timings and exit statuses in
ignored `test-results/validation/` reports. Targeted tests are useful during
development but do not replace the complete pre-push gate. Never skip hooks,
bypass required checks, or weaken tests to publish.

For release-only requests, inspect the existing version, commits and PR first;
resume a pending release rather than bumping again or rebuilding its features.
Use `npm run release:prepare -- "<short summary>"` to derive version/branch/title,
verify production secret names, and repair only the exact trusted owner-workflow
event policy when needed. It preserves an already bumped pending release.
A user request to bump, commit, push and deploy authorizes that whole sequence;
do not ask for approval again at each stage.
Commit once, let the pre-push hook run the complete gate, then open the PR and
enable squash auto-merge. Do not separately repeat `validate` before the push.
Use native PR watching instead of manual polling; after merge, verify the
automatic deployment and the live version. Keep this path focused on release
blockers, not speculative audits or unrelated improvements.

Before creating a release PR, verify `gh api user --jq .login` is `mpfeifer1`.
Use the existing renewable GitHub CLI keyring login, not temporary token
environment variables. Verify the resulting PR author before enabling
auto-merge; never assume an agent's account matches the user's account.
Watch with `agency watch finish-pr <PR_URL> --github-account mpfeifer1 --json`.
Keep one watcher per PR; do not add parallel polling loops.

PRs targeting `main` require current CI, release-policy and owner-review checks,
and resolved conversations. PRs authored by `mpfeifer1` need no additional
approval; all other authors require `mpfeifer1` approval on the current commit,
and the workflow requests the owner as reviewer. Another reviewer cannot
substitute for the owner. This
enforcement does not cover PRs targeting other branches. The owner-review
workflow must execute only trusted default-branch code, never PR code with its
privileged token.

Keep the repository Actions event policy active for
`.github/workflows/review-policy.yml`, allowing `pull_request_target`,
`workflow_run` and `workflow_dispatch` only for that workflow. GitHub's public
repository default otherwise blocks `pull_request_target` before jobs start.
If `Required owner review` is missing, inspect the owner-policy run and its
startup annotations first. Restore the scoped policy if necessary, then run
`gh workflow run review-policy.yml --ref main` from this repository to evaluate
open PRs using trusted code. Verify the status on the current PR head; never
forge a successful status, remove required checks, or request self-approval.

Squash-merge passing PRs only. Keep the squash commit subject identical to the
PR's `Release A.BB.CC: <summary>` title, with required contributor/session trailers
in its body. Merge commits and rebase merging are disabled.

Production deployment is automatic and CI-gated: only a successful `Tests` push
run for the current `main` commit can publish its exact build artifact to GitHub
Pages. Failed, PR, non-main and stale runs must not deploy. Never manually publish
`gh-pages`, run a direct Pages deployment, or bypass this gate; `npm run deploy`
intentionally refuses manual publication.

Never commit credentials or secrets. Keep GitHub secret scanning and push
protection enabled; resolve blocked secrets at their source rather than bypassing
the protection.

# Links

Never add underlined hyperlink text. Present navigation and external links as
clearly styled buttons, cards, or other polished interactive objects, preserving
semantic anchors for navigation and visible keyboard focus.

# Cube notation

Use lowercase letters for wide turns (`r`, `u`, `f`, `l`, `d`, `b`), never
`Rw`-style notation in saved or generated algorithms. Accept legacy aliases
on input and normalize them without changing the moves or user preferences.

# Test performance

Aim for every local test file below five seconds, including its import/setup time.
Jest and native tooling report overruns as advisory information only.
Never block a release or fail validation solely for exceeding this timing target.
The serial Jest runner starts with small files to leave room for cold transforms.
Keep local validation on one uncached Jest run across all projects; separate
cached runs can introduce Windows filesystem stalls inside the file budget.
Keep its batched heap cleanup enabled to prevent old test environments causing
late-suite garbage-collection stalls.
Run native tooling files serially to avoid competing cold tool startups.
Use small checked-in representative CSVs, sampled geometry/search cases, and
focused component tests rather than repeated full-page workflows. Production
demo exports remain unchanged. Keep native immutable-warning bypass regressions
and the complete build, typecheck, lint, audit and deployment gates enabled.

Run all tool commands from the repository root; Analyzer is part of the
integrated app, not a separately released project. For focused Analyzer tests,
use `npm run test:web -- --runTestsByPath <test-path>`. Analyzer component tests
requiring a DOM use a `/** @jest-environment jsdom */` docblock.
Never modify original production/demo CSVs to optimize tests or finish a release.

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
Run dependency audits in the separate, non-required `Dependency audit` workflow
on PRs, main pushes, and daily. Keep Dependabot alerts enabled. Preserve visible
findings at every severity and warnings for unavailable assessments; never
report a feed failure as clean. Required build/test jobs install with
`npm ci --no-audit` because auditing has its own workflow. Audit findings and
feed outages must not block local validation, merge, or deployment.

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
