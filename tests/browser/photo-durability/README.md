# Offline photo durability browser regression

This is a library-level Chromium test on the real localhost app origin, not a signed-in camera or real storage-upload test. It stores actual JPEG blobs in IndexedDB and simulates the registration service. It never contacts staff/clients, changes appointments, or sends notifications.

Run while the app is served at localhost:8080:

```sh
mkdir -p /tmp/browser/photo-durability
bun build tests/browser/photo-durability/harness.ts --target browser --format iife --outfile /tmp/browser/photo-durability/harness.js
cp tests/browser/photo-durability/check.py /tmp/browser/photo-durability/check.py
python3 /tmp/browser/photo-durability/check.py
```

Checks: 75+25 different cleaner/appointment images while offline, eight-day-old originals retained, refresh restoration, interrupted/retried mock registrations, stable metadata, no duplicate queue entries, and verified-only local cleanup. Fixtures are deleted on success.

Still needs physical-device/live-account testing: continuous 75-shot camera session, Safari/Android decoding, real network handoffs and upload registration, OS suspension/phone restart, clock-out with pending photos, signed-in administrator thumbnail/status rendering, and Turno confirmation controls.
