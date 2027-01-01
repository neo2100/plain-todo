# Plain Todo

A **PWA plain-text to‑do editor**. Each day is a simple text canvas: type `[ ]` checkbox
tasks, `-` bullet notes, links and `#` section titles. Unfinished tasks automatically roll
over to the next day, and anything you want to remember but not do today goes to the
**Backlog**. Works great on the phone (installable PWA) and on the desktop side‑by‑side.

Repo: https://github.com/neo2100/plain-todo/

---

## Features

- **Plain‑text daily canvas** — tasks, notes, links; each day has a date title; scroll back
  through all previous days.
- **Three views** — rich interactive editor, per‑day plain text, and a **single‑file** view
  that shows *all* days as one big text file (with `=== YYYY-MM-DD ===` day separators).
- **Grouped tasks** — notes / sub‑tasks written under a task belong to it and move with it.
- **Section-end add actions** — the rich editor keeps task, note and section actions available
  at the end of every section, as well as on the focused line.
- **Checkbox cascade** — checking a parent checks its sub‑tasks; a parent auto‑checks when
  all its children are done (unchecking stays independent).
- **Auto carry‑over** — unfinished tasks roll to the next day. Configurable: enable/disable,
  choose whether completed tasks carry too, choose which weekdays to carry onto, and frequency
  (daily / weekly / every N days). Empty date gaps are skipped — opening after a gap carries
  eligible tasks forward from the most recent saved day without creating entries for the missing dates.
- **Backlog** — park tasks (side panel on desktop, drawer on mobile); drag a task in, send it
  back to today, or schedule it on a future date from its context menu.
- **Spaces** — keep separate daily tasks, backlogs, and rollover settings; start a new Space
  from simple task management, shopping list, or project management presets. Preset choices can
  be changed later in Settings. Owners can rename/delete Spaces, manage access, assign Editor
  or Manager roles, and transfer ownership; Managers can share Spaces and manage Editors.
  Share with an existing user immediately, or email a time‑limited invitation link to someone
  who hasn't joined yet.
- **Drag & drop** — reorder within a day, move a task to another day, or drop it on the
  Backlog (mouse + touch).
- **Inline conversion** — start a line with `- `, `# ` or `[] ` to convert it live; select
  multiple lines in the single‑file view and bulk‑convert to Task / Note / Section.
- **Plan future days** via the calendar picker, add tasks directly to those days, and show
  planned days above today when needed. When a planned date becomes today, unfinished tasks
  carry over and merge into matching sections.
- **Add past days** via a calendar picker.
- **Auth** — email/password (JWT) **and** Google sign‑in; each user starts with a private
  Personal Space.
- **Autosave** with an honest status indicator (Saving… / Saved / Retry) — never a false alarm.
- **Light/dark** theme (follows the system by default) and installable PWA (offline shell).
- **Left-to-right / right-to-left layout** — choose the reading direction in Settings; the
  preference is saved in this browser and does not translate interface text.

See [`docs/SHORTCUTS.md`](docs/SHORTCUTS.md) for the keyboard/typing guide (also in‑app via the
`?` button).

---

## Tech stack

| Layer     | Tech |
|-----------|------|
| Frontend  | React 19, Tailwind, shadcn/ui, dnd‑kit, next‑themes, framer‑motion |
| Backend   | FastAPI, Motor (async MongoDB), PyJWT, bcrypt |
| Database  | MongoDB |
| Auth      | JWT (email/password) + Emergent‑managed Google OAuth |

Architecture details: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
Database model & management: [`docs/DATABASE.md`](docs/DATABASE.md).

---

## Run locally (Docker Compose)

```bash
docker compose up --build
```

- Frontend: http://localhost:8080
- Backend API: http://localhost:8001/api
- MongoDB: localhost:27017
- Default admin: `admin@plaintodo.com` / `admin123`

> The compose file sets `COOKIE_SECURE=false` / `COOKIE_SAMESITE=lax` so auth cookies work over
> plain HTTP locally. **In production, serve over HTTPS** and keep the defaults
> (`COOKIE_SECURE=true`, `SameSite=None`). Google OAuth requires an HTTPS origin.

## Run locally (without Docker)

Backend:
```bash
cd backend
pip install --require-hashes -r requirements.lock
# .env: MONGO_URL, DB_NAME, JWT_SECRET, CORS_ORIGINS, FRONTEND_URL, ADMIN_EMAIL, ADMIN_PASSWORD
uvicorn server:app --host 0.0.0.0 --port 8001
```

Frontend:
```bash
cd frontend
yarn install --frozen-lockfile
# .env: REACT_APP_BACKEND_URL=http://localhost:8001
yarn start
```

---

## Environment variables

**Backend** (`backend/.env`)

| Key | Purpose |
|-----|---------|
| `MONGO_URL` | MongoDB connection string |
| `DB_NAME` | Database name |
| `JWT_SECRET` | Secret for signing JWT access tokens |
| `JWT_ACCESS_TOKEN_TTL_SECONDS` | Access-token lifetime in seconds (default `604800`, 7 days; use `2592000` for 30 days) |
| `CORS_ORIGINS` | Comma‑separated allowed origins |
| `FRONTEND_URL` | Frontend origin |
| `REACT_APP_BACKEND_URL` | Backend URL for Google redirect |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Seeded admin account |
| `COOKIE_SECURE` | `true` (default) or `false` for local HTTP |
| `COOKIE_SAMESITE` | `none` (default when secure) / `lax` |
| `GOOGLE_CLIENT_ID` | Google client ID|
| `GOOGLE_CLIENT_SECRET` | Google client secret|
| `SMTP_HOST` / `SMTP_PORT` | SMTP server for Space invitation emails (port defaults to `587`) |
| `SMTP_USERNAME` / `SMTP_PASSWORD` | Optional SMTP authentication |
| `SMTP_FROM_EMAIL` | Sender address for invitation emails |
| `SMTP_USE_TLS` | `true` (default) to use STARTTLS |

Email invitations require `SMTP_HOST` and `SMTP_FROM_EMAIL`; direct sharing with existing
accounts works without SMTP. Invite links expire after 7 days and can only be claimed by
signing in or registering with the invited email address. SMTP is optional at application
startup: attempts to invite an unregistered address return a clear `503` configuration error
when SMTP or `FRONTEND_URL` is missing/invalid, without saving a broken invitation. A failure
from the configured SMTP server returns `502` and the invite can be retried.


**Frontend** (`frontend/.env`)

| Key | Purpose |
|-----|---------|
| `REACT_APP_BACKEND_URL` | Base URL the frontend calls (must expose `/api`) |

---

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md). Licensed under the [MIT License](LICENSE).
