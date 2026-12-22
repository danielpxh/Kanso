// Creates two demo accounts and a shared board through the running app's API.
// Usage: start the app (npm run dev), then run: npm run seed
// Only talks to localhost unless you pass --allow-remote.

const BASE = process.env.SEED_URL || 'http://localhost:3000';
const PASSWORD = 'kanso-demo-pass';
const USERS = [
  { name: 'Ada Park', email: 'ada@demo.kanso' },
  { name: 'Grace Ito', email: 'grace@demo.kanso' },
];

const host = new URL(BASE).hostname;
if (!['localhost', '127.0.0.1'].includes(host) && !process.argv.includes('--allow-remote')) {
  console.error(`Refusing to seed ${BASE}. Pass --allow-remote if you really mean it.`);
  process.exit(1);
}

async function call(cookie, method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = res.status === 204 ? null : await res.json();
  if (!res.ok) throw Object.assign(new Error(`${method} ${path}: ${data?.error}`), { status: res.status });
  return { data, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? cookie };
}

async function session(user) {
  try {
    return (await call(null, 'POST', '/api/auth/register', { ...user, password: PASSWORD })).cookie;
  } catch (err) {
    if (err.status !== 409) throw err;
    return (await call(null, 'POST', '/api/auth/login', { email: user.email, password: PASSWORD })).cookie;
  }
}

const [ada, grace] = await Promise.all(USERS.map(session));
const { data } = await call(ada, 'POST', '/api/boards', {
  title: 'Website relaunch',
  description: 'New marketing site, ships end of January.',
  color: 'emerald',
});
const boardId = data.board.id;
await call(ada, 'POST', `/api/boards/${boardId}/members`, { email: USERS[1].email });
const { data: full } = await call(ada, 'GET', `/api/boards/${boardId}`);
const [backlog, doing, review, done] = full.lists.map((l) => l.id);
const me = full.members.find((m) => m.email === USERS[0].email).id;
const her = full.members.find((m) => m.email === USERS[1].email).id;
const soon = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const later = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);

const cards = [
  [backlog, { title: 'Collect customer quotes for the home page', labels: ['purple'], priority: 'low' }],
  [backlog, { title: 'Audit old blog posts and redirects', priority: 'medium', dueDate: later }],
  [backlog, { title: 'Pick an analytics tool', labels: ['blue'] }],
  [doing, { title: 'Pricing page copy', priority: 'high', assigneeId: me, dueDate: soon, labels: ['green'], description: 'Three tiers. Keep it short.' }],
  [doing, { title: 'Hero illustration', assigneeId: her, labels: ['yellow', 'purple'] }],
  [review, { title: 'Navigation and footer', priority: 'urgent', assigneeId: her, labels: ['red'] }],
  [done, { title: 'Set up the repo and CI', assigneeId: me, labels: ['green'] }],
];
for (const [listId, card] of cards) await call(card.assigneeId === her ? grace : ada, 'POST', `/api/lists/${listId}/cards`, card);

console.log(`Seeded "Website relaunch" at ${BASE}`);
console.log(`Sign in as ${USERS[0].email} or ${USERS[1].email}, password: ${PASSWORD}`);
