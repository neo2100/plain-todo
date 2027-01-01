# Database

Plain Todo uses **MongoDB**, accessed asynchronously via **Motor**. The connection string
and database name come only from environment variables (`MONGO_URL`, `DB_NAME`) — never
hardcoded.

## Connection & lifecycle
- `server.py` creates one `AsyncIOMotorClient(MONGO_URL)` at startup and uses
  `client[DB_NAME]`.
- On **startup** it creates indexes and seeds the admin account.
- On **shutdown** it closes the client.

## Identity and Spaces
Every user has a self-generated `user_id` (e.g. `user_ab12cd34ef56`). App data belongs to a
Space, not directly to a user. Each account gets a private default Personal Space. Mongo's
internal `_id` is excluded from API responses (`{"_id": 0}` projections / explicit field
lists).

`space_members` is a separate membership collection so a Space can later be shared without
moving task data or changing its identity. Membership roles are `owner`, `manager`, and
`editor`; current Spaces are created with an owner membership. Board reads require membership,
and data writes are available to all three roles. Owners can manage Space details, all member
roles, and ownership. Managers can share and manage editors.

## Collections

### `users`
```jsonc
{
  "user_id": "user_ab12cd34ef56",  // primary app id
  "email": "a@b.com",              // unique, lowercased
  "name": "Ada",
  "picture": null,                  // set for Google users
  "password_hash": "$2b$...",      // bcrypt; null for Google‑only users
  "role": "admin",                 // optional
  "created_at": "2026-08-20T..."
}
```

### `user_sessions` (Google OAuth)
```jsonc
{ "user_id": "...", "session_token": "...", "expires_at": "ISO", "created_at": "ISO" }
```

### `spaces`
```jsonc
{
  "space_id": "space_ab12cd34ef56",
  "name": "Personal",
  "owner_id": "user_ab12cd34ef56",
  "is_default": true,
  "template": "task_management",
  "created_at": "ISO"
}
```

### `space_members`
```jsonc
{
  "space_id": "space_ab12cd34ef56",
  "user_id": "user_ab12cd34ef56",
  "role": "owner",                 // owner | manager | editor
  "joined_at": "ISO"
}
```

### `space_invitations`
```jsonc
{
  "space_id": "space_ab12cd34ef56",
  "email": "collaborator@example.com",
  "invited_by": "user_ab12cd34ef56",
  "role": "editor",                // editor | manager
  "token_hash": "sha256-of-random-invite-token",
  "created_at": "ISO",
  "expires_at": "ISO"               // 7 days after creation
}
```

Owners can invite editors or managers; managers can invite editors and manage existing
editors. Existing accounts receive access immediately; invitations for unregistered email
addresses are sent by SMTP and become memberships with the invited role after the invitee
signs in or registers with that same email. New Spaces can use the `task_management`,
`shopping_list`, or `project_management` template.

### `days` — one document per Space per calendar day
```jsonc
{
  "space_id": "space_ab12cd34ef56",
  "user_id": "...",                // Space owner; retained for migration/operations
  "date": "2026-08-20",            // YYYY-MM-DD
  "content": "[ ] task\n  - note\n# Section",  // the plain-text canvas
  "updated_at": "ISO"
}
```

### `backlog` — one document per Space
```jsonc
{
  "space_id": "space_ab12cd34ef56",
  "user_id": "...",
  "items": [ { "id": "abc123", "text": "Task", "done": false, "notes": "  - a note" } ],
  "updated_at": "ISO"
}
```

### `settings` — one document per Space
```jsonc
{
  "space_id": "space_ab12cd34ef56",
  "user_id": "...",
  "rollover_enabled": true,
  "carry_weekdays": [0,1,2,3,4,5,6],   // 0=Mon .. 6=Sun
  "interval_mode": "daily",             // daily | weekly | custom
  "interval_days": 1,
  "last_rollover_date": "2026-08-20"   // guards once-per-day carry-over
}
```

## Indexes (created on startup)
| Collection | Index | Type |
|------------|-------|------|
| `users` | `email` | unique |
| `users` | `user_id` | standard |
| `user_sessions` | `session_token` | standard |
| `spaces` | `space_id` | unique |
| `spaces` | default `(owner_id)` | unique, partial |
| `space_members` | `(space_id, user_id)` | unique |
| `space_members` | `user_id` | standard |
| `space_invitations` | `token_hash` | unique |
| `space_invitations` | `(space_id, email)` | unique |
| `days` | `(space_id, date)` | unique |
| `backlog` | `space_id` | unique |
| `settings` | `space_id` | unique |

The `days` unique index guarantees one document per day per Space. Startup creates default
Personal Spaces for existing users and assigns their legacy user-scoped days, backlog, and
settings to that Space before installing the new indexes. Because carry-over may upsert *today*
at the same time the client saves it, `save_day` and `run_rollover` share a
race‑safe `_upsert_day` helper that falls back to a plain update on `DuplicateKeyError`.

## Datetimes
All timestamps are timezone‑aware UTC (`datetime.now(timezone.utc)`), stored as ISO strings.

## Backups / operations
- Back up with `mongodump --uri "$MONGO_URL" --db "$DB_NAME"`; restore with `mongorestore`.
- In Docker Compose, data persists in the `mongo_data` named volume.
- Task data is Space-scoped by `space_id`; membership lookups are user-scoped by `user_id`.
  These IDs are the natural partition dimensions if the app ever needs to scale horizontally.
