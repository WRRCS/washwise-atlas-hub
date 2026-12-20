# Cleaning details responsive regression

Runs Python Playwright against the actual app at `http://localhost:8080`, using only a one-time Leslie Walker employee session. No passwords, other employee sign-ins, record edits, clock actions, uploads, messages or permission changes. Missing sign-in or missing/ambiguous appointments fail the suite rather than skipping it.

In the Lovable sandbox, request the authorized session first:

```sh
lovable auth-session --json --user f680024b-32fc-40ac-9a2d-2bdbb25d1bcd
```

Then run:

```sh
bun run test:cleaning-details
```

This copies the script into its own folder under `/tmp/browser/cleaning-details` and runs it there. Python Playwright, Chromium and the sandbox sign-in helper must be available; the dev server must be running. Screenshots stay under `/tmp`, never in the repository. A failing check prints the page's accessibility tree and exits nonzero.

## Coverage

- Desktop 1280×800, MacBook-sized 890×782, phone 390×844 and small phone 320×568.
- Open Leslie's cleaning from Schedule; title, service location and date/time are inside the initial visible window.
- Notes/access, the full service-address directions link and assignment remain reachable inside the bounded window.
- Photos, Location and SOP Checklist tabs can be reached, clicked and display their corresponding panels.
- Actual wheel scrolling reaches the bottom; the header scrolls away rather than trapping the content in a strip.
- No horizontal overflow or window extending outside the screen.
- Close remains clickable after scrolling; Back closes a reopened cleaning.
- An in-progress cleaning's direct page keeps the title above its clock-in control.
- Negative controls temporarily restore the original grid stretching and sticky header in browser memory; the same assertions must reject each defect. Nothing is saved.

## Read-only fixture prerequisites

The default fixture is Leslie Walker's published BBWSD cleaning in the week of November 16, 2026, with notes/access and a complete service address. The direct-page fixture is her existing in-progress cleaning; Leslie must be clocked out for that check. The suite calculates navigation from the currently displayed week, not from a fixed number of Previous clicks. It never switches to another cleaner or changes fixture records to make a test pass.

If these real appointments are moved/deleted or Leslie's clock state changes, select another explicitly authorized fixture rather than weakening the assertions:

```sh
CLEANING_TEST_DATE=2026-11-21 \
CLEANING_TEST_PLACE=BBWSD \
CLEANING_TEST_TITLE='Commercial Clean' \
CLEANING_TEST_ACTIVE_JOB=d575555d-0717-4f9f-b2e7-b99808db4e13 \
bun run test:cleaning-details
```

This is a sandbox-only, signed-in browser suite, separate from Vitest and the existing Node Playwright suite. It does not prove physical iPhone/Safari behavior, active lunch/arrival controls, private PDF rendering or photo upload reliability.