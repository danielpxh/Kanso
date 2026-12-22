import { Router } from 'express';
import { z } from 'zod';
import { Card, List } from '../models.js';
import { badRequest, objectId, validIds, validate } from '../http.js';
import { loadCard, logActivity, placeAt, touchBoard } from '../services.js';
import { toCard } from '../serialize.js';
import { cardFields, checkAssignee } from './lists.js';

const updateCardSchema = z
  .strictObject({
    title: cardFields.title.optional(),
    description: cardFields.description.optional(),
    priority: cardFields.priority.optional(),
    labels: cardFields.labels.optional(),
    dueDate: cardFields.dueDate.optional(),
    assigneeId: cardFields.assigneeId.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Send at least one field to update.');

const moveCardSchema = z.strictObject({
  listId: objectId,
  index: z.number().int().min(0).max(100_000),
});

export function cardRoutes() {
  const router = Router();
  const rt = (req) => req.app.locals.realtime;

  router.patch('/:cardId', validIds('cardId'), validate(updateCardSchema), async (req, res) => {
    const { card, board } = await loadCard(req.params.cardId, req.user);
    const { assigneeId, ...fields } = req.body;
    const before = card.title;
    if (assigneeId !== undefined) {
      checkAssignee(board, assigneeId);
      card.assignee = assigneeId;
    }
    Object.assign(card, fields);
    await card.save();
    const dto = toCard(card);
    rt(req).toBoard(board._id, 'card:updated', dto);
    await touchBoard(board._id);
    const summary = fields.title && fields.title !== before ? `renamed “${before}” to “${card.title}”` : `updated “${card.title}”`;
    await logActivity(rt(req), board._id, req.user, summary);
    res.json({ card: dto });
  });

  router.post('/:cardId/move', validIds('cardId'), validate(moveCardSchema), async (req, res) => {
    const { card, board } = await loadCard(req.params.cardId, req.user);
    const target = await List.findOne({ _id: req.body.listId, board: board._id }).lean();
    if (!target) throw badRequest('That list is not on this board.');

    const changedList = String(card.list) !== String(target._id);
    const { position, renumbered } = await placeAt(Card, { list: target._id }, req.body.index, card._id);
    const updated = await Card.findOneAndUpdate(
      { _id: card._id },
      { $set: { list: target._id, position } },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) throw badRequest('That card was just deleted.');

    const dto = toCard(updated);
    rt(req).toBoard(board._id, renumbered ? 'board:refresh' : 'card:moved', dto);
    await touchBoard(board._id);
    if (changedList) await logActivity(rt(req), board._id, req.user, `moved “${updated.title}” to ${target.title}`);
    res.json({ card: dto });
  });

  router.delete('/:cardId', validIds('cardId'), async (req, res) => {
    const { card, board } = await loadCard(req.params.cardId, req.user);
    await Card.deleteOne({ _id: card._id });
    rt(req).toBoard(board._id, 'card:deleted', { id: String(card._id), listId: String(card.list), boardId: String(board._id) });
    await touchBoard(board._id);
    await logActivity(rt(req), board._id, req.user, `deleted “${card.title}”`);
    res.status(204).end();
  });

  return router;
}
