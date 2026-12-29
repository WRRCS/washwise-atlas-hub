# Administrator dashboard regression checks

Use only the administrator account explicitly named by Leslie. Request its approved session using the browser-testing skill; never create/change roles or send a notification. Copy these scripts to their own `/tmp/browser/dashboard-repair` folder and run `check.py` first, then `scenarios.py`.

The first script walks the actual dashboard at localhost:8080 in desktop and phone layouts, using the real signed-in read data, and records the photo response endpoint. The second intercepts ONLY read responses with fictional reports: missing legacy reminder history, null history, no push subscription, missing/malformed reports, empty queue, and a deliberately invalid activity timestamp. It verifies other sections remain available and restores real responses at the end. Fixture names/IDs never enter the database. The second script resets only that isolated browser's disposable read cache between fixtures; no photo IndexedDB queues or records are touched. No reminders, clock actions, invoices, inventory changes, or Practice Mode actions are triggered.

Expected console errors from the deliberately broken activity fixture are isolated; the final actual dashboard must have no runtime or console errors. Screenshots and captured responses stay under `/tmp` and must not be committed.
