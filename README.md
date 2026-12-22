# Kanso

**Live demo:** https://YOUR-APP.up.railway.app  &nbsp;·&nbsp; **Demo video:** add a short screen recording here (drag `docs/demo.mp4` into a GitHub issue to get a link)

Kanso is a real-time project board. Sign up, create a board, add lists and cards, and invite teammates. Every change shows up live for everyone on the board. Open two browser windows and watch a card move in both.

Carbon black by default, with a light mode.

## Features

- **REST API** with input validation (zod) and correct status codes (201, 204, 400, 401, 403, 404, 409)
- **Auth** with bcrypt password hashes and a JWT in an httpOnly, SameSite cookie
- **Authorization**: only members can see a board. Only the owner can rename, delete or share it. Members can edit lists and cards.
- **MongoDB with Mongoose**, with indexes for the common queries
- **WebSockets (Socket.IO)** for live cards, lists, members, presence ("3 online") and an activity feed
- **Drag and drop** for cards and lists, with fractional positions so a move updates one document
- **Tests**: Vitest + Supertest + socket.io-client against an in-memory MongoDB
- **Security**: Helmet (CSP), rate limits on sign in, same-origin checks for writes and sockets
- **Deploy** on Railway with the included `railway.json` and `Dockerfile`

## Run it locally

You only need Node.js 22 or newer. No Docker and no database install.

```bash
npm install
npm run dev
```

Open http://localhost:3000. With no `MONGODB_URI` set, Kanso starts a local MongoDB for you (via `mongodb-memory-server`) and keeps the data in `.data/db`. The first start downloads the MongoDB binary, so it takes a minute.

To use your own database, copy `.env.example` to `.env` and set `MONGODB_URI`.

### Demo data

With the app running, open a second terminal and run:

```bash
npm run seed
```

This creates two demo accounts (`ada@demo.kanso` and `grace@demo.kanso`, password `kanso-demo-pass`) and a shared board. Sign in as Ada in one window and as Grace in a private window, then move cards and watch both update. The script only talks to localhost.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start with auto reload on file changes |
| `npm start` | Start the server |
| `npm test` | Run all tests |
| `npm run lint` | Lint server, client and tests |
| `npm run check` | Lint, then test |
| `npm run seed` | Add demo accounts and a board to the running local app |

## API

All routes are under `/api`. Bodies are JSON. Unknown fields are rejected.

| Method | Route | Who | Notes |
| --- | --- | --- | --- |
| POST | `/auth/register` | anyone | `{ name, email, password }` → 201 |
| POST | `/auth/login` | anyone | → 200 or 401 |
| POST | `/auth/logout` | anyone | → 204 |
| GET | `/auth/me` | signed in | → 200 or 401 |
| GET | `/boards` | signed in | Boards you are a member of |
| POST | `/boards` | signed in | `{ title, description?, color? }` → 201, starts with 4 lists |
| GET | `/boards/:id` | member | Board, members, lists and cards |
| PATCH | `/boards/:id` | owner | `{ title?, description?, color? }` |
| DELETE | `/boards/:id` | owner | Deletes lists, cards and activity too → 204 |
| GET | `/boards/:id/activity` | member | Latest 50 events |
| POST | `/boards/:id/members` | owner | `{ email }` → 201, 404 if no account, 409 if already a member |
| DELETE | `/boards/:id/members/:userId` | owner, or the member leaving | → 204 |
| POST | `/boards/:id/lists` | member | `{ title }` → 201 |
| PATCH | `/lists/:id` | member | `{ title?, index? }` |
| DELETE | `/lists/:id` | member | Deletes its cards too → 204 |
| POST | `/lists/:id/cards` | member | `{ title, description?, priority?, labels?, dueDate?, assigneeId? }` → 201 |
| PATCH | `/cards/:id` | member | Any card field |
| POST | `/cards/:id/move` | member | `{ listId, index }` |
| DELETE | `/cards/:id` | member | → 204 |
| GET | `/health` | anyone | 200 when the database is connected |

Non-members get **404** for a board, not 403, so board ids do not leak.

### Socket events

The client connects with its session cookie and sends `board:join` with a board id. The server checks membership before joining the room. Events sent to the room:

`presence`, `board:updated`, `board:deleted`, `board:refresh`, `member:added`, `member:removed`, `list:created`, `list:updated`, `list:deleted`, `card:created`, `card:updated`, `card:moved`, `card:deleted`, `activity:new`.

Each user also has a private room that receives `boards:changed` when they are invited, removed, or a board they are on changes.

## Deploy on Railway

Railway builds the app from the `Dockerfile`. `railway.json` sets the start command, the health check (`/api/health`) and restarts on failure.

1. In Railway, choose **New Project > Deploy from GitHub repo** and pick this repo.
2. In the same project, choose **New > Database > MongoDB**.
3. Open the app service, go to **Variables**, and add:
   - `MONGODB_URI` = `${{MongoDB.MONGO_URL}}` (this links to the database you just added)
   - `JWT_SECRET` = 32+ random characters. Generate one with:
     `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`
4. Go to **Settings > Networking** and click **Generate Domain**.
5. Open that URL and put it at the top of this README.

You do not need to set `PORT` or `NODE_ENV`. Railway sets `PORT`, and the Dockerfile sets `NODE_ENV=production`.

**Using MongoDB Atlas instead:** skip step 2 and set `MONGODB_URI` to your Atlas connection string. In Atlas, allow access from anywhere (`0.0.0.0/0`), because Railway's outbound IP can change.

**Fly.io** can also build from the `Dockerfile`. Set `MONGODB_URI` and `JWT_SECRET` as secrets.

## Project layout

```
src/
  index.js        start the server
  server.js       HTTP + Socket.IO wiring
  app.js          Express app, security middleware, routes
  realtime.js     socket auth, rooms, presence
  routes/         auth, boards (+ members, lists), lists (+ cards), cards
  services.js     access checks, positions, activity log
  models.js       Mongoose schemas
  serialize.js    response shapes (no password hashes ever)
public/           the web client (plain ES modules, no build step)
tests/            Vitest + Supertest + socket.io-client
```

## Design notes

- **Ordering.** Cards and lists store a number `position`. A move picks the midpoint between its new neighbours, so it writes one document. If the gap gets too small, the list is renumbered and clients are told to refresh.
- **Sessions.** The JWT lives in an httpOnly cookie, so page scripts cannot read it. SameSite=Lax plus an Origin check on writes and sockets guards against cross-site requests.
- **Live updates.** The REST route that changes data also broadcasts the change. Clients apply events by id, so their own echo is harmless.
