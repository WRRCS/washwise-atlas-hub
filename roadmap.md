# Roadmap

## Database efficiency (Jan 2 2027)
- [x] Check latest history (restore point 17b14d2), measure health, query/index plans and temporary work; preserve unrelated work.
- [ ] Apply photo indexes and permission-check optimization — awaiting Leslie's separate production approval.
- [x] Verify app-only removal of redundant unread-count requests and duplicate clock polling, with unchanged update timing; 658 tests and clean safety review.
- [x] Save measured report and provisional Tiny recommendation; Leslie Walker desktop/phone assistance and 16-photo gallery passed, isolated upload/retry checks passed.
- [ ] Post-change production SQL/access/resource benchmarks and administrator Dashboard/new-upload round trip — wait for database approval; real uploads must not trigger unapproved communications.
- [ ] Background-run history deletion — awaiting approval of the exact scope and retention; minute reminder service unchanged.

## Project monitoring fixes (Dec 31 2026)
- [x] Voice caller capture saves the client and lead without the removed customer notes field.
- [x] Leads Needs a Reply badge counts all waiting leads independently of the visible page and filters.

## Opened cleaning readability (Dec 20 2026)
- [x] Re-ran saved four-size cleaning-details checks after compact button changes as Leslie Walker: title/address, notes, tabs, full scrolling and Close/Back pass; 498 unit tests and typecheck pass. No records or permissions changed. Physical devices and publication remain separate.
- [ ] Active arrival/lunch/clock-out visual check: Leslie Walker is clocked out; browser-local clock simulation did not render the active controls. Do not start a real clock just for testing. Verify when Leslie has an authorized active workday; physical-device check still outstanding.
- [x] Saved repeatable cleaning-details browser suite: 1280×800, 890×782, 390×844 and 320×568 pass as Leslie Walker; title/date/address, notes, tabs, wheel scrolling, Close/Back and direct in-progress page checked. Browser-only negative controls reject stretched grid and sticky header; 498 unit tests pass. No real appointment or clock changes.
- [x] Restore normal full-window vertical scrolling, title/address above actions, non-stretched controls and reachable Close in Schedule; keep all cleaning data and permissions unchanged.
- [x] Read-only check as Leslie Walker at 1280×800, 890×782 and 390×844: title, address, notes, Location tab, scrolling and Close pass without horizontal overflow. Physical MacBook/iPhone not tested; awaits publication for wrrcs.com.

## QuickBooks payroll summary (Dec 17 2026)
- [x] Approved weekly Mon–Sun payroll; regular/OT rounded UP once, punches/rates unchanged.
- [x] Shared weekly calculation, separate appointment/drive/other lines, review flags, admin-only summary and CSV/print added.
- [ ] Current-period comparison, signed-in desktop/mobile/print/export and employee access checks; independent safety review.
- [ ] Full tests, final build check and recoverable checkpoint. No publishing or real records changed.

## Invoicing and payments — phase 1 (Dec 15–16 2026)
- [x] Audit with a rolled-back practice run; report in Files: WRRCS_Invoicing_Payment_Audit.docx.
- [x] Mark as Sent (no client contact), Record Payment (full balance only; method, actual date, check no., notes, separate held tip), Paid only when fully covered, automatic "Invoice ready" client phone notice removed, Pacific invoice dates, apartment on lines, per-property invoices when a client does not combine.
- [x] Invoices page (overview cards, search, filters, sortable table, actions menu, payments needing review, completed cleanings with no invoice), draft archive with backup and restore (not run on real drafts).
- [x] Dashboard Ready to Invoice and Monthly Billing in Progress; client Billing preferences; Create similar invoice; Print or save PDF; surcharge exactly 3%, switched off and shown in Business Settings.
- [x] 469 unit tests pass; tests/invoicing-phase1.regression.sql passed and rolled back (no residue, 136 drafts and numbering unchanged, no message queued).
- [x] Dec 17 view-only walkthrough signed in as the existing owner account (one-time session, no saves; zero write requests observed) at 1280px and 390px: invoices list, overview cards, tools menu, row actions, Mark as Sent (incl. custom due date), Record payment, archive dialog (131 drafts / $21,423.15 counted, not run), draft/sent/paid detail, edit, Review & send (email + invoice page), new invoice, dashboard Ready to Invoice / Monthly billing, client billing preferences, tips, weekly tip payroll, surcharge card, client preview and print view all open.
- [ ] Item 13 corrections are saved: phone invoice cards, sticky desktop actions, smaller draft controls, sent-unpaid client balances, print letterhead/payment summary, tips table sizing, singular wording, account-loading labels and website spelling. Remaining: final signed-in visual verification on desktop/mobile and print; historical double-year invoice number remains untouched as a real financial record.
- [x] tests/tips-access-and-distribution.regression.sql updated to the held-tip rule (one unassigned Needs Review tip, nothing auto-split, cleaners see nothing until assigned and released); passed Dec 17 and rolled back with no residue.
- [x] Practice Mode implemented and browser-tested as the existing owner: switch, hidden identity, banner, simulated email and card payment, reset and exit; practice-only sample business provisioned, real financial fingerprint and permissions unchanged. Checkpoints saved. Safety review covered 39 files; manager permission-copy/reset gap fixed by 0098 and rollback regression passed; external AI also blocked.
- [ ] Automatic credit-only 3% card fee: Dec 17 Stripe TEST-mode trial through the existing connection passed (card type read before charging for credit/debit/prepaid/Amex; 3% only on credit, $0 otherwise; waive; recalculation when the card changes; Stripe fee and net readable per payment; six test payments tagged FEASIBILITY TEST, no invoice touched). Blocker: this needs a card form other than the standard hosted checkout the project's payments are built on — Leslie's decision; nothing enabled. Needs the pay page moved from the hosted checkout form to a card form that reads card type before charging, 30-day card-network notice, and a proven test payment. Waits on her go-ahead.
- [x] Preview sign-in: works as a one-time session for the existing owner account (info@…); request again each turn that needs signed-in checks.
- [x] Publish comparison Dec 17: live site is at commit 3d10578 (published Dec 16 05:35 UTC), which already includes every photo change; the only unpublished app changes are the invoicing phase 1 screens (27 files, none in photo, clock, schedule, payroll or sign-in code).
- [ ] Later phase, waiting on Leslie: invoice texting / email-and-text, receipts, reminders and overdue follow-up, credit-only surcharge (needs a proven card payment), Stripe fee tracking, partial payments (currently refused by her rule).

## Photo reliability Phase 2
- [x] Automatic keep-screen-awake while uploading, compact indicator, Send All Now, clock-out reminder, self-recovering shrinking (target 0.5–1 MB), measured-speed pacing, today's-photos-first with no starvation.
- [x] Dashboard "Photo Uploads Needing Attention" with per-cleaner diagnostics and appointment links; consolidated owner/manager phone alerts (Leslie chose phone alert + dashboard, no email).
- [x] 446 unit tests; rolled-back database alert/access check; Chromium simulation of 25/75/150/300 photos and ~800 MB with weak signal, Wi-Fi switch, outage, frozen uploads, failed shrinking, sign-in interruption, wake-lock grant/refusal/absence, app restart, several cleanings and two cleaners on one cleaning.
- [ ] Signed-in screens (employee indicator, Send All Now tap, clock-out note, dashboard section with real reports) not clicked through: preview sign-in for a test account is unavailable. Physical iPhone/Android: wake lock in the installed app, real memory limits while shrinking 12 MP photos, real cellular handoff, behaviour when the phone locks.

## Current photo reliability and Google Photos requests
- [x] Audited camera, compression, IndexedDB/outbox, upload registration, transformed/signed previews, foreground retries and PWA configuration. Fixed save-before-upload, seven-day expiry, retry backoff, per-phone concurrency, camera frame readiness, image validation, URL recovery and queue/account cleanup.
- [x] Added compact employee status, per-cleaner last-known admin summaries and private duplicate-safe 30-minute unresolved-photo pushes; no clock/timesheet/drive calculations changed and no live messages sent.
- [x] 410 unit tests pass. Browser library harness: 75+25 real IndexedDB image blobs retained offline/eight days/across refresh; simulated interrupted registrations retry without duplicates or cross-cleaner changes. Transactional live access/duplicate-notice regression passed; fixtures, notices and temporary manager role rolled back. Production build generated dist/client/sw.js with correct paths.
- [ ] Signed-in live capture/gallery/status/manual Turno controls and true 75-shot camera sequence — blocked by preview sign-in helper: requesting account has no match; temporary test-account creation returns HTTP 500. Physical iPhone/Android, cellular-switch, OS-close/restart and actual clock-out-with-pending tests remain unverified; do not mark the full reliability issue resolved.
- [x] Matched existing Airstream/Beach Bum/Fern/Petticote properties, enabled only those four property flags; added editable property flag, independent manual Turno confirmation with person/time/photo-set and new-image review, plus Google setup instructions in Integrations.
- [ ] Secure shared-business Google Photos OAuth and durable album/media transfer, incremental selection and concurrent duplicate-safe retry — blocked: Leslie has no Google Cloud project and no authorized Google Photos connector. No Send button, placeholder success, paid worker or real upload added.
- [ ] Real Google upload/batch/retry and iPhone/Mac/Windows verification — waits on Google project/OAuth authorization and approved test photos. Existing personal-library access is restricted; WRRCS-created albums are supported.

## Direct photo transfer to Turno
- [x] Inspect existing integration, configured access, linked jobs and official External API v2 documentation: current integration is inbound reservation-only, no Turno API credentials configured, zero Turno-linked jobs; published documentation exposes image reads but no individual-photo upload endpoint.
- [ ] Implement direct admin-only selected-photo transfer with durable progress and duplicate-safe retries — blocked pending Turno's documented upload endpoint, account authorization, completed-turnover/checklist rules, and reliable project/property identifiers. Do not substitute downloads, ZIPs or gallery links.
- [ ] Verify 50–75 individual images on an authorized test turnover, partial failure/retry and unchanged status — blocked on the same Turno access and a designated test turnover.

- [x] Masha Nov 30 clock-out denied: active confirmed account had no user_roles row. Restored employee role only; atomic clock-out/visit closure verified under her identity in a rolled-back regression, and phone-sized signed-in My Jobs shows the original open clock and controls. No hours altered or messages sent; shared production data fix is live immediately.

- [x] Fix "Apply to employees" reminder-settings save error (no unique match). Verified upsert twice.
- [x] Team schedule reminders by text built (employees only, published cleanings, 30-min lateness cutoff); settings changes rebuild upcoming reminders. Tests pass, DB checks rolled back.
- [x] Business texting number (360) 685-1260 saved in app settings; it is on the connected Twilio account (SMS-capable).
- [ ] Carrier registration (A2P 10DLC) — confirmed missing: test text to owner phone (ending 9221) blocked by carrier, error 30034. Leslie registers in Twilio Console; retest after approval.
- [ ] Incoming text replies into the app — needs Twilio Auth Token + number's incoming-message link; awaiting Leslie.
- [x] Client portal reminder-choices save error fixed; saving twice verified (rolled back).

- [x] End the Dalton/Barbra reminder pilot; clock-in/arrival reminders now on for all current employees (7), push channel, same stages and limits. Verified settings screen signed in as owner; 35 reminder tests pass. Real-phone receipt not observed; goes live on publish.

- [x] Job pop-up: top address opens directions; Copy/Complete/Delete icons replace the repeated name; nothing remains below Save times. Verified signed in as Zoe at 1280px and 890px, including Copy closing the pop-up; 21 schedule/location tests pass, build OK. No real cleaning changes or messages; preview only.

- [x] New-hire cleaner training in English and Ukrainian: in-app Training page (menu item, language switch, download/print) plus two printable PDFs with sample-data phone screenshots. Captured from a temporary practice workspace that was deleted afterward; real data untouched. Fixed the Leaving photo dialog being cut off on narrow phones.

- [x] Fix existing draft saves to notify the parent and exit editing; accept the boolean send flag and consume it after opening confirmation so repeat attempts work. Eleven invoice tests pass; build OK. No emails sent.
- [ ] Signed-in existing-draft browser save/confirmation check — blocked: requesting-user session mint found no matching account, and browser redirects to sign-in. Changes remain preview-only.

- [x] Prepare Dalton/Barbra-only reminder pilot: manager participant selection, backend enforcement, delivery locked off, staged clock/arrival rules, banner, per-device readiness, separate push/offline scopes, authenticated registration checks, account-change cleanup and separate Outlook fallback. No notification attempts created; no SMS added; unrelated queues preserved.
- [x] Thirty-three no-send reminder/registration tests pass; signed in as Dalton and Barbra, clock and device recheck controls render with no runtime errors and employee pilot-management controls absent. Latest build OK.
- [x] Pilot superseded by full rollout (Leslie, Nov 22).

- [ ] Prepare Outlook owner/admin photo-batch and work-session clock alerts, separate recipient/enable controls, confirmation gate, saved-event deduplication and honest provider-status logs. Preserve existing email routing and client hold.
- [ ] Confirm sender/test recipient, verify deployed delivery, then activate only explicitly confirmed notification types — awaiting Leslie's confirmation and publication.

- [x] Unified admin timesheet correction dialog edits every attendance row (including no visit), missing work/drive/lunch/arrival intervals and same-record association; explicit employee/occurrence attendance overrides and append-only original/corrected values, editor/time/reason. Atomic employee lock, stale-original rejection, overlap/coverage validation, tenant/manager enforcement; no shared job status or clock notification actions. Overnight visits and pay reports clip duration only.
- [x] Signed-in Zoe with temporary 2020 appointment: confirmed no-show with no hours, corrected to worked with punches, added 30m lunch and drive (8h paid), changed lunch to45m/drive zero (7h15 paid), removed lunch (8h paid), saved missing-out status then corrected punches, added unscheduled 1h work and associated same ID. Refresh persisted values; report 8h matched before extra unscheduled work; six appointment audits and unchanged scheduled status verified. Twenty-one unit tests pass, build OK. Test-only records/alerts/history removed; no emails or staff messages sent. Preview app changes not published. Live employee denial, concurrent submissions and overnight browser correction not exercised; permissions/overnight regression tests passed.

- [x] Persist property-specific types in existing property records; shared atomic insert trigger snapshots all new appointments including copies/extensions. Both scheduling forms reuse saved types, prompt for missing types and discard stale property drafts. Existing property editor retained; no historical backfill or cascade.
- [x] Signed-in Zoe: created temporary Home=Residence / Office=Office appointments, refreshed and switched properties with correct defaults, changed Office to Commercial without rewriting saved Office appointment, verified calendar defaults and 31 recurring Commercial snapshots. Seven focused tests pass; build OK. Removed temporary client/properties/appointments/queued test-only alerts. No emails or staff messages sent. App changes are not published.

- [x] Final targeted width correction: desktop admin tracks now 160px employee + seven minmax(0,1fr) days, no row minimum at >=1280; horizontal card padding 6px→4px, unchanged 14/13/12px fonts. Overflow-aware arrow controls below 1280; sidebar/navigation/DnD/data unchanged.
- [x] Signed-in Zoe, eight employees/49 appointment cards at 100% zoom: 1280/1366/1440, expanded/collapsed, no horizontal overflow or card-driven expansion, aligned rows. Sunday right edges 1256/1342/1416 match visible container edges in both states. Native same-cell drag/drop payload passed without data mutation; 820px arrows reach Sunday and return. Five relevant unit tests passed; build OK and no runtime errors. Published baseline at wrrcs.com also fits 1280 expanded (1024px container, Sunday edge 1256); new correction not published. Cross-date/reassignment not performed on real appointments.

- [x] Keep gallery header/actions visible with independently scrolling previews and generated-link actions; group by uploader ID and preserve share/download services.
- [x] Compact admin desktop navigation and weekly schedule using shared layout standards; root font restored to 16px, admin sidebar 208px, times 15px, names 14px, addresses 13px. Employee mobile unchanged; shared dialogs have bounded scrolling/sticky actions.
- [x] Signed-in Zoe: 19-photo create/copy/email draft/incognito individual image/19-image ZIP/revoke passed. Large gallery (66 selected): footer visible at laptop/125%-equivalent/mobile; link/copy/email draft/public download/55 valid-image ZIP/revoke passed. Nineteen unit tests pass, preview build OK. Email draft only, no emails sent. Native same-cell drag/drop exercised without mutating schedule; new-job footer visible at all sizes.
- [ ] Full large-gallery completeness verification — blocked: existing photos intermittently fail to load/sign; public gallery omits unavailable images (55 of 66 during final test). No original photo data/storage altered. Actual cross-date/reassignment drag not performed on live records; true browser 125% tested via equivalent CSS viewport, not browser zoom. Not published.

- [x] Restored one-image selected/all downloads and per-card Download; verified actual PNG and multi-photo flat ZIP downloads with isolated browser samples. Bulk ZIP finding contradicts the later preference and is false positive.
- [x] Preserved original overnight clock timestamps and null open ends; daily/weekly paid/lunch totals and daily export durations use separate day bounds. All 26 focused tests pass; preview build OK.
- [ ] Signed-in real-appointment and overnight timesheet checks for this monitoring fix — blocked: no requesting-user login session or matching account; no real records modified. Changes are not published in this turn.

- [x] Hardened all database inserts against missing/mismatched tenant, occurrence, uploader and assignment; capture-time assignment is encoded in storage paths and stale reassignment uploads rejected. Registration checks successful stored images. Immutable identity survives reassignment; photo shares/invoice reads enforce related jobs/clients.
- [x] Isolated two-employee tenant: NEW uploads A=2/B=0 then B=1/A=2, refresh, previews, unique correct ZIP contents and empty next occurrence passed. Backend tests rejected missing uploader, other occurrence/cleaner/assignment, ownership transfer and stale assignment; old ownership remained unchanged. Twenty-five unit tests plus two persistent browser regression tests passed (sandbox browser executable fallback).
- [x] Requested deployment and verified wrrcs.com with both synthetic employee logins: counts, loaded previews, refresh, actual ZIP images and initially empty next occurrence. Repeated NEW uploads on published app A=2/B=0 then B=1/A=2. Isolated test-only queued alerts had no real recipients or devices; no real staff/client messages sent.

- [x] Identified lost schedule cleaner context: Romeo's row opened shared galleries. Preserve clicked cleaner, explicit combined review, authenticated viewer/occurrence/cleaner cache and mounted state, immutable upload assignment identity, capture login checks, realtime publication plus refresh fallback. BBWSD's 44 photos are recorded under Dalton; no independent legacy storage owner exists, so retain review flags and do not reassign originals.
- [x] Verified signed in as Zoe: Romeo BBWSD row shows zero images, Dalton row shows 44, actual ZIP contains 44 valid Dalton-only images. Signed in as Dalton: same 44 after reload on desktop and phone. Twenty unit tests pass; source photo count unchanged.
- [x] New two-account uploads verified using synthetic employees without needing Romeo app access or real-staff sends; published and preview flows passed. Actual same-browser account-switch during an in-flight upload and real-device push delivery remain unverified.

- [x] Prominent My clock above employee appointment content, independent of empty schedules; admin timesheet self-clock removed while review/correction/association tools remain. Entries labeled Unscheduled work.
- [x] Verified as Leslie Walker (employee, no appointments today): described clock-in, duplicate rejection, explicit lunch persisted across reload, resume, clock-out, employee/admin read-back. Admin corrected the same three records; both views show 7.50 paid hours and 0.50 unpaid lunch. Desktop/mobile checked; six total tests pass; no notifications sent.

- [x] Fixed page-local employee-ID expansion: collapsed on entry/return, independent toggles, unmounted collapsed supplies and isolated controls. Verified signed in as Zoe on desktop/mobile: inspect, save unchanged supplies, refresh without reopening another employee, full collapse and return reset; no duplicate sections or page errors. Three tests pass.

- [x] Removed verified text/source-PDF duplication without deleting files; preserve unknown or visual-only attachment instructions and deduplicate repeated attachment identities. Signed-in Fern displays the readable SOP and acknowledgment once on desktop/mobile; BBWSD document-only SOP renders one five-page preview on both. Per-cleaner/occurrence confirmations replace shared progress; save/reload and cleanup verified. Twelve tests pass.

- [x] Added opt-in per-cleaner clock-in/arrival timing in Notifications, configured push only, direct existing-action links, live eligibility checks and unique/atomic delivery claims. Existing arrival also clocks in when needed; scheduled clock-in already records arrival. No workflow replaced.
- [x] Verified settings save/reload as Barbra with sends disabled; simulated test accounts cover lunch, active work, saved arrival, cancellation, completion, reassignment, rescheduling, Pacific DST and concurrent duplicate prevention. No real notifications created or sent; actual new-reminder device receipt intentionally unverified.

- [x] Add explicit unpaid lunch, described unscheduled work and exclusive active timers; database mutations restricted to authenticated atomic actions.
- [x] Add admin lunch correction, same-record job association and separate daily/weekly paid/lunch totals; payroll and productivity include unassigned work.
- [x] Verify full flow signed in as Barbra and Zoe, persisted lunch across refresh, duplicate-start prevention and cleaner correction denial. Admin correction verified 7h30 paid/30m lunch → 7h15 paid/45m lunch; job association preserved record IDs. Controlled rows removed, no notifications sent; five total tests pass.

- [x] Explained the sample's nonexistent appointment link; signed-in Zoe verification confirms a real appointment opens directly to Photos, and signed-out links preserve the destination through sign-in. No additional emails sent.

- [x] Added grouped owner/admin photo-upload emails, single server-validated recipient, protected settings and delivery history, selected property attribution, whole slow-batch grouping, stable provider keys and durable duplicate claims. Defaults off until an owner selects a recipient and enables.
- [x] Controlled sample accepted twice with the same key produced one managed sent event; Leslie confirmed receipt at info@washrinserepeatcleaning.com. Local isolated delivery tests verify grouping, attribution, failures and concurrent duplicate prevention. Owner settings save/read verified signed in as Zoe without enabling sends.
- [ ] Verify a new real cleaner upload through email delivery — blocked: real uploads also trigger staff push alerts, which Leslie prohibited during this test. Controlled email and isolated saved-batch tests verified instead.

- [x] Bind new uploads to their authenticated cleaner and occurrence; isolate account caches, flag 1,102 legacy records lacking independent uploader evidence, simplify controls, and deduplicate exports without changing originals. No reliably conflicting legacy storage owners found; no guessed reassignment.
- [x] Verify existing Barbra/Dalton photo separation signed in as each: 48 Barbra images and 17 Dalton images; one valid unique ZIP each, exact two-image selections, individual image downloads, and duplicate-click protection. 17 unit tests pass; all 1,238 originals remain.
- [ ] Verify new uploads from both cleaners end-to-end — blocked: live test uploads would trigger staff notifications; no test sends authorized. Ownership binding tested locally instead.

- [x] Bulk photo download = one flat ZIP (all / this cleaner / selected) with progress and retry of missing photos.
- [x] Verify a real 48-photo appointment ZIP signed in as Barbra.

- [x] Improve existing week-grid, schedule-list and day-queue readability with 15–16px wrapped times and snapshot locations; browser fixtures verify long addresses/unit numbers on desktop/mobile and location tests pass.
- [ ] Verify actual signed-in schedule actions and multi-cleaner appointments — blocked: no active requesting-user session; preview sign-in required. No month schedule view currently exists.

- [x] Add individual, selected, cleaner-only and all-cleaner photo downloads with compatible image files and progress.
- [x] Verify actual fixture image/ZIP downloads, exact selections, cleaner folders, JPEG conversion and phone-sized save controls; seven unit tests pass.
- [x] Verify downloads on an existing two-cleaner appointment; stored photo counts unchanged (Barbra 585, Dalton 653).

- [x] Open saved SOP content directly inside appointments, with inline documents and phone-friendly controls.
- [x] Verify one-tap SOP viewing signed in as Barbra on her Fern appointment: actual four-page saved PDF renders on phone, zoom works, Close returns to the same appointment; seven unit tests pass.

- [x] Preserve appointment-selected addresses across saving, recurring visits, cleaner views and notifications; address tests pass.
- [ ] Verify scheduling-to-cleaner workflow signed in — blocked: requesting user has no matching account/session; preview sign-in required.

- [x] Open shifts row above the schedule dates (unassigned jobs; owners drag/assign, employees can claim)
- [x] Dashboard: today's jobs from the actual schedule (replaces Ongoing / Completed screenshot tabs)
- [x] Arrived / Leaving buttons on each job (per-appointment visit times)
- [x] Timesheet tab: clock in/out + each appointment's arrive/leave, decimal time toggle
- [x] Service Types: remove pricing from the page and choose duration in hours and minutes
- [x] Team tab: screenshot-inspired searchable roster with permitted contact/pay and status
- [x] Tip tracker: overpayment above invoice total split evenly; employees see own tips
- [x] Publish schedule options: notify everyone / affected / no one; client email or text drafts
- [x] Employees page: tidy rows — email and phone in their own columns, phone formatted, actions in a three-dot menu
- [x] Alerts to owners/managers for team messages and job photos (grouped per job)
- [x] Job photos shown in Before / After / Damage / Other sections; no photo count limit
- [x] Arrived = clock in; Clock out replaces Complete/Start job for cleaners; cancel job owner/manager only
- [x] Phone bottom menu shows every option (scrolls)
- [x] Timesheet: owners/managers edit, delete, or clock out time entries
- [x] Team tab shows no wages for anyone (roster column, export and messages view)
- [x] Admin app: Pay rate column on the Employees roster (owners + wage permission only)
- [x] Weekly calendar layout fix + collapsible sidebar (expanded 208px / collapsed 60px, remembered per device, icon tooltips). All 7 days fit at 1280/1366/1440/1920 at 100% zoom, both sidebar states; 125%-zoom equivalent and tablet scroll inside the grid to Sat/Sun. Not published.

## Nov 10 2026 requests
- [x] Employee pay rate editable + persistent per employee; set requested rates
- [x] Timesheet correction reason optional
- [x] Invoice numbers YYYY-NNNN (2026-1001…), year from invoice date; remove prefix/series settings
- [x] Photo type buttons labelled BEFORE / AFTER / DAMAGE (no "Only")
- [x] Combined Masha's duplicate team entries into her sign-in account (name, phone, $23/hr, Cleaner, Nov 11 start); removed the empty extra entry. Confirmed only owners can change pay; Leslie Walker account holds a view-wages permission.

- [x] Short first-day cleaner guide with pictures: separate English and Ukrainian files (one language per file), also on the Training page; full guide already exists
- [x] Owner/manager menu: move Cleaner training directly beneath Team

## Nov 10 2026 — general SOP + Ukrainian
- [x] One shared general home-cleaning SOP (from Leslie's worksheet, simplified, EN + UK) linked to homes with no SOP of their own
- [x] Ukrainian for Ukrainian-language users across the cleaner screens (whole app they can reach)
- [x] Ukrainian text for the Madrona Street SOP steps

## Nov 10 2026 — change cleaners
- [x] Owners/managers can add, remove or swap cleaners on an existing appointment (this visit or this and future repeats)

- [x] Schedule paste/drag onto a cleaner joins the matching existing job ("Added … to …" / "… is already on this job"); separate Duplicate job action creates a new one. Verified as Zoe on Justin Nov 12 (added, then already-on), test undone.
- [x] Merged 20 green duplicate-job groups into one job each (all cleaners kept, reminders moved, no new alerts); yellow groups left as-is per Leslie. Natalie Miller Nov 5 skipped: Dalton's copy gained a timesheet correction after the preview.

- [x] Per-cleaner hours on shared cleanings: editing one cleaner's times or dragging them to another day changes only that cleaner; other day asks separate invoice vs one cleaning; cleaning's overall time only grows, with a red ! alert; clients see only the overall time and get nothing on cleaner changes. Own hours used for reminders, week totals, timesheet scheduled time, cleaner's own schedule. Rollback DB test + browser dialog check passed.
- [ ] Real save of the "Separate cleaning" choice not exercised on live data (would create a real cleaning); recurring series don't copy per-cleaner hours to future visits.
- [x] Clients get no automatic schedule notices; "Send schedule to clients" button on Schedule emails each chosen client their upcoming cleanings (overall time only), skips repeats. Publish is team-only.
- [x] Invoice emails now carry the card payment link (wrrcs.com/pay/<invoice id>); the emailed invoice said "pay via the link in this email" with no link at all. Email template updated in the database, live template render shows the link with no leftover placeholders, four payment-link tests pass, 236 tests total, build OK. Not published.

- [x] Employees see only published cleanings (every published week); owner/manager edits to a published upcoming cleaning hide it until republished; no team alerts/reminders for unpublished cleanings. Verified as Masha: last week 41 cleanings, this week and next week empty with "not published yet" notice.
- [x] Schedule pop-up: Cleaner, Client and Day pickers; shared cleanings ask all cleaners vs only this one (day split still asks invoice choice). Tested on a draft Nov 23 cleaning (move day and back, swap cleaner and back, change client and back) — restored exactly, no alerts created.
- [ ] Leslie to publish the Nov 16–22 week so the team sees tomorrow's cleanings (21 unpublished).

- [x] Archiving a team member now actually ends their access: their sign-in account is blocked (no password, one-tap link or token refresh), their invite is marked revoked, and Restore re-enables them. Owners can't be locked out; roster-only people with no sign-in account archive cleanly. Every navigation re-checks active status and signs an archived person out.
- [x] Five staff-access unit tests pass (319 total); build OK. Signed in as Zoe: archived a throwaway roster-only employee (no error, moved to Archived, then deleted) and archived Romeo Kheo — his account is now blocked until 2036 and his invite reads revoked. Not exercised: a live sign-in attempt by an archived person. Romeo's 3 published cleanings this week and 26 unpublished Chuckanut dates still carry his name and need reassigning. Preview-only, not published.

- [x] Archiving a cleaner takes them off upcoming not-started cleanings and opens a spot on each (partners stay; publish state kept; no notices). Romeo's 26 Chuckanut dates moved. Open shifts row shows shared open spots with Pick up / Remove spot; claims are locked so one spot = one person. 7 open-shift tests pass; owner schedule view checked.
- [ ] Real pick-up tap by a cleaner — not tried, so no real staff got assigned or notified.

## Independent drive-time corrections
- [x] Investigate Ashley Nov 28: raw clock spans Nov 24 2:20pm–Nov 28 2:20pm; inferred midnight-to-arrival gap produces 9h22m, daily paid span 14h20m. Original records unchanged.
- [x] Independent drive/other entry edit, zero, deletion, persistent exclusions and audit; shared totals/report path. Transactional regression fixtures passed and rolled back; 383 unit tests passed.
- [ ] Verify admin-screen edit/delete/refresh — blocked: requester session has no match and temporary test-user creation fails. Controls are not published.
- [x] Correct Ashley’s November 24 clock: first paid start now 9:21am, original 2:13–2:20pm unpaid lunch retained, mistaken resumed multi-day clock zeroed at 2:20pm. All November 24/28 visits untouched; two system-applied owner-request audits retain exact before/after records. November 28 retains 298.0358 recorded on-site minutes with no multi-day clock. Reports share the recorded-visit fallback; all 383 unit tests pass.

## Airstream SOP
- [x] Added Sean & Staci Ryan’s active Airstream Turnover SOP to the library with eight readable English/Ukrainian sections and linked it to the existing Airstream property at 7567 Morrison. Verified the property link, service type, step count and translations; cleaner-facing text contains no laundry dollar amounts and the price-bearing source PDF was not attached.

## Admin-only tips, weekly tip payroll report, sales tax settings (Dec 15)
- [x] Audit of current tip and tax behaviour delivered in chat; nothing changed.
- [x] Build private admin payment tips with explicit employee release, recorded-work eligibility, owner/manager exclusion, Needs Review/Pending Payroll/Paid, whole-distribution corrections, weekly payroll report/export, duplicate protection and per-service tax settings. Existing 18 manual cash tips remain paid, visible and $419.86 total; historical invoice tax remains 0. Full 450-test suite, focused lint/build and rolled-back database privacy/split/correction checks pass.
- [ ] Signed-in desktop/mobile click-through of Tip tracker release, distribution correction, weekly payroll paid/export and Service Types tax switch — blocked: requesting-user session has no matching account and temporary test-user creation returns auth HTTP 500. No real tips, payments, tax settings or messages were changed by tests.

## Official invoicing start date and historical invoices (Dec 16)
- [x] Start date setting in Business Settings (owner only) with a review of counts and totals; historical flag on earlier invoices; automatic invoices paused while no date is chosen; historical invoices left out of overview, dashboard, client balances, reports, client portal and assistant; "Before start date" review tab; backup download and one-time archive of historical drafts; earlier cleanings blocked from new invoices. Rolled-back database test and 472 unit tests pass.
- [ ] Leslie to confirm the start date, then set it, download the backup and run the clean-up herself (or ask for it). Not done: no date set, nothing flagged or archived.
- [ ] Signed-in click-through of the new Business Settings card and Invoices notices — not done this turn.
- [x] Practice Mode built independently of the blank real invoicing start date.

## Financial access lock-down (Dec 18)
- [x] Financial information limited to owners and managers an owner specifically authorizes (new "Financial access" switch, off by default); payroll and other people's wages limited to owners and managers with wage access. Enforced in database rules, server checks and screens. Rolled-back database check (cleaner, unauthorized manager, authorized manager, owner) passed; Leslie Walker verified refused everywhere; owner unaffected.
- [x] Item 13 visual checks done as owner: invoice list desktop/phone, draft on phone, client outstanding, tips table, printed invoice letterhead and paid/balance summary.
- [ ] Not exercised with a real manager account (none exists); job prices on cleanings remain visible to managers (separate existing "job pricing" setting).

## Cancellation notices wait for Publish (Dec 29 2026)
- [x] Replaced the immediate cleaner-text prompt with cancellation vs schedule modification; modifications stay silent and closing the prompt aborts the action.
- [x] Approved cancellation texts are queued and sent only from Publish, including when no new shifts need publishing; Publish shows the waiting count.
- [x] 515 automated tests pass, including the new cancellation rules; no real cancellation texts sent and the live waiting-notice table is empty.
- [ ] Signed-in owner dialog click-through remains unchecked: the owner preview session was unavailable, so no real cleaning was canceled for a visual test.

## Employee Caddy Supplies permissions (Dec 29 2026)
- [x] Employee screen/server actions restricted to own existing remaining levels; administrator management and English/Ukrainian preserved.
- [x] Lovable Cloud insert/delete restrictions and field allowlist verified with rollback-only isolated fixtures; real inventory fingerprints unchanged.
- [x] 534 automated tests pass; clean independent security review; Leslie Walker desktop/mobile view checked. No real supply writes, notification sends, role changes or publishing. Owner management exercised on isolated database fixtures and mocked server actions; physical phones and live owner screen not checked.

## Individual SOP checklists + permanent history (Dec 29 2026)
- [x] Personal checklist per assigned cleaner, 5-minute lock after own Leaving, Leaving reminder (EN/UK), phone-saved ticks, permanent timestamped history, admin per-cleaner view. Fictional Practice-cleaner database test (tests/sop-checklists.regression.sql, fully rolled back), 543 unit tests and a view-only Leslie Walker phone check pass.
- [ ] Not verified: owner's per-cleaner view on screen (no owner preview sign-in), real phone offline tick, the Leaving reminder tap-through (would record a real Leaving).
- [ ] Not published until Leslie reviews.

## Photo delivery Phase 3 (Dec 29 2026)
- [x] Investigate real reports without employee sign-ins or photo changes.
- [x] Reconcile confirmed IDs in dashboard, appointment and submitted reports; heartbeats refresh unchanged failure reports, restored queues retry immediately; measured bytes suppress stall notices.
- [x] Compact own-photo badge, assistance, Leaving/clock-out/prior-day reminders, EN/UK; existing photo protections preserved.
- [x] Existing private scheduler + employee-wide atomic cap/spacing/freshness/workday checks; confirmed admin controls and separate latest automatic/manual history.
- [x] No-send rule/delivery suite and rollback-only history-access checks; clean safety review; Leslie Walker view-only desktop/mobile + fictional 1/150-photo badge/acknowledgment/five-second success browser checks. No real sends or publishing.
- [ ] Physical-device Leaving/clock-out/push receipt, actual battery APIs and administrator signed-in send confirmation — no real actions authorized; simulated acknowledgment/delivery covered.
- [ ] Physical iPhone/Android signal, battery, suspension and push receipt checks — needs physical devices.

## Urgent administrator dashboard repair
- [x] Repair legacy photo monitor compatibility and isolate dashboard sections.
- [x] Verify 581 tests and desktop/mobile browser cases with fictional reports; no notifications or data changes.
- [x] Existing administrator signed-in walkthrough — authorized info@washrinserepeatcleaning.com, desktop/mobile, real pending/failed reports, all sections, no final runtime/console errors.
- [x] Leave unpublished for Leslie’s review.

## Website migration follow-up (Dec 30 2026)
- [x] Rename Website Integration and replace GoDaddy instructions with gated Cloudflare field mapping; keep endpoint, private token, provider key and behavior unchanged. Read-only owner browser check and build pass.
- [x] Record permanent TurnoverSmart multi-business, business-specific identity/integrations/payments, separation and hybrid/offline requirements in project memory; no full conversion.
- [x] Review Turno evidence, Twilio SMS/MMS receive prerequisites and Stripe webhook event gaps without changes, messages or publishing; completion instructions delivered in chat.
- [ ] Website forwarding activation: waits for coordinated approval of Leads-only intake and removal of queued owner alerts, followed by Cloudflare service changes by the website maintainer. Phase 1 now saves Leads only and queues no email; do not forward until publication and explicit approval.
- [ ] Twilio incoming activation: preparation is complete and alerts held; waits for secure Auth Token, business-specific account/number/connector mapping, real media-access verification, publication approval, then number configuration and authorized delivery testing. Voice remains off.

## Incoming SMS/MMS preparation
- [x] Verified, business-specific, disabled incoming receiver; retry-safe messages and private attachments.
- [x] Show attachments and unknown/ambiguous/employee sender labels in Messages on desktop and phone.
- [x] 611 tests pass, simulated desktop/phone checks pass, rollback-only database identity/privacy tests pass; clean safety review; no real messages, records or publishing.
- [x] Exact URLs and manual setup instructions prepared; secure token, business-specific credential mapping, media-access verification and live activation intentionally wait for approval.

## Outgoing picture messages
- [x] Send text, pictures or both from Messages with preview, confirmation, statuses and safe retry
- [x] Verify with simulated messages on desktop and phone
- [ ] First real picture message after Leslie approves activation

## Website Estimate Phase 1
- [x] Leads-only authenticated intake, retry-safe submission identity and full fields
- [x] Admin-only pipeline, match review, atomic customer conversion and dashboard indicator
- [x] 633 automated tests, rollback-only permission/preservation/conversion checks and simulated desktop/mobile checks; clean safety review.
- [x] Final Cloudflare contract prepared; forwarding, publication and all communications left off.

## Outgoing MMS activation switch (Dec 30 2026)
- [x] Per-business Enable Outgoing MMS switch (off by default), server and database enforced, confirmation + permanent who/when history. Unit, rollback-only database, simulated desktop/phone and direct-request checks pass; review clean. Unpublished; switch left off.

## Website Estimate Phase 2 — customer acknowledgment (Dec 30 2026)
- [x] Approved-wording branded acknowledgment email, per-business details, reply address, switch off by default with approval tick and who/when.
- [x] Sent only for a genuinely new website lead with a valid address; duplicates, earlier/manual leads, other businesses and Practice Mode never emailed; lead kept on failure.
- [x] Lead status (Pending, Sent, Failed, Delivery Unconfirmed, No Email, Disabled) with time, safe administrator retry, daily caps 2 per address / 50 per business.
- [x] 648 tests, rollback-only database checks, simulated desktop/phone checks and email preview; no real email sent, unpublished, switch off.
- [ ] Activation: waits for Leslie's approval of the preview, publication, then turning the switch on and Cloudflare forwarding by the website maintainer.
- [ ] First real acknowledgment (real delivery is untested until Leslie authorizes one send).

- [x] Approved live database fixes applied (migration 0118): two job_photos lookup indexes; jobs/job_employees/job_photos policies evaluate identity helpers once per statement. Visibility fingerprints identical before/after for Leslie Walker, WRRCS owner and practice owner. Background history kept in full (Leslie's decision).
- [ ] Compare peak-day stalls and Disk IO alerts after a representative week before deciding on Mini.
- [ ] Seven-day database comparison on or after Jan 8 2027 against /mnt/documents/database-baseline-2027-01-01.md (only when Leslie asks; view-only).
- [ ] Offered, not built: jobs detail screen still runs its own 60 s clock timer; other 10-30 s screen refreshes unchanged pending Leslie's decision on freshness.
