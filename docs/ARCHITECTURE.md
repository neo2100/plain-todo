# Architecture

```
┌────────────┐     /api/*      ┌──────────────┐      Motor       ┌──────────┐
│  React SPA │ ───────────────▶│  FastAPI     │ ───────────────▶ │ MongoDB  │
│ (PWA)      │◀─── httpOnly ───│  (server.py) │◀──────────────── │          │
└────────────┘   cookies       └──────────────┘                  └──────────┘
```

## Frontend (`frontend/src`)
- `pages/Board.jsx` — the app shell: loads the board, owns `days`/`backlog`/`settings`
  state, autosave manager, drag‑and‑drop (`DndContext`) and view switching.
- `pages/Login.jsx`, `pages/AuthCallback.jsx` — auth screens; Google OAuth callback handling.
- `components/DayEditor.jsx` — the rich per‑day editor: parses content into lines, renders
  draggable task **blocks**, handles checkbox cascade, indent, inline conversion and
  move‑to‑backlog. Its add actions remain available on the focused line and also at the end
  of every heading-delimited section; a focused section-ending line renders one action bar.
- `components/FileEditor.jsx` — the single‑file view (all days in one textarea) with
  multi‑line Task/Note/Section conversion.
- `components/BacklogPanel.jsx` — backlog list + drop target; task context actions can schedule
  an item on a future date using the shared calendar.
- `components/Header.jsx` — nav, Space switcher/creation, view toggle, save status, search,
  help, settings, user menu, and the calendar for adding past or future dates.
- `components/SettingsDialog.jsx`, `components/HelpSheet.jsx`.
- `context/AuthContext.jsx` — auth state via `/api/auth/me`.
- `lib/parser.js` — the text model: `parseContent`/`serializeLines`, `parseBlocks`/`groupEnd`
  (task grouping) and `toggleTaskCascade` (checkbox cascade).

### The text model
A day's content is a **plain string**. Each line is one of:
- Task: `[ ] text` / `[x] text`
- Bullet note: `- text`
- Section: `# Title`
- Free text, or blank.
Indentation (2 spaces = 1 level) nests items. A **task group** = a task plus the following
lines until the next task at the same/shallower indent or a heading — this group is the unit
that carries over, archives to the backlog and drags together.

### Day planning and display
Future plans use the existing `days` documents and plain-text content format; there is no
separate planned-task store. The normal board request returns saved days on or after the
requested date, while older days continue to load in pages. In the rich view, `Board.jsx`
shows future days before today and lets the user show or hide that group. The Header calendar
can create or open a day on any date. When scheduling a backlog task, the task and its notes
are moved into the selected future day; if its backlog section has a matching heading there,
the task is appended within that section.

## Backend (`backend/server.py`)
- All endpoints are under `/api`.
- **Auth**: `resolve_user()` accepts either a Google `session_token` (looked up in
  `user_sessions`) or a JWT `access_token`; both delivered as httpOnly cookies (Bearer header
  fallback). `/api/auth/{register,login,logout,me,session}`.
- **Board**: `GET /api/board?date=YYYY-MM-DD` runs carry‑over then returns all days, backlog
  and settings for the requested `space_id`. `GET/POST /api/spaces` lists and creates Spaces;
  `PUT /api/days/{date}`, `PUT /api/backlog`, and `PUT /api/settings` also accept `space_id`.
- **Space access**: days, backlog, and settings are keyed by `space_id`. `space_members`
  grants owner/editor/viewer membership. Owners can add registered users directly or email
  expiring, hashed-token invitations to new users; invitation links are claimed after login or
  registration. Existing user-scoped data is migrated into each user's default Personal Space.
- **Invitations**: configure SMTP with `SMTP_HOST`, `SMTP_FROM_EMAIL`, and optional
  `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_PORT`, and `SMTP_USE_TLS` to send invite emails.
  SMTP is optional at startup; inviting an unknown email without valid settings returns HTTP
  503 before storing an invitation. SMTP delivery failures return HTTP 502 and roll back the
  newly issued invite.
- **Carry‑over** (`maybe_roll_over` + `roll_over`): copies open task groups from saved days
  into `today`, honouring `rollover_enabled`, `carry_weekdays`, and
  `interval_mode`/`interval_days`. If the most recent saved day predates the configured scan
  window, the window extends back to it so empty date gaps do not hide tasks.
  `settings.last_rollover_date` prevents running more than once per day. Carried tasks merge
  into a same-named existing section (case-insensitive, ignoring heading markers) on the target
  day; unmatched sections and unsectioned tasks are appended without removing planned content.
  Existing task-block duplicate detection still applies across the target day's content.

## Auth flows
- **Email/password**: bcrypt hashes; JWT (7‑day) set as `access_token` httpOnly cookie.
- **Google (Emergent)**: frontend redirects to `auth.emergentagent.com`; the returned
  `session_id` is exchanged server‑side for a `session_token` stored in `user_sessions` and
  set as an httpOnly cookie.

## Autosave
The frontend coalesces edits per day (1.2 s debounce), retries once on failure, and reports
`Saving… / Saved / Retry` — so a transient network blip never shows a false "save failed".
The backend day upsert is race‑safe against the concurrent carry‑over write
(`DuplicateKeyError` fallback).
