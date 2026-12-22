import { Router } from 'express';
import { z } from 'zod';
import { Card, List, LABELS, PRIORITIES } from '../models.js';
import { badRequest, objectId, validIds, validate } from '../http.js';
import { ACTIVE, cleanUpCards, loadList, logActivity, notify, placeAt, touchBoard } from '../services.js';
import { toCard, toList } from '../serialize.js';

const updateListSchema = z
  .strictObject({
    title: z.string().trim().min(1, 'Title is required.').max(60).optional(),
    index: z.number().int().min(0).max(10_000).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Send at least one field to update.');

export const cardFields = {
  title: z.string().trim().min(1, 'Title is required.').max(140),
  description: z.string().max(4000),
  priority: z.enum(PRIORITIES),
  labels: z
    .array(z.enum(LABELS))
    .max(LABELS.length)
    .transform((a) => [...new Set(a)]),
  dueDate: z.union([
    z.null(),
    z
      .string()
      .max(40)
      .refine((s) => !Number.isNaN(Date.parse(s)), 'Enter a valid date.')
      .transform((s) => new Date(s)),
  ]),
  assigneeId: z.union([z.null(), objectId]),
};

const createCardSchema = z.strictObject({
  title: cardFields.title,
  description: cardFields.description.optional(),
  priority: cardFields.priority.optional(),
  labels: cardFields.labels.optional(),
  dueDate: cardFields.dueDate.optional(),
  assigneeId: cardFields.assigneeId.optional(),
});

/** Throws 400 unless the assignee is a member of the board. */
export function checkAssignee(board, assigneeId) {
  if (assigneeId && !board.members.some((m) => String(m) === assigneeId)) {
    throw badRequest('The assignee must be a member of this board.');
  }
}

export function listRoutes() {
  const router = Router();
  const rt = (req) => req.app.locals.realtime;

  router.patch('/:listId', validIds('listId'), validate(updateListSchema), async (req, res) => {
    const { list, board } = await loadList(req.params.listId, req.user);
    const before = list.title;
    if (req.body.title !== undefined) list.title = req.body.title;
    let renumbered = false;
    if (req.body.index !== undefined) {
      const placed = await placeAt(List, { board: board._id }, req.body.index, list._id);
      list.position = placed.position;
      renumbered = placed.renumbered;
    }
    await list.save();
    const dto = toList(list);
    rt(req).toBoard(board._id, renumbered ? 'board:refresh' : 'list:updated', dto);
    await touchBoard(board._id);
    if (req.body.title !== undefined && req.body.title !== before) {
      await logActivity(rt(req), board._id, req.user, `renamed the list “${before}” to “${list.title}”`);
    }
    res.json({ list: dto });
  });

  router.delete('/:listId', validIds('listId'), async (req, res) => {
    const { list, board } = await loadList(req.params.listId, req.user);
    await cleanUpCards(req.app.locals.config, { list: list._id });
    await List.deleteOne({ _id: list._id });
    await Card.deleteMany({ list: list._id });
    rt(req).toBoard(board._id, 'list:deleted', { id: String(list._id), boardId: String(board._id) });
    await touchBoard(board._id);
    await logActivity(rt(req), board._id, req.user, `deleted the list “${list.title}”`);
    res.status(204).end();
  });

  router.post('/:listId/cards', validIds('listId'), validate(createCardSchema), async (req, res) => {
    const { list, board } = await loadList(req.params.listId, req.user);
    const { assigneeId, ...fields } = req.body;
    checkAssignee(board, assigneeId);
    const { position } = await placeAt(Card, { list: list._id, ...ACTIVE });
    const card = await Card.create({
      ...fields,
      assignee: assigneeId ?? null,
      board: board._id,
      list: list._id,
      position,
      createdBy: req.user._id,
    });
    const dto = toCard(card);
    rt(req).toBoard(board._id, 'card:created', dto);
    await touchBoard(board._id);
    await logActivity(rt(req), board._id, req.user, `added “${card.title}” to ${list.title}`);
    if (assigneeId) await notify(rt(req), { userId: assigneeId, actor: req.user, type: 'assigned', board, card });
    res.status(201).json({ card: dto });
  });

  return router;
}
