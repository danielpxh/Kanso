# Changelog

All notable changes to Kanso are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- Buttons, headings, labels and status badges use Title Case, for example "Save Changes" and "Not Set Up". Badges no longer show in all caps. New boards start with an "In Progress" list.
- Tab title is now just "Kanso", and the logo text uses a capital K.
- README redesigned: header with badges, real screenshots (dark, light, card dialog, phone), feature and stack tables, and step-by-step Railway + MongoDB Atlas deploy.
- Use the named `rateLimit` export from express-rate-limit (removes a deprecation warning).
- New passwords must be at least 12 characters and include a symbol. Existing passwords keep working.
- Startup logs now say clearly when a setting is missing or MongoDB cannot be reached, and the database connection gives up after 15 seconds instead of 30.

### Fixed

- Error messages inside dialogs now show in red instead of grey.
- Browsers now check for new app files on every visit, so updates (like the "Kanso" name) show up right away instead of after an hour.

### Added

- My Tasks: one page with every open card assigned to you, across all boards, grouped by due date. Each task links straight to its card.
- Board search and filters by text, assignee, priority, label and due date.
- Checklists on cards, with progress shown on the card.
- Comments on cards. Type @ to mention a board member.
- Notifications for assignments, @mentions and board invites, with a bell in the sidebar. They arrive live.
- Board templates: Simple Kanban, Sprint, Bug Tracker, Content Calendar, Hiring and Blank.
- Archive cards and boards, and restore them later.
- File uploads on cards through Cloudinary, with image previews. Set `CLOUDINARY_URL` to turn it on.
- Keyboard shortcuts: `/` search, `n` new card, arrow keys and Enter to open cards, `g` then `h` or `t` to switch pages, `?` for help.
- Sign in with Google, GitHub or any OpenID Connect SSO provider. Uses the authorization code flow with PKCE. Each button shows up only when its client id and secret are set. A provider account links to an existing account with the same verified email.
- Show or hide the password while typing.
- Account settings: click your name in the sidebar to change your display name (others see it live), change your password, or add one if you signed up with Google, GitHub or SSO. It also shows which sign-in methods are connected.
- MIT `LICENSE` file.
- Screenshots in `docs/`.

## [1.0.1] - 2026-12-22

### Changed

- Deploy target moved from Render to Railway. Railway builds from the `Dockerfile`.
- README deploy steps now cover Railway with its MongoDB service, or MongoDB Atlas.

### Added

- `railway.json` with the start command, a `/api/health` health check and restart on failure.

### Removed

- `render.yaml` (Render blueprint).

## [1.0.0] - 2026-12-22

First release.

### Added

- Accounts: sign up, sign in and sign out. Passwords are hashed with bcrypt. Sessions use a JWT in an httpOnly, SameSite=Lax cookie.
- Boards with a title, description and color. New boards start with Backlog, In progress, Review and Done lists.
- Lists and cards with create, rename, reorder and delete.
- Card details: description, priority, labels, due date and assignee.
- Drag and drop for cards and lists. Moves save one record using fractional positions.
- Sharing: owners invite people by email and can remove them. Members can leave.
- Permissions: only members can see a board. Only the owner can edit, share or delete it. Non-members get 404.
- Live updates over Socket.IO for cards, lists, members and board changes.
- Presence indicator showing who is on the board now.
- Activity feed with the latest 50 events per board.
- Overview page with board tiles and totals.
- Dark (carbon black) theme by default, plus a light mode. Layout works from 375px phones to desktop.
- Security: Helmet with a strict CSP, rate limits on sign in and the API, and same-origin checks for writes and sockets.
- Health check at `/api/health`.
- Local development with no setup: a MongoDB starts automatically when `MONGODB_URI` is empty.
- `npm run seed` adds two demo accounts and a shared board to a local app.
- Tests with Vitest, Supertest and socket.io-client against an in-memory MongoDB (31 tests).
- Deploy files: Render blueprint, Dockerfile and GitHub Actions CI.

[Unreleased]: https://github.com/danielpxh/Kanso/compare/v1.0.1...HEAD
[1.0.1]: https://github.com/danielpxh/Kanso/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/danielpxh/Kanso/releases/tag/v1.0.0
