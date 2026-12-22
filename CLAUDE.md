# Kanso

Real-time project board. Express 5 + Mongoose + Socket.IO. Plain ES module client in `public/` (no build step).

## Commands
- `npm run dev` start locally (auto-starts a local MongoDB in `.data/db` when `MONGODB_URI` is empty)
- `npm test` Vitest + Supertest, each test file uses its own in-memory MongoDB
- `npm run lint` ESLint
- `npm run check` lint + test. Run before saying a task is done.

## Databases
- Local: mongodb-memory-server, safe to wipe (`.data/`).
- Production: MongoDB Atlas or the Railway MongoDB service, via `MONGODB_URI` on Railway. Never run scripts against it without asking.

## Conventions
- Validate every body with a zod `strictObject` in the route file.
- Access checks go through `loadBoard` / `loadList` / `loadCard` in `src/services.js`. Non-members get 404.
- Responses use the shapes in `src/serialize.js` only.
- Any route that changes board data must also broadcast through `req.app.locals.realtime` and log activity.
- Client UI text: short, plain sentences. No em dashes. Check 375px and desktop widths, dark and light.
