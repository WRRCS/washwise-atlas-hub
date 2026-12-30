# Incoming SMS/MMS preparation checks

Run only with the approved administrator preview session. Copy check.py to its own folder under /tmp/browser before running it. The script discovers RPC identifiers from the app's served module and intercepts messaging reads, mark-as-read, private attachment URLs and sends. Only fictional messages and a locally embedded image are shown. It never clicks Send, writes message records, or contacts Twilio. Desktop and phone checks cover text, multiple attachments, unsupported/failed notices, sender labels, back navigation and memory-only signed URLs. Screenshots stay outside the repository.

The separate tests/sms-incoming.regression.sql exercises only fictional rollback-only fixtures. It does not contact a provider or alter auth accounts; every inserted row is rolled back, including failures.
