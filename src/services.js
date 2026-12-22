import { Activity, Board, Card, List } from './models.js';
import { forbidden, notFound } from './http.js';
import { toActivity } from './serialize.js';

const GAP = 1024;
const MIN_GAP = 1e-6;

export const isMember = (board, userId) => board.members.some((m) => String(m) === String(userId));
export const isOwner = (board, userId) => String(board.owner) === String(userId);

/**
 * Loads a board the user can see. Non-members get 404 so board ids do not leak.
 * With { ownerOnly: true }, members who are not the owner get 403.
 */
export async function loadBoard(boardId, user, { ownerOnly = false } = {}) {
  const board = await Board.findById(boardId);
  if (!board || !isMember(board, user._id)) throw notFound('Board not found.');
  if (ownerOnly && !isOwner(board, user._id)) {
    throw forbidden('Only the board owner can do that.');
  }
  return board;
}

export async function loadList(listId, user) {
  const list = await List.findById(listId);
  if (!list) throw notFound('List not found.');
  const board = await loadBoard(list.board, user).catch(() => {
    throw notFound('List not found.');
  });
  return { list, board };
}

export async function loadCard(cardId, user) {
  const card = await Card.findById(cardId);
  if (!card) throw notFound('Card not found.');
  const board = await loadBoard(card.board, user).catch(() => {
    throw notFound('Card not found.');
  });
  return { card, board };
}

/** Bumps board.updatedAt so "recently active" sorting stays right. */
export function touchBoard(boardId) {
  return Board.updateOne({ _id: boardId }, { $set: { updatedAt: new Date() } });
}

/**
 * Returns a position that places an item at `index` among `siblings`
 * (already sorted by position, excluding the item being moved).
 * Returns null when the gap is too small and the siblings need renumbering.
 */
export function positionAt(siblings, index) {
  const i = Math.max(0, Math.min(index ?? siblings.length, siblings.length));
  const prev = siblings[i - 1]?.position;
  const next = siblings[i]?.position;
  if (prev == null && next == null) return GAP;
  if (prev == null) return next - GAP;
  if (next == null) return prev + GAP;
  if (next - prev < MIN_GAP) return null;
  return (prev + next) / 2;
}

/**
 * Computes a position for an item moved to `index` in a collection.
 * Renumbers the siblings when fractional positions run out of room.
 * Returns { position, renumbered }.
 */
export async function placeAt(Model, filter, index, excludeId) {
  const query = excludeId ? { ...filter, _id: { $ne: excludeId } } : filter;
  let siblings = await Model.find(query).sort({ position: 1, _id: 1 }).select('position').lean();
  let position = positionAt(siblings, index);
  if (position !== null) return { position, renumbered: false };

  await Model.bulkWrite(
    siblings.map((s, k) => ({
      updateOne: { filter: { _id: s._id }, update: { $set: { position: (k + 1) * GAP } } },
    })),
  );
  siblings = siblings.map((s, k) => ({ ...s, position: (k + 1) * GAP }));
  return { position: positionAt(siblings, index), renumbered: true };
}

export async function logActivity(realtime, boardId, actor, summary) {
  const activity = await Activity.create({ board: boardId, actor: actor._id, summary });
  realtime.toBoard(boardId, 'activity:new', toActivity(activity, actor));
}
