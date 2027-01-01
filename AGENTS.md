# Project Guidelines

## Architecture

- The frontend is a React app in `frontend/src`; `pages/Board.jsx` owns Space state, API saves, backlog/day transfers, and drag-and-drop.
- Day and backlog entries belong to the currently selected Space. Keep changes scoped to that Space and preserve existing item data when moving entries.
- Daily content is plain text parsed into lines and blocks by `frontend/src/lib/parser.js`. Headings are separate blocks; task blocks include their nested lines. Section-level drag behavior therefore needs to group a heading with all following blocks up to the next heading in `Board.jsx`.
- Backlog data is stored per Space by the FastAPI backend in `backend/server.py`. Additive model fields should have defaults so existing stored records remain compatible.

## Documentation

- For every change to application logic, user-visible behavior, or architecture, update the relevant documentation in the same change. Describe the behavior, important data flow/contracts, and meaningful edge cases; do not document transient implementation details.
- Update `README.md` for user-visible features and `docs/ARCHITECTURE.md` for cross-component logic or architecture changes. Update `docs/DATABASE.md` when persistence schema or collection semantics change.
- Keep documentation consistent with the implementation and existing terminology. Do not create standalone documentation files for individual changes unless requested.

## Validation

- Build the frontend with `npm run build --prefix frontend`.
- Run backend tests from the repository root with `python -m pytest backend/tests` when pytest and the configured pytest-xdist plugin are installed.
- For backend-only syntax changes, `py -3.14 -m py_compile backend/server.py` is a lightweight check.
