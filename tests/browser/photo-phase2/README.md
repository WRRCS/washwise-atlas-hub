# Photo Phase 2 browser regression

Simulated cleaners and photos only (`sim2-cleaner-a/b`), real Chromium IndexedDB, XMLHttpRequest, canvas shrinking
and Screen Wake Lock, plus a local fake upload service (`server.py`) that can freeze, drop, throttle and go offline.

```sh
mkdir -p /tmp/browser/photo-phase2
bun build tests/browser/photo-phase2/harness.ts --target browser --format iife --outfile /tmp/browser/photo-phase2/harness.js
cp tests/browser/photo-phase2/check.py tests/browser/photo-phase2/server.py /tmp/browser/photo-phase2/
python3 /tmp/browser/photo-phase2/check.py
```

Covers queues of 25/75/150/300 photos (the last about 800 MB over 7 cleanings with a teammate on the same cleaning),
interrupted sign-in, Send All Now retry, frozen uploads, an outage, an app restart, weak signal and a Wi-Fi switch
(measured pace 1 → 3 → 1), today's-photos-first without starvation, shrinking size/orientation, failed shrinking,
and wake lock granted/refused/unsupported. Not covered: real phone memory limits, OS suspension, real cellular
handoffs, the installed home-screen app, and a real signed-in upload.

`tests/photo-upload-alerts.regression.sql` checks the alert rules and access in a transaction that always rolls back.
