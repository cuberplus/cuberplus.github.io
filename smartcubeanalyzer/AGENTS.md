# Working in this repo

## Releasing

Follow the repository-root `AGENTS.md` release instructions. Analyzer is part of
the integrated CuberPlus app, not a separately published project. Run release
commands from the repository root.

Release only when the user authorizes it. A request to bump, commit, push and
deploy authorizes the whole sequence without repeated approval requests.
Resume an existing release when present; otherwise increment once with
`npm run version:bump`, commit on a `release/<version>/<description>` branch,
and push through the installed full-validation hook. Merge through a protected
PR to `main` using the root owner-review and account-verification rules.

Deployment is automatic after successful `Tests` validation of current `main`,
using its exact build artifact. Never push directly to `main` or `master`,
publish `gh-pages`, or invoke the blocked manual `npm run deploy` command.
Verify the deployed version at https://cuberplus.com/analyzer/.

## Checks

Run root package commands: `npm test`, `npm run typecheck`, `npm run lint`,
and `npm run build`. During development, use focused Analyzer tests through
`npm run test:web -- --runTestsByPath <test-path>`; the pre-push hook still runs
the complete gate, so do not separately repeat `validate` before pushing.

Follow the root typing, diagnostics and test-performance rules. Analyzer
component tests requiring a DOM use a `/** @jest-environment jsdom */` docblock.
The five-second test-file target is advisory and never blocks release; genuine
assertion, typecheck, lint, build and audit failures remain blocking.
Use small test fixtures without modifying the original production/demo CSVs.
