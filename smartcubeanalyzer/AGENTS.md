# Working in this repo

## Releasing

**Never bump, commit, push, or deploy without asking the user first.** Wait for
explicit approval each time, even when the work is finished and green.

Bump `APP_VERSION` in `../shared/config/version.ts` by hand before every deploy — it
is shown at the bottom of the page and is how a release is confirmed live. Then
commit, push to `master`, and `npm run deploy` (publishes `build/` to
`gh-pages`, serving https://cuberplus.com/analyzer/).

## Checks

`npm test` (plain jest), `npx tsc --noEmit`, `npx eslint src`, `npm run build`.
`any` and `unknown` are both banned by lint. jest-dom matchers are NOT set up,
so use `getAttribute()` / `textContent`; component tests need a
`/** @jest-environment jsdom */` docblock. `ChartPerformance.test.tsx` enforces
load-time budgets — lower them after a speedup so the gain cannot regress.
