# Caddy permission screen regression

Read-only Leslie Walker check. No supply changes, sends, or other employee sign-ins.

Request the authorized session with `lovable auth-session --json --user f680024b-32fc-40ac-9a2d-2bdbb25d1bcd`.
Copy check.py into `/tmp/browser/caddy-permissions/` and run it there with Python so screenshots stay outside the project.
Checks desktop 1280×1800 and phone 390×844, collapsed entry/reload, absence of administrative controls, exactly five level controls per supply, submission button and mobile overflow.
Quantity writes and submission are covered by unit mocks and `tests/caddy-permissions.regression.sql` (rollback-only fixtures), never by changing real supplies or sending test emails.
