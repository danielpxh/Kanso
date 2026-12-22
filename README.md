<div align="center">

<img src="public/favicon.svg" width="64" height="64" alt="Kanso logo" />

# Kanso

**A real-time project board. Plan together, see it move live.**

[![CI](https://github.com/danielpxh/Kanso/actions/workflows/ci.yml/badge.svg)](https://github.com/danielpxh/Kanso/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/Node-22+-3ddc97?logo=nodedotjs&logoColor=white&labelColor=0a0a0b)
![Express](https://img.shields.io/badge/Express-5-ededef?logo=express&logoColor=white&labelColor=0a0a0b)
![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose-3ddc97?logo=mongodb&logoColor=white&labelColor=0a0a0b)
![Socket.IO](https://img.shields.io/badge/Socket.IO-live-ededef?logo=socketdotio&logoColor=white&labelColor=0a0a0b)
![License](https://img.shields.io/badge/license-MIT-a0a0a8?labelColor=0a0a0b)

[**Live demo**](https://project-kanso.up.railway.app) · [Quick start](#quick-start) · [API](#api) · [Deploy](#deploy-on-railway)

<br />

<img src="docs/board-dark.png" alt="Kanso board in dark mode, with four lists of cards and two people online" width="100%" />

</div>

<br />

Kanso is a full-stack board app built with Express, MongoDB and Socket.IO. You sign up, create boards, add lists and cards, and invite teammates. Every change shows up instantly for everyone on the board.

**Try it:** open the [live demo](https://project-kanso.up.railway.app) in two browser windows, signed in as two different people. Move a card in one window and watch it move in the other.

## Screenshots

<p align="center">
  <img src="docs/board-light.png" alt="Light mode with the live activity feed open" width="100%" /><br />
  <sub>Light mode with the live activity feed</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/card-dark.png" alt="Card details dialog" /></td>
    <td width="50%" align="center"><img src="docs/mobile-dark.png" alt="Kanso on a phone" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Card details: priority, assignee, due date, labels</sub></td>
    <td align="center"><sub>On a phone, one list per screen</sub></td>
  </tr>
</table>

## Features

**For users**

- Boards with lists and cards, which you can drag and drop to reorder
- Card details: description, priority, labels, due date and assignee
- Checklists with progress on the card, comments with @mentions, and file uploads with image previews (Cloudinary)
- My Tasks: every card assigned to you across boards, grouped by Overdue, Today, This Week and Later
- Search and filter a board by text, assignee, priority, label and due date
- In-app notifications when someone assigns you, mentions you or adds you to a board
- Board templates (Kanban, Sprint, Bug Tracker, Content Calendar, Hiring, Blank)
- Archive and restore cards and boards
- Keyboard shortcuts: `/` search, `n` new card, arrow keys to move between cards, `?` for the full list
- Share a board by email. Members edit cards. Only the owner manages the board.
- Sign in with email and password, Google, GitHub or company SSO (OpenID Connect)
- Account settings: change your display name and password
- Live updates, a "2 online" presence indicator, and an activity feed
- Carbon-black dark mode by default, with a light mode
- Layout that works from 375px phones to wide desktops

**Under the hood**

| Area | What it does |
| --- | --- |
| REST API | Validates every request with zod and rejects unknown fields. Returns proper status codes: 201, 204, 400, 401, 403, 404, 409. |
| Auth | Hashes passwords with bcrypt (12+ characters with a symbol). Google, GitHub and OIDC SSO use the authorization code flow with PKCE and a signed state cookie. Keeps the JWT in an httpOnly, SameSite=Lax cookie. |
| Authorization | Lets only members see a board, and only the owner edit, share or delete it. Non-members get 404, so board ids don't leak. |
| Database | MongoDB with Mongoose, with indexes on the main queries |
| Real time | Socket.IO rooms per board. Membership is checked before a socket can join. |
| Ordering | Fractional positions, so moving a card writes one document |
| Security | Helmet with a strict CSP, rate limits on sign in, and same-origin checks for writes and sockets |
| Uploads | The browser uploads straight to Cloudinary with a one-time signature from the server. The server checks Cloudinary's signature on the result and builds file URLs itself. |
| Tests | 69 tests with Vitest, Supertest and socket.io-client, run against an in-memory MongoDB |
| CI/CD | GitHub Actions runs lint and tests. Railway builds from the Dockerfile. |

## Tech stack

| Layer | Tools |
| --- | --- |
| Server | Node.js 22, Express 5, Socket.IO 4, zod, jsonwebtoken, bcryptjs, Helmet |
| Database | MongoDB (Atlas in production), Mongoose 9 |
| Client | Plain HTML, CSS and ES modules. No framework and no build step. |
| Testing | Vitest, Supertest, socket.io-client, mongodb-memory-server |
| Tooling | ESLint, GitHub Actions, Docker, Railway |

## Quick start

You need **Node.js 22 or newer**. You don't need Docker or a database install.

```bash
git clone https://github.com/danielpxh/Kanso.git
cd Kanso
npm install
npm run dev
```

Open http://localhost:3000.

With no `MONGODB_URI` set, Kanso starts a local MongoDB for you and keeps the data in `.data/db`. The first start downloads MongoDB, so it takes a minute.

To use your own database, copy `.env.example` to `.env` and fill it in:

```bash
MONGODB_URI=mongodb+srv://USER:PASSWORD@your-cluster.mongodb.net/kanso
JWT_SECRET=at-least-32-random-characters
```

### Demo accounts

With the app running locally, run this in a second terminal:

```bash
npm run seed
```

This adds two accounts and a shared board:

| Email | Password |
| --- | --- |
| `ada@demo.kanso` | `kanso-demo-pass` |
| `grace@demo.kanso` | `kanso-demo-pass` |

Sign in as Ada in one window and as Grace in a private window. The script only talks to localhost.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start and reload on file changes |
| `npm start` | Start the server |
| `npm test` | Run all tests |
| `npm run lint` | Lint server, client and tests |
| `npm run check` | Lint, then test |
| `npm run seed` | Add demo accounts and a board to the local app |

## Deploy on Railway

Railway builds the app from the `Dockerfile`. `railway.json` sets the start command, the `/api/health` check and restart on failure.

**1. Database (MongoDB Atlas, free tier)**

1. Create a free cluster and a database user.
2. Under **Network Access**, allow `0.0.0.0/0`, because Railway's outbound IP can change.
3. Under **Connect > Drivers**, copy the connection string. Add `/kanso` after `.mongodb.net` so the data goes into a database named `kanso`.

**2. App**

1. In Railway, choose **New Project > Deploy from GitHub repo** and pick this repo. Leave **Root Directory** empty.
2. In the service's **Variables**, add:

   | Name | Value |
   | --- | --- |
   | `MONGODB_URI` | Your Atlas connection string |
   | `JWT_SECRET` | 32+ random characters |
   | `PORT` | `3000` |

   Generate a secret with:
   `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`
3. Go to **Settings > Networking > Generate Domain** and enter port `3000`.
4. Open the URL and check `/api/health` returns `{"ok":true}`.

**3. Sign in with Google, GitHub or SSO (optional)**

Each button appears only when its variables are set. First add `APP_URL` with your public URL, for example `https://project-kanso.up.railway.app`, with no slash at the end.

| Provider | Where to create the app | Callback URL | Variables |
| --- | --- | --- | --- |
| Google | Google Cloud Console > APIs & Services > Credentials > OAuth client ID (Web application) | `<APP_URL>/api/auth/google/callback` | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| GitHub | GitHub > Settings > Developer settings > OAuth Apps > New OAuth App | `<APP_URL>/api/auth/github/callback` | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` |
| SSO (OIDC) | Your identity provider, e.g. Okta, Microsoft Entra ID, Auth0 or Keycloak | `<APP_URL>/api/auth/sso/callback` | `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, optional `OIDC_LABEL` |

If someone signs in with a provider using the same verified email as an existing account, both sign-in methods lead to that one account.

**4. File uploads (optional)**

Create a free [Cloudinary](https://cloudinary.com) account. On the dashboard, copy the **API environment variable** and add it as `CLOUDINARY_URL` (it looks like `cloudinary://<key>:<secret>@<cloud name>`). Without it, the Files section is hidden and everything else works.

You can use Railway's own MongoDB instead of Atlas. Add **New > Database > MongoDB** to the project and set `MONGODB_URI` to `${{MongoDB.MONGO_URL}}`.

## API

All routes are under `/api` and use JSON. Unknown fields are rejected.

<details>
<summary><b>Routes</b></summary>

<br />

| Method | Route | Who | Notes |
| --- | --- | --- | --- |
| POST | `/auth/register` | anyone | `{ name, email, password }` → 201 |
| POST | `/auth/login` | anyone | → 200 or 401 |
| POST | `/auth/logout` | anyone | → 204 |
| GET | `/auth/me` | signed in | → 200 or 401 |
| PATCH | `/auth/me` | signed in | `{ name }`, sends `member:updated` to your boards |
| PUT | `/auth/me/password` | signed in | `{ currentPassword?, newPassword }`, current is needed if you have one |
| GET | `/boards` | signed in | Boards you are a member of |
| GET | `/boards/templates` | signed in | Board templates and their lists |
| POST | `/boards` | signed in | `{ title, description?, color?, template? }` → 201, starts with the template's lists |
| GET | `/boards/:id` | member | Board, members, lists and open cards |
| PATCH | `/boards/:id` | owner | `{ title?, description?, color?, archived? }` |
| DELETE | `/boards/:id` | owner | Also deletes lists, cards, comments, files and activity → 204 |
| GET | `/boards/:id/archived` | member | Archived cards |
| GET | `/boards/:id/activity` | member | Latest 50 events |
| POST | `/boards/:id/members` | owner | `{ email }` → 201. 404 if no account, 409 if already a member. |
| DELETE | `/boards/:id/members/:userId` | owner, or the member leaving | → 204 |
| POST | `/boards/:id/lists` | member | `{ title }` → 201 |
| PATCH | `/lists/:id` | member | `{ title?, index? }` |
| DELETE | `/lists/:id` | member | Also deletes its cards → 204 |
| POST | `/lists/:id/cards` | member | `{ title, description?, priority?, labels?, dueDate?, assigneeId? }` → 201 |
| PATCH | `/cards/:id` | member | Any card field, or `{ archived }` |
| POST | `/cards/:id/move` | member | `{ listId, index }` |
| DELETE | `/cards/:id` | member | Also deletes its comments and files → 204 |
| POST | `/cards/:id/checklist` | member | `{ text }` → 201, up to 50 items |
| PATCH | `/cards/:id/checklist/:itemId` | member | `{ text?, done? }` |
| DELETE | `/cards/:id/checklist/:itemId` | member | Removes the item |
| GET | `/cards/:id/comments` | member | Comments, oldest first |
| POST | `/cards/:id/comments` | member | `{ body }` → 201. `@Full Name` notifies that member. |
| DELETE | `/comments/:id` | author or board owner | → 204 |
| POST | `/cards/:id/attachments/sign` | member | `{ filename, resourceType }` → upload URL and signed fields. 503 if uploads are off. |
| POST | `/cards/:id/attachments` | member | Cloudinary's upload result → 201 after its signature is checked. Up to 20 files, 10 MB each. |
| DELETE | `/cards/:id/attachments/:fileId` | member | Also deletes the file from Cloudinary |
| GET | `/me/tasks` | signed in | Open cards assigned to you, soonest due first |
| GET | `/me/notifications` | signed in | Latest 30 and the unread count |
| POST | `/me/notifications/read` | signed in | `{ ids? }`, all when left out |
| GET | `/health` | anyone | 200 when the database is connected |

</details>

<details>
<summary><b>Socket events</b></summary>

<br />

The client connects with its session cookie and sends `board:join` with a board id. The server checks membership before the socket joins the room.

Events sent to the board room: `presence`, `board:updated`, `board:deleted`, `board:refresh`, `member:added`, `member:updated`, `member:removed`, `list:created`, `list:updated`, `list:deleted`, `card:created`, `card:updated`, `card:moved`, `card:deleted`, `comment:created`, `comment:deleted`, `activity:new`.

Each user also has a private room. It receives `boards:changed` when they are invited or removed, or when a board they are on changes, plus `notification:new` and `notification:read`.

</details>

## Project structure

```
src/
  index.js        Starts the server
  server.js       Wires HTTP and Socket.IO together
  app.js          Express app, security middleware, routes
  realtime.js     Socket auth, rooms, presence
  routes/         auth, boards, lists, cards
  services.js     Access checks, positions, activity log
  models.js       Mongoose schemas
  serialize.js    Response shapes (password hashes never leave the server)
public/           Web client (ES modules, no build step)
tests/            Vitest + Supertest + socket.io-client
scripts/seed.js   Demo data for local use
```

## Design decisions

- **One write per move.** Cards and lists store a number `position`. A move takes the midpoint between the new neighbours. If two neighbours get too close, the list is renumbered and clients are told to reload it.
- **The API is the source of truth.** Each REST route that changes data also broadcasts the change to the board's room. Clients apply events by id, so receiving their own change back does nothing.
- **Sessions scripts can't read.** The JWT lives in an httpOnly cookie. SameSite=Lax plus an Origin check on writes and socket handshakes blocks cross-site requests.
- **404, not 403, for strangers.** Someone who isn't on a board can't tell whether it exists.
- **No framework on the client.** About 1,800 lines of plain JavaScript. All text is set with `textContent`, so user input can't inject HTML.

## License

[MIT](LICENSE)
