# Phase 3 no-send browser checks

Run `bun tests/browser/photo-phase3/build.ts` to create the isolated fixture bundle under `/tmp/browser/photo-phase3`, then copy `check-fixtures.py` there and run it with Python. It stubs all connected services, uses a fictional cleaner and a fresh browser's IndexedDB, and checks 1/150-photo badge counts, assistance, dismissal, saved-clock acknowledgment, Send All signaling and five-second success. No real photos or clocks are used.

For view-only app checks, request the authorized Leslie Walker session, copy `check-leslie.py` into its own `/tmp/browser/photo-phase3` folder, and run it. The script opens assistance from My Jobs/Schedule on desktop/mobile and dismisses it; it never sends reminders or performs clock actions.

Physical iPhone Safari/home-screen and Android Chrome/installed app: real battery/storage support, OS suspension, cellular handoff, real capture/Leaving/clock-out and push receipt are still required. The isolated fixture's language stub is not proof of the real Ukrainian dictionary; actual strings and push language are covered separately by source/automated checks.
