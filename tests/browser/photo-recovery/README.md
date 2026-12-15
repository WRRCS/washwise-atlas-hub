# Photo recovery browser regression

Simulated data only (cleaners `sim-cleaner-a/b`), real Chromium IndexedDB and XMLHttpRequest, and a local fake upload
service (`server.py`) that freezes two uploads, drops connections and deduplicates by photo id like the real one.
It never reads or changes real employee photos; the last step sends one deliberately invalid request to the real
storage endpoint to confirm the request format is accepted (nothing can be created).

```sh
mkdir -p /tmp/browser/photo-recovery
bun build tests/browser/photo-recovery/harness.ts --target browser --format iife --outfile /tmp/browser/photo-recovery/harness.js
cp tests/browser/photo-recovery/check.py tests/browser/photo-recovery/server.py /tmp/browser/photo-recovery/
python3 /tmp/browser/photo-recovery/check.py "$VITE_SUPABASE_URL" "$VITE_SUPABASE_PUBLISHABLE_KEY"
```

Covers: 300 photos stored in the previous record format, app update/reopen, expired sign-in, sign-out and back,
two frozen uploads, dropped connections, an outage, an app restart mid-upload, no duplicates, no cross-cleaner
access, slow-but-moving uploads. Not covered: real iPhone memory limits, iOS suspension, real cellular handoffs,
and a real signed-in upload.
