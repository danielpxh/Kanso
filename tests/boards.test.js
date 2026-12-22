import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Activity, Card, List } from '../src/models.js';
import { createBoard, signUp, startTestServer } from './helpers.js';

let t;
beforeAll(async () => {
  t = await startTestServer();
});
afterAll(() => t.stop());
beforeEach(() => t.reset());

describe('boards', () => {
  it('requires sign in', async () => {
    await request(t.app).get('/api/boards').expect(401);
    await request(t.app).post('/api/boards').send({ title: 'x' }).expect(401);
  });

  it('creates a board with four starter lists and lists it for the owner', async () => {
    const { agent } = await signUp(t.app, 'Owner');
    const res = await agent.post('/api/boards').send({ title: '  Q1 roadmap ', description: 'Plans', color: 'violet' }).expect(201);
    expect(res.body.board).toMatchObject({ title: 'Q1 roadmap', description: 'Plans', color: 'violet', isOwner: true, memberCount: 1 });

    const full = await agent.get(`/api/boards/${res.body.board.id}`).expect(200);
    expect(full.body.lists.map((l) => l.title)).toEqual(['Backlog', 'In Progress', 'Review', 'Done']);
    expect(full.body.members).toHaveLength(1);
    expect(full.body.cards).toEqual([]);

    const all = await agent.get('/api/boards').expect(200);
    expect(all.body.boards).toHaveLength(1);
    expect(all.body.boards[0]).toMatchObject({ listCount: 4, cardCount: 0, isOwner: true });
  });

  it('validates board input', async () => {
    const { agent } = await signUp(t.app, 'Owner');
    await agent.post('/api/boards').send({ title: '' }).expect(400);
    await agent.post('/api/boards').send({ title: 'ok', color: 'neon' }).expect(400);
    await agent.post('/api/boards').send({ title: 'x'.repeat(81) }).expect(400);
    await agent.post('/api/boards').send({ title: 'ok', owner: 'someone' }).expect(400);
  });

  it('hides boards from non-members with 404', async () => {
    const owner = await signUp(t.app, 'Owner');
    const stranger = await signUp(t.app, 'Stranger');
    const { board } = await createBoard(owner.agent);

    await stranger.agent.get(`/api/boards/${board.id}`).expect(404);
    await stranger.agent.patch(`/api/boards/${board.id}`).send({ title: 'mine now' }).expect(404);
    await stranger.agent.delete(`/api/boards/${board.id}`).expect(404);
    await stranger.agent.get(`/api/boards/${board.id}/activity`).expect(404);
    await stranger.agent.post(`/api/boards/${board.id}/lists`).send({ title: 'sneaky' }).expect(404);
    const mine = await stranger.agent.get('/api/boards').expect(200);
    expect(mine.body.boards).toEqual([]);
  });

  it('returns 404 for malformed ids', async () => {
    const { agent } = await signUp(t.app, 'Owner');
    await agent.get('/api/boards/not-an-id').expect(404);
    await agent.patch('/api/cards/123').send({ title: 'x' }).expect(404);
  });

  it('only lets the owner update or delete the board and manage members', async () => {
    const owner = await signUp(t.app, 'Owner');
    const member = await signUp(t.app, 'Member');
    const third = await signUp(t.app, 'Third');
    const { board } = await createBoard(owner.agent);

    const added = await owner.agent.post(`/api/boards/${board.id}/members`).send({ email: member.email.toUpperCase() }).expect(201);
    expect(added.body.member).toEqual({ id: member.user.id, name: 'Member', email: member.email });

    // Members can read and work on the board...
    await member.agent.get(`/api/boards/${board.id}`).expect(200);
    await member.agent.post(`/api/boards/${board.id}/lists`).send({ title: 'Ideas' }).expect(201);
    // ...but cannot change board settings, delete it or invite people.
    await member.agent.patch(`/api/boards/${board.id}`).send({ title: 'Renamed' }).expect(403);
    await member.agent.delete(`/api/boards/${board.id}`).expect(403);
    await member.agent.post(`/api/boards/${board.id}/members`).send({ email: third.email }).expect(403);
    await member.agent.delete(`/api/boards/${board.id}/members/${owner.user.id}`).expect(403);

    const updated = await owner.agent.patch(`/api/boards/${board.id}`).send({ title: 'Renamed', color: 'rose' }).expect(200);
    expect(updated.body.board).toMatchObject({ title: 'Renamed', color: 'rose' });
    await owner.agent.patch(`/api/boards/${board.id}`).send({}).expect(400);
  });

  it('handles member invites, duplicates, leaving and removal', async () => {
    const owner = await signUp(t.app, 'Owner');
    const member = await signUp(t.app, 'Member');
    const { board } = await createBoard(owner.agent);

    await owner.agent.post(`/api/boards/${board.id}/members`).send({ email: 'ghost@example.com' }).expect(404);
    await owner.agent.post(`/api/boards/${board.id}/members`).send({ email: 'not-an-email' }).expect(400);
    await owner.agent.post(`/api/boards/${board.id}/members`).send({ email: member.email }).expect(201);
    await owner.agent.post(`/api/boards/${board.id}/members`).send({ email: member.email }).expect(409);

    const listed = await member.agent.get('/api/boards').expect(200);
    expect(listed.body.boards[0]).toMatchObject({ id: board.id, isOwner: false, memberCount: 2 });

    // The owner cannot leave their own board.
    await owner.agent.delete(`/api/boards/${board.id}/members/${owner.user.id}`).expect(400);

    // A member can leave.
    await member.agent.delete(`/api/boards/${board.id}/members/${member.user.id}`).expect(204);
    await member.agent.get(`/api/boards/${board.id}`).expect(404);

    // The owner can remove a member, and their card assignments are cleared.
    await owner.agent.post(`/api/boards/${board.id}/members`).send({ email: member.email }).expect(201);
    const full = await owner.agent.get(`/api/boards/${board.id}`).expect(200);
    const card = await owner.agent
      .post(`/api/lists/${full.body.lists[0].id}/cards`)
      .send({ title: 'Assigned', assigneeId: member.user.id })
      .expect(201);
    await owner.agent.delete(`/api/boards/${board.id}/members/${member.user.id}`).expect(204);
    await owner.agent.delete(`/api/boards/${board.id}/members/${member.user.id}`).expect(404);
    const after = await owner.agent.get(`/api/boards/${board.id}`).expect(200);
    expect(after.body.cards.find((c) => c.id === card.body.card.id).assigneeId).toBeNull();
  });

  it('deletes a board with its lists, cards and activity', async () => {
    const owner = await signUp(t.app, 'Owner');
    const { board, lists } = await createBoard(owner.agent);
    await owner.agent.post(`/api/lists/${lists[0].id}/cards`).send({ title: 'One' }).expect(201);

    await owner.agent.delete(`/api/boards/${board.id}`).expect(204);
    await owner.agent.get(`/api/boards/${board.id}`).expect(404);
    expect(await List.countDocuments({ board: board.id })).toBe(0);
    expect(await Card.countDocuments({ board: board.id })).toBe(0);
    expect(await Activity.countDocuments({ board: board.id })).toBe(0);
  });

  it('records activity', async () => {
    const owner = await signUp(t.app, 'Owner');
    const { board, lists } = await createBoard(owner.agent);
    await owner.agent.post(`/api/lists/${lists[0].id}/cards`).send({ title: 'Ship it' }).expect(201);
    const res = await owner.agent.get(`/api/boards/${board.id}/activity`).expect(200);
    expect(res.body.activity[0]).toMatchObject({ summary: 'added “Ship it” to Backlog', actor: { name: 'Owner' } });
    expect(res.body.activity.at(-1).summary).toMatch(/created the board/);
  });

  it('blocks cross-site writes by Origin', async () => {
    const { agent } = await signUp(t.app, 'Owner');
    const res = await agent.post('/api/boards').set('Origin', 'https://evil.example').send({ title: 'x' }).expect(403);
    expect(res.body.error).toMatch(/Cross-site/);
  });
});
