import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { io as connect } from 'socket.io-client';
import { createBoard, signUp, startTestServer } from './helpers.js';

let t;
let url;
const sockets = [];

beforeAll(async () => {
  t = await startTestServer();
  await new Promise((resolve) => t.httpServer.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${t.httpServer.address().port}`;
});
afterAll(() => t.stop());
beforeEach(() => t.reset());
afterEach(() => {
  while (sockets.length) sockets.pop().disconnect();
});

function open(cookie) {
  const socket = connect(url, { transports: ['websocket'], extraHeaders: cookie ? { cookie } : {}, reconnection: false, forceNew: true });
  sockets.push(socket);
  return socket;
}

const once = (socket, event, match = () => true, ms = 4000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), ms);
    const handler = (payload) => {
      if (!match(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    socket.on(event, handler);
  });

const join = (socket, boardId) => new Promise((resolve) => socket.emit('board:join', boardId, resolve));

describe('realtime', () => {
  it('rejects sockets without a valid session', async () => {
    const socket = open(null);
    const err = await once(socket, 'connect_error');
    expect(err.message).toBe('unauthorized');
  });

  it('only lets members join a board room', async () => {
    const owner = await signUp(t.app, 'Owner');
    const stranger = await signUp(t.app, 'Stranger');
    const { board } = await createBoard(owner.agent);

    expect(await join(open(stranger.cookie), board.id)).toEqual({ ok: false, error: 'Board not found.' });
    expect(await join(open(stranger.cookie), 'bad-id')).toMatchObject({ ok: false });
    expect(await join(open(owner.cookie), board.id)).toEqual({ ok: true });
  });

  it('broadcasts card changes and presence to everyone on the board', async () => {
    const owner = await signUp(t.app, 'Owner');
    const member = await signUp(t.app, 'Member');
    const { board, lists } = await createBoard(owner.agent);
    await owner.agent.post(`/api/boards/${board.id}/members`).send({ email: member.email }).expect(201);

    const a = open(owner.cookie);
    const b = open(member.cookie);
    await join(a, board.id);
    const presence = once(a, 'presence', (p) => p.users.length === 2);
    await join(b, board.id);
    const seen = await presence;
    expect(seen.users.map((u) => u.name).sort()).toEqual(['Member', 'Owner']);

    // Member creates a card over REST; the owner's socket hears about it.
    const created = once(a, 'card:created');
    const activity = once(a, 'activity:new');
    const res = await member.agent.post(`/api/lists/${lists[0].id}/cards`).send({ title: 'Live card' }).expect(201);
    expect(await created).toEqual(res.body.card);
    expect((await activity).summary).toBe('added “Live card” to Backlog');

    // Owner moves it; the member sees the move.
    const moved = once(b, 'card:moved');
    await owner.agent.post(`/api/cards/${res.body.card.id}/move`).send({ listId: lists[2].id, index: 0 }).expect(200);
    expect(await moved).toMatchObject({ id: res.body.card.id, listId: lists[2].id });

    // Presence drops when someone leaves.
    const left = once(a, 'presence', (p) => p.users.length === 1);
    b.disconnect();
    expect((await left).users[0].name).toBe('Owner');
  });

  it('removes a kicked member from the room and tells them', async () => {
    const owner = await signUp(t.app, 'Owner');
    const member = await signUp(t.app, 'Member');
    const { board, lists } = await createBoard(owner.agent);
    await owner.agent.post(`/api/boards/${board.id}/members`).send({ email: member.email }).expect(201);

    const b = open(member.cookie);
    await join(b, board.id);
    const removed = once(b, 'member:removed');
    const listChanged = once(b, 'boards:changed');
    await owner.agent.delete(`/api/boards/${board.id}/members/${member.user.id}`).expect(204);
    expect(await removed).toEqual({ boardId: board.id, userId: member.user.id });
    await listChanged;

    // After removal, new board events no longer reach them.
    let leaked = false;
    b.on('card:created', () => (leaked = true));
    await owner.agent.post(`/api/lists/${lists[0].id}/cards`).send({ title: 'Secret' }).expect(201);
    await new Promise((r) => setTimeout(r, 300));
    expect(leaked).toBe(false);
  });

  it('sends a new display name live to everyone on your boards', async () => {
    const owner = await signUp(t.app, 'Owner');
    const member = await signUp(t.app, 'Member');
    const { board } = await createBoard(owner.agent);
    await owner.agent.post(`/api/boards/${board.id}/members`).send({ email: member.email }).expect(201);

    const watcher = open(owner.cookie);
    const mine = open(member.cookie);
    await join(watcher, board.id);
    await join(mine, board.id);

    const updated = once(watcher, 'member:updated', (p) => p.member.name === 'Grace Hopper');
    const presence = once(watcher, 'presence', (p) => p.users.some((u) => u.name === 'Grace Hopper'));
    const self = once(mine, 'me:updated');
    await member.agent.patch('/api/auth/me').send({ name: 'Grace Hopper' }).expect(200);

    expect(await updated).toEqual({ boardId: board.id, member: { id: member.user.id, name: 'Grace Hopper', email: member.email } });
    await presence;
    expect((await self).user).toMatchObject({ name: 'Grace Hopper', hasPassword: true });
  });

  it('pushes notifications and new comments live', async () => {
    const owner = await signUp(t.app, 'Owner');
    const member = await signUp(t.app, 'Member');
    const { board, lists } = await createBoard(owner.agent);
    await owner.agent.post(`/api/boards/${board.id}/members`).send({ email: member.email }).expect(201);
    const card = (await owner.agent.post(`/api/lists/${lists[0].id}/cards`).send({ title: 'Ship' })).body.card;

    const memberSocket = open(member.cookie);
    const ownerSocket = open(owner.cookie);
    await join(ownerSocket, board.id);
    await new Promise((resolve) => (memberSocket.connected ? resolve() : memberSocket.once('connect', resolve)));

    const bell = once(memberSocket, 'notification:new', (p) => p.notification.type === 'assigned');
    await owner.agent.patch(`/api/cards/${card.id}`).send({ assigneeId: member.user.id }).expect(200);
    const n = await bell;
    expect(n.notification).toMatchObject({ cardTitle: 'Ship', boardId: board.id, actor: { name: 'Owner' } });
    expect(n.unreadCount).toBe(2);

    const comment = once(ownerSocket, 'comment:created');
    await member.agent.post(`/api/cards/${card.id}/comments`).send({ body: 'On it' }).expect(201);
    expect(await comment).toMatchObject({ cardId: card.id, body: 'On it', author: { name: 'Member' } });
  });
});
