import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createBoard, signUp, startTestServer } from './helpers.js';

let t;
beforeAll(async () => {
  t = await startTestServer();
});
afterAll(() => t.stop());
beforeEach(() => t.reset());

/** An owner and a member who share one board. */
async function team() {
  const owner = await signUp(t.app, 'Owner');
  const member = await signUp(t.app, 'Member');
  const { board, lists } = await createBoard(owner.agent);
  await owner.agent.post(`/api/boards/${board.id}/members`).send({ email: member.email }).expect(201);
  return { owner, member, board, lists };
}

const addCard = (agent, listId, body) => agent.post(`/api/lists/${listId}/cards`).send(body).expect(201).then((r) => r.body.card);

describe('board templates', () => {
  it('lists templates and starts boards with their lists', async () => {
    const { agent } = await signUp(t.app);
    const { body } = await agent.get('/api/boards/templates').expect(200);
    expect(body.templates.map((x) => x.id)).toEqual(['kanban', 'sprint', 'bugs', 'content', 'hiring', 'blank']);

    const sprint = (await agent.post('/api/boards').send({ title: 'Sprint 1', template: 'sprint' }).expect(201)).body.board;
    const full = (await agent.get(`/api/boards/${sprint.id}`)).body;
    expect(full.lists.map((l) => l.title)).toEqual(['Backlog', 'To Do', 'In Progress', 'In Review', 'Done']);

    const blank = (await agent.post('/api/boards').send({ title: 'Empty', template: 'blank' }).expect(201)).body.board;
    expect((await agent.get(`/api/boards/${blank.id}`)).body.lists).toEqual([]);

    await agent.post('/api/boards').send({ title: 'Nope', template: 'made-up' }).expect(400);
  });
});

describe('archiving', () => {
  it('lets only the owner archive and restore a board', async () => {
    const { owner, member, board } = await team();
    await member.agent.patch(`/api/boards/${board.id}`).send({ archived: true }).expect(403);
    const res = await owner.agent.patch(`/api/boards/${board.id}`).send({ archived: true }).expect(200);
    expect(res.body.board.archived).toBe(true);
    const listed = (await member.agent.get('/api/boards')).body.boards.find((b) => b.id === board.id);
    expect(listed.archived).toBe(true);
    await owner.agent.patch(`/api/boards/${board.id}`).send({ archived: false }).expect(200);
    expect((await owner.agent.get('/api/boards')).body.boards[0].archived).toBe(false);
  });

  it('hides archived cards from the board and restores them to the end of their list', async () => {
    const { owner, board, lists } = await team();
    const a = await addCard(owner.agent, lists[0].id, { title: 'A' });
    const b = await addCard(owner.agent, lists[0].id, { title: 'B' });
    const c = await addCard(owner.agent, lists[0].id, { title: 'C' });

    await owner.agent.patch(`/api/cards/${a.id}`).send({ archived: true }).expect(200);
    const visible = (await owner.agent.get(`/api/boards/${board.id}`)).body.cards.map((x) => x.title);
    expect(visible).toEqual(['B', 'C']);
    const archived = (await owner.agent.get(`/api/boards/${board.id}/archived`)).body.cards;
    expect(archived.map((x) => x.title)).toEqual(['A']);
    expect(archived[0].archived).toBe(true);
    expect((await owner.agent.get('/api/boards')).body.boards[0].cardCount).toBe(2);

    // Moving to index 0 lands before B, ignoring the archived card.
    await owner.agent.post(`/api/cards/${c.id}/move`).send({ listId: lists[0].id, index: 0 }).expect(200);
    expect((await owner.agent.get(`/api/boards/${board.id}`)).body.cards.map((x) => x.title)).toEqual(['C', 'B']);
    await owner.agent.post(`/api/cards/${a.id}/move`).send({ listId: lists[0].id, index: 0 }).expect(400);

    await owner.agent.patch(`/api/cards/${a.id}`).send({ archived: false }).expect(200);
    expect((await owner.agent.get(`/api/boards/${board.id}`)).body.cards.map((x) => x.title)).toEqual(['C', 'B', 'A']);
    expect(b.id).toBeTruthy();
  });
});

describe('my tasks', () => {
  it('lists open cards assigned to me across boards, soonest due first', async () => {
    const { owner, member, board, lists } = await team();
    const other = await createBoard(member.agent, 'Side project');
    const mine = member.user.id;
    await addCard(owner.agent, lists[0].id, { title: 'No date', assigneeId: mine });
    await addCard(owner.agent, lists[1].id, { title: 'Later', assigneeId: mine, dueDate: '2030-05-01' });
    await addCard(member.agent, other.lists[0].id, { title: 'Soon', assigneeId: mine, dueDate: '2030-01-01' });
    await addCard(owner.agent, lists[0].id, { title: 'Not mine', assigneeId: owner.user.id });
    const done = await addCard(owner.agent, lists[0].id, { title: 'Archived', assigneeId: mine });
    await owner.agent.patch(`/api/cards/${done.id}`).send({ archived: true }).expect(200);

    const { tasks } = (await member.agent.get('/api/me/tasks').expect(200)).body;
    expect(tasks.map((x) => x.title)).toEqual(['Soon', 'Later', 'No date']);
    expect(tasks[1]).toMatchObject({ board: { id: board.id, title: board.title }, listTitle: lists[1].title });

    // Archived boards drop out.
    await member.agent.patch(`/api/boards/${other.board.id}`).send({ archived: true }).expect(200);
    expect((await member.agent.get('/api/me/tasks')).body.tasks.map((x) => x.title)).toEqual(['Later', 'No date']);
  });
});

describe('checklists', () => {
  it('adds, checks, renames and removes items', async () => {
    const { owner, member, lists } = await team();
    const card = await addCard(owner.agent, lists[0].id, { title: 'Launch' });
    const added = (await member.agent.post(`/api/cards/${card.id}/checklist`).send({ text: '  Write copy  ' }).expect(201)).body.card;
    expect(added.checklist).toEqual([{ id: expect.any(String), text: 'Write copy', done: false }]);
    const itemId = added.checklist[0].id;

    const checked = (await owner.agent.patch(`/api/cards/${card.id}/checklist/${itemId}`).send({ done: true, text: 'Write the copy' }).expect(200)).body.card;
    expect(checked.checklist[0]).toMatchObject({ text: 'Write the copy', done: true });

    await owner.agent.post(`/api/cards/${card.id}/checklist`).send({ text: '' }).expect(400);
    await owner.agent.post(`/api/cards/${card.id}/checklist`).send({ text: 'x', done: true }).expect(400);
    await owner.agent.patch(`/api/cards/${card.id}/checklist/${'a'.repeat(24)}`).send({ done: true }).expect(404);

    const removed = (await owner.agent.delete(`/api/cards/${card.id}/checklist/${itemId}`).expect(200)).body.card;
    expect(removed.checklist).toEqual([]);
  });

  it('keeps strangers out and caps the list at 50 items', async () => {
    const { owner, lists } = await team();
    const stranger = await signUp(t.app, 'Stranger');
    const card = await addCard(owner.agent, lists[0].id, { title: 'Big' });
    await stranger.agent.post(`/api/cards/${card.id}/checklist`).send({ text: 'sneaky' }).expect(404);
    for (let i = 0; i < 50; i++) await owner.agent.post(`/api/cards/${card.id}/checklist`).send({ text: `Item ${i}` }).expect(201);
    await owner.agent.post(`/api/cards/${card.id}/checklist`).send({ text: 'One too many' }).expect(400);
  });
});

describe('comments and mentions', () => {
  it('posts comments, counts them, and notifies people who are @mentioned', async () => {
    const { owner, member, lists } = await team();
    await member.agent.patch('/api/auth/me').send({ name: 'Grace Hopper' }).expect(200);
    const card = await addCard(owner.agent, lists[0].id, { title: 'Pricing' });

    const res = await owner.agent.post(`/api/cards/${card.id}/comments`).send({ body: 'Can you check this, @grace hopper? Thanks @Owner.' }).expect(201);
    expect(res.body.comment).toMatchObject({ body: 'Can you check this, @grace hopper? Thanks @Owner.', author: { id: owner.user.id, name: 'Owner' } });
    expect(res.body.comment.mentionIds.sort()).toEqual([member.user.id, owner.user.id].sort());
    expect(res.body.card.commentCount).toBe(1);

    const list = (await member.agent.get(`/api/cards/${card.id}/comments`).expect(200)).body.comments;
    expect(list).toHaveLength(1);

    // Grace is told; the owner is not told about their own mention.
    const grace = (await member.agent.get('/api/me/notifications')).body;
    expect(grace.unreadCount).toBe(2); // added to the board, then mentioned
    expect(grace.notifications[0]).toMatchObject({ type: 'mentioned', cardTitle: 'Pricing', actor: { name: 'Owner' } });
    expect((await owner.agent.get('/api/me/notifications')).body.unreadCount).toBe(0);
  });

  it('does not match a name inside a longer word or an email', async () => {
    const { owner, member, lists } = await team();
    await member.agent.patch('/api/auth/me').send({ name: 'Al' }).expect(200);
    const card = await addCard(owner.agent, lists[0].id, { title: 'X' });
    const res = await owner.agent.post(`/api/cards/${card.id}/comments`).send({ body: 'ping @Alice and mail bob@Al' }).expect(201);
    expect(res.body.comment.mentionIds).toEqual([]);
  });

  it('lets authors and the board owner delete comments, and nobody else', async () => {
    const { owner, member, lists } = await team();
    const third = await signUp(t.app, 'Third');
    await owner.agent.post(`/api/boards/${lists[0].boardId}/members`).send({ email: third.email }).expect(201);
    const card = await addCard(owner.agent, lists[0].id, { title: 'X' });
    const c1 = (await member.agent.post(`/api/cards/${card.id}/comments`).send({ body: 'first' })).body.comment;
    const c2 = (await member.agent.post(`/api/cards/${card.id}/comments`).send({ body: 'second' })).body.comment;

    await third.agent.delete(`/api/comments/${c1.id}`).expect(403);
    await member.agent.delete(`/api/comments/${c1.id}`).expect(204);
    await owner.agent.delete(`/api/comments/${c2.id}`).expect(204);
    await owner.agent.delete(`/api/comments/${c2.id}`).expect(404);
    const board = (await owner.agent.get(`/api/boards/${lists[0].boardId}`)).body;
    expect(board.cards[0].commentCount).toBe(0);
    await owner.agent.post(`/api/cards/${card.id}/comments`).send({ body: '   ' }).expect(400);
  });
});

describe('notifications', () => {
  it('tells people when they are assigned or added, and marks them read', async () => {
    const { owner, member, lists } = await team();
    const card = await addCard(owner.agent, lists[0].id, { title: 'Ship it' });
    await owner.agent.patch(`/api/cards/${card.id}`).send({ assigneeId: member.user.id }).expect(200);
    // Saving again with the same assignee does not notify twice.
    await owner.agent.patch(`/api/cards/${card.id}`).send({ assigneeId: member.user.id, title: 'Ship it now' }).expect(200);
    // Assigning yourself never notifies.
    await owner.agent.patch(`/api/cards/${card.id}`).send({ assigneeId: owner.user.id }).expect(200);

    const { notifications, unreadCount } = (await member.agent.get('/api/me/notifications')).body;
    expect(notifications.map((n) => n.type)).toEqual(['assigned', 'added']);
    expect(unreadCount).toBe(2);
    expect((await owner.agent.get('/api/me/notifications')).body.notifications).toEqual([]);

    const one = await member.agent.post('/api/me/notifications/read').send({ ids: [notifications[0].id] }).expect(200);
    expect(one.body.unreadCount).toBe(1);
    const all = await member.agent.post('/api/me/notifications/read').send({}).expect(200);
    expect(all.body.unreadCount).toBe(0);

    // You can only mark your own as read.
    await owner.agent.post('/api/me/notifications/read').send({ ids: [notifications[1].id] }).expect(200);
    expect((await member.agent.get('/api/me/notifications')).body.notifications.every((n) => n.read)).toBe(true);
  });

  it('removes comments and notifications when a card is deleted', async () => {
    const { owner, member, lists } = await team();
    const card = await addCard(owner.agent, lists[0].id, { title: 'Temp', assigneeId: member.user.id });
    await owner.agent.post(`/api/cards/${card.id}/comments`).send({ body: 'hi @Member' }).expect(201);
    await owner.agent.delete(`/api/cards/${card.id}`).expect(204);
    const { notifications } = (await member.agent.get('/api/me/notifications')).body;
    expect(notifications.map((n) => n.type)).toEqual(['added']);
    await owner.agent.get(`/api/cards/${card.id}/comments`).expect(404);
  });
});
