# Issue #537 — Generation configuration

## Design

This step implements Scheduling Setup requirements in sections 3 and 4.1 of `specs/festival-scheduling-spec.md`. It builds on the capacity preview in PR #583 (commit `889e8837`) on `feat/issue-537-generation-configuration`.

- Extend the existing festival-scoped configuration JSON with optional independent accompanist and transition/form gaps. Both default to seven minutes and accept positive whole minutes. The performer transition and adjudicator-day budget remain fixed at 90 seconds and 440 minutes.
- Keep the existing class timing, section limits, instrument requirements and Tuesday/Wednesday exception. Add an optional maximum section count per placement group. The effective default is all sections for Concerto classes and two for other classes. An explicit numeric limit or an all-sections override replaces that default.
- Keep room-day hours and default-hours inheritance. Reservation windows represent inclusive earliest and latest start times for the existing 30-minute lunch and 10-minute breaks. An existing exact reservation supplies a single permitted start. Newly configured flexible full-day lunch windows initially use 11:45–12:30.
- A room-day can explicitly list multiple availability windows, each carrying a stable adjudicator ID and eligible catalog class IDs. The daily room assignment supplies the effective window when no explicit list exists. An empty list closes the room-day to adjudication. Validate references, qualifications, time bounds and room/adjudicator overlaps, and reuse room equipment verification. The day type and lunch/break policy apply to the room-day calendar.
- Continue to use the existing authorized preview and save endpoints with the same expected-revision check. Configuration records remain append-only. Legacy saved records retain their exact stored values and effective defaults. No database migration is required.
- Capacity preview estimates demand with the configured form interval and evaluates the effective resources. For flexible reservations it uses an earliest feasible placement, and for explicit multi-room windows it checks shared adjudicator-day capacity. The report identifies estimates that require exact placement during generation. The existing class finish-date configuration is preserved for capacity planning; `resolveGenerationClassDateWindow` applies the named Wednesday invariant to effective generation settings, including previously saved date overrides.

## Acceptance criteria

- Staff can inspect and edit all new settings in Scheduling Setup, preview their proposal and save it as a new revision.
- Schema and service reject invalid gap and group limits, invalid reservation windows, foreign or unqualified adjudicators/classes, and overlapping adjudicator or room windows.
- Capacity estimates reflect the transition/form setting independently of the accompanist gap and use configured eligible windows and reservations.
- Legacy JSON, inherited room-day hours, exact reservations, qualifications and equipment verification remain compatible. Preview does not persist changes. Both preview and save reject stale revisions.
- Runtime changes are confined to scheduling configuration, preview and their tests. Frozen input capture, the solver, generation runs and draft publication belong to subsequent steps of #537 and #538.

## Verification

- Common configuration and capacity tests: 520 passed, including legacy effective values, gap independence, flexible reservations, eligibility, room-window boundaries and the shared adjudicator-day budget.
- PostgreSQL 16 isolated scheduling API tests: 11 passed with 164 assertions and no skips. Verified JSON persistence, concurrent expected-revision checks, legacy compatibility, and rejection of newly invalid references or impossible reservations.
- Frontend editor interaction tests: 4 passed. Summary tests cover explicit windows, legacy inheritance and the shared daily budget.
- Toolchain, formatting, lint, production build, frontend TypeScript and SQL checks passed. The architecture and file-size ratchet passed.
- Full package suites: Common 520 passed, Backend 1,966 passed (234 database integration cases skipped in the default test environment), Frontend 853 passed and Shopify confirmation 21 passed. The frontend suite passed on rerun with local subprocess permission after the sandbox stopped esbuild. The scheduling-specific database integration cases passed in the isolated PostgreSQL run above.
- The expanded Playwright scenario is discoverable and the local test server built and started. Chromium could not launch because the host lacks `libnspr4.so`, so browser-level execution remains pending.
