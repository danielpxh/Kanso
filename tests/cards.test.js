import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Card } from '../src/models.js';
import { positionAt } from '../src/services.js';
import { createBoard, signUp, startTestServer } from './helpers.js';

let t;
beforeAll(async () => {
  t = await startTestServer();
});
afterAll(() => t.stop());
beforeEach(() => t.reset());

async function setup() {
  const owner = await signUp(t.app, 'Owner');
  const { board, lists } = await createBoard(owner.agent);
  const [todo, doing] = lists;
  const add = async (listId, title) => (await owner.agent.post(`/api/lists/${listId}/cards`).send({ title }).expect(201)).body.card;
  const titlesIn = async (listId) => {
    const res = await owner.agent.get(`/api/boards/${board.id}`).expect(200);
    return res.body.cards.filter((c) => c.listId === listId).map((c) => c.title);
  };
  return { owner, board, todo, doing, add, titlesIn };
}

describe('positionAt', () => {
  it('places items between neighbours and at the ends', () => {
    const s = [{ position: 1024 }, { position: 2048 }];
    expect(positionAt([], 0)).toBe(1024);
    expect(positionAt(s, 0)).toBe(0);
    expect(positionAt(s, 1)).toBe(1536);
    expect(positionAt(s, 2)).toBe(3072);
    expect(positionAt(s, 99)).toBe(3072);
    expect(positionAt([{ position: 1 }, { position: 1 + 1e-9 }], 1)).toBeNull();
  });
});

describe('cards', () => {
  it('creates cards with defaults and validates input', async () => {
    const { owner, todo } = await setup();
    const res = await owner.agent.post(`/api/lists/${todo.id}/cards`).send({ title: 'Write tests' }).expect(201);
    expect(res.body.card).toMatchObject({ title: 'Write tests', listId: todo.id, priority: 'none', labels: [], dueDate: null, assigneeId: null, description: '' });

    await owner.agent.post(`/api/lists/${todo.id}/cards`).send({}).expect(400);
    await owner.agent.post(`/api/lists/${todo.id}/cards`).send({ title: 'x', priority: 'critical' }).expect(400);
    await owner.agent.post(`/api/lists/${todo.id}/cards`).send({ title: 'x', labels: ['pink'] }).expect(400);
    await owner.agent.post(`/api/lists/${todo.id}/cards`).send({ title: 'x', dueDate: 'someday' }).expect(400);
    await owner.agent.post(`/api/lists/${todo.id}/cards`).send({ title: 'x', position: 5 }).expect(400);
  });

  it('updates card fields and checks the assignee is a member', async () => {
    const { owner, todo, add } = await setup();
    const outsider = await signUp(t.app, 'Outsider');
    const card = await add(todo.id, 'Draft');

    const res = await owner.agent
      .patch(`/api/cards/${card.id}`)
      .send({ title: 'Final', description: 'Notes', priority: 'high', labels: ['red', 'red', 'blue'], dueDate: '2027-01-15', assigneeId: owner.user.id })
      .expect(200);
    expect(res.body.card).toMatchObject({ title: 'Final', description: 'Notes', priority: 'high', labels: ['red', 'blue'], assigneeId: owner.user.id });
    expect(res.body.card.dueDate).toMatch(/^2027-01-15T00:00:00/);

    await owner.agent.patch(`/api/cards/${card.id}`).send({ assigneeId: outsider.user.id }).expect(400);
    const cleared = await owner.agent.patch(`/api/cards/${card.id}`).send({ dueDate: null, assigneeId: null }).expect(200);
    expect(cleared.body.card).toMatchObject({ dueDate: null, assigneeId: null });
    await owner.agent.patch(`/api/cards/${card.id}`).send({}).expect(400);
  });

  it('reorders within a list and moves across lists', async () => {
    const { owner, todo, doing, add, titlesIn } = await setup();
    await add(todo.id, 'A');
    await add(todo.id, 'B');
    const c = await add(todo.id, 'C');

    await owner.agent.post(`/api/cards/${c.id}/move`).send({ listId: todo.id, index: 0 }).expect(200);
    expect(await titlesIn(todo.id)).toEqual(['C', 'A', 'B']);

    await owner.agent.post(`/api/cards/${c.id}/move`).send({ listId: todo.id, index: 1 }).expect(200);
    expect(await titlesIn(todo.id)).toEqual(['A', 'C', 'B']);

    const moved = await owner.agent.post(`/api/cards/${c.id}/move`).send({ listId: doing.id, index: 0 }).expect(200);
    expect(moved.body.card.listId).toBe(doing.id);
    expect(await titlesIn(todo.id)).toEqual(['A', 'B']);
    expect(await titlesIn(doing.id)).toEqual(['C']);
  });

  it('renumbers positions when there is no room left between cards', async () => {
    const { owner, todo, add, titlesIn } = await setup();
    const a = await add(todo.id, 'A');
    const b = await add(todo.id, 'B');
    const c = await add(todo.id, 'C');
    await Card.updateOne({ _id: a.id }, { position: 1 });
    await Card.updateOne({ _id: b.id }, { position: 1 + 1e-9 });

    await owner.agent.post(`/api/cards/${c.id}/move`).send({ listId: todo.id, index: 1 }).expect(200);
    expect(await titlesIn(todo.id)).toEqual(['A', 'C', 'B']);
    const positions = (await Card.find({ list: todo.id }).sort({ position: 1 }).lean()).map((x) => x.position);
    expect(new Set(positions).size).toBe(3);
  });

  it('will not move a card to a list on another board', async () => {
    const { owner, todo, add } = await setup();
    const other = await createBoard(owner.agent, 'Other');
    const card = await add(todo.id, 'Stay');
    await owner.agent.post(`/api/cards/${card.id}/move`).send({ listId: other.lists[0].id, index: 0 }).expect(400);
    await owner.agent.post(`/api/cards/${card.id}/move`).send({ listId: todo.id }).expect(400);
  });

  it('blocks non-members from reading or changing cards and lists', async () => {
    const { todo, add } = await setup();
    const stranger = await signUp(t.app, 'Stranger');
    const card = await add(todo.id, 'Private');
    await stranger.agent.patch(`/api/cards/${card.id}`).send({ title: 'hacked' }).expect(404);
    await stranger.agent.post(`/api/cards/${card.id}/move`).send({ listId: todo.id, index: 0 }).expect(404);
    await stranger.agent.delete(`/api/cards/${card.id}`).expect(404);
    await stranger.agent.post(`/api/lists/${todo.id}/cards`).send({ title: 'spam' }).expect(404);
    await stranger.agent.patch(`/api/lists/${todo.id}`).send({ title: 'mine' }).expect(404);
    await stranger.agent.delete(`/api/lists/${todo.id}`).expect(404);
  });

  it('deletes a card', async () => {
    const { owner, todo, add } = await setup();
    const card = await add(todo.id, 'Temp');
    await owner.agent.delete(`/api/cards/${card.id}`).expect(204);
    await owner.agent.delete(`/api/cards/${card.id}`).expect(404);
  });
});

describe('lists', () => {
  it('creates, renames, reorders and deletes lists', async () => {
    const { owner, board, todo, add } = await setup();
    const created = await owner.agent.post(`/api/boards/${board.id}/lists`).send({ title: 'Ideas' }).expect(201);
    await owner.agent.post(`/api/boards/${board.id}/lists`).send({ title: '' }).expect(400);

    await owner.agent.patch(`/api/lists/${created.body.list.id}`).send({ title: 'Someday', index: 0 }).expect(200);
    const full = await owner.agent.get(`/api/boards/${board.id}`).expect(200);
    expect(full.body.lists.map((l) => l.title)).toEqual(['Someday', 'Backlog', 'In Progress', 'Review', 'Done']);

    await add(todo.id, 'Goes with the list');
    await owner.agent.delete(`/api/lists/${todo.id}`).expect(204);
    expect(await Card.countDocuments({ list: todo.id })).toBe(0);
    await owner.agent.patch(`/api/lists/${todo.id}`).send({ title: 'gone' }).expect(404);
  });
});
