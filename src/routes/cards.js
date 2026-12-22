import { Router } from 'express';
import { z } from 'zod';
import { Card, Comment, List, User } from '../models.js';
import { HttpError, badRequest, notFound, objectId, validIds, validate } from '../http.js';
import { ACTIVE, cleanUpCards, loadCard, logActivity, notify, placeAt, touchBoard } from '../services.js';
import { toCard, toComment } from '../serialize.js';
import { MAX_BYTES, RESOURCE_TYPES, destroyFile, uploadSignature, verifyUpload } from '../cloudinary.js';
import { cardFields, checkAssignee } from './lists.js';
import { findMentions } from './comments.js';

const MAX_CHECKLIST = 50;
const MAX_ATTACHMENTS = 20;

const updateCardSchema = z
  .strictObject({
    title: cardFields.title.optional(),
    description: cardFields.description.optional(),
    priority: cardFields.priority.optional(),
    labels: cardFields.labels.optional(),
    dueDate: cardFields.dueDate.optional(),
    assigneeId: cardFields.assigneeId.optional(),
    archived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Send at least one field to update.');

const moveCardSchema = z.strictObject({
  listId: objectId,
  index: z.number().int().min(0).max(100_000),
});

const itemText = z.string().trim().min(1, 'Write something for the item.').max(200, 'Items must be 200 characters or fewer.');
const addItemSchema = z.strictObject({ text: itemText });
const updateItemSchema = z
  .strictObject({ text: itemText.optional(), done: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, 'Send at least one field to update.');

const commentSchema = z.strictObject({
  body: z.string().trim().min(1, 'Write a comment first.').max(2000, 'Comments must be 2000 characters or fewer.'),
});

const signSchema = z.strictObject({
  filename: z.string().trim().min(1).max(160),
  resourceType: z.enum(RESOURCE_TYPES),
});

const attachSchema = z.strictObject({
  publicId: z.string().regex(/^kanso\/[a-f0-9]{24}\/[a-f0-9]{24}\/[A-Za-z0-9_-]{6,40}(\.[a-z0-9]{1,10})?$/, 'That upload is not valid.'),
  version: z.number().int().positive(),
  signature: z.string().regex(/^[a-f0-9]{40}$/, 'That upload is not valid.'),
  resourceType: z.enum(RESOURCE_TYPES),
  format: z.string().regex(/^[a-z0-9]{0,10}$/).default(''),
  bytes: z.number().int().min(0).max(MAX_BYTES, 'Files must be 10 MB or smaller.'),
  name: z.string().trim().min(1).max(160),
});

export function cardRoutes() {
  const router = Router();
  const rt = (req) => req.app.locals.realtime;
  const cfg = (req) => req.app.locals.config;

  /** Saves a card change made with an atomic update and tells the board. */
  async function publish(req, board, updated) {
    if (!updated) throw notFound('Card not found.');
    const dto = toCard(updated);
    rt(req).toBoard(board._id, 'card:updated', dto);
    await touchBoard(board._id);
    return dto;
  }

  router.patch('/:cardId', validIds('cardId'), validate(updateCardSchema), async (req, res) => {
    const { card, board } = await loadCard(req.params.cardId, req.user);
    const { assigneeId, archived, ...fields } = req.body;
    const before = { title: card.title, assignee: card.assignee ? String(card.assignee) : null, archived: Boolean(card.archivedAt) };

    if (assigneeId !== undefined) {
      checkAssignee(board, assigneeId);
      card.assignee = assigneeId;
    }
    if (archived !== undefined && archived !== before.archived) {
      card.archivedAt = archived ? new Date() : null;
      // A restored card goes to the end of its list.
      if (!archived) card.position = (await placeAt(Card, { list: card.list, ...ACTIVE }, undefined, card._id)).position;
    }
    Object.assign(card, fields);
    await card.save();
    const dto = toCard(card);
    rt(req).toBoard(board._id, 'card:updated', dto);
    await touchBoard(board._id);

    let summary = `updated “${card.title}”`;
    if (archived !== undefined && archived !== before.archived) summary = `${archived ? 'archived' : 'restored'} “${card.title}”`;
    else if (fields.title && fields.title !== before.title) summary = `renamed “${before.title}” to “${card.title}”`;
    await logActivity(rt(req), board._id, req.user, summary);

    if (assigneeId && assigneeId !== before.assignee) {
      await notify(rt(req), { userId: assigneeId, actor: req.user, type: 'assigned', board, card });
    }
    res.json({ card: dto });
  });

  router.post('/:cardId/move', validIds('cardId'), validate(moveCardSchema), async (req, res) => {
    const { card, board } = await loadCard(req.params.cardId, req.user);
    if (card.archivedAt) throw badRequest('Restore this card before moving it.');
    const target = await List.findOne({ _id: req.body.listId, board: board._id }).lean();
    if (!target) throw badRequest('That list is not on this board.');

    const changedList = String(card.list) !== String(target._id);
    // Archived cards are skipped, so the index matches what people see.
    const { position, renumbered } = await placeAt(Card, { list: target._id, ...ACTIVE }, req.body.index, card._id);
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
    await cleanUpCards(cfg(req), { _id: card._id });
    await Card.deleteOne({ _id: card._id });
    rt(req).toBoard(board._id, 'card:deleted', { id: String(card._id), listId: String(card.list), boardId: String(board._id) });
    await touchBoard(board._id);
    await logActivity(rt(req), board._id, req.user, `deleted “${card.title}”`);
    res.status(204).end();
  });

  /* ---------------- Checklist ---------------- */

  router.post('/:cardId/checklist', validIds('cardId'), validate(addItemSchema), async (req, res) => {
    const { card, board } = await loadCard(req.params.cardId, req.user);
    // The filter only matches while there is room, so two adds at once cannot pass the limit.
    const updated = await Card.findOneAndUpdate(
      { _id: card._id, [`checklist.${MAX_CHECKLIST - 1}`]: { $exists: false } },
      { $push: { checklist: { text: req.body.text } } },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) throw badRequest(`A checklist can have up to ${MAX_CHECKLIST} items.`);
    res.status(201).json({ card: await publish(req, board, updated) });
  });

  router.patch('/:cardId/checklist/:itemId', validIds('cardId', 'itemId'), validate(updateItemSchema), async (req, res) => {
    const { card, board } = await loadCard(req.params.cardId, req.user);
    const set = {};
    if (req.body.text !== undefined) set['checklist.$.text'] = req.body.text;
    if (req.body.done !== undefined) set['checklist.$.done'] = req.body.done;
    const updated = await Card.findOneAndUpdate({ _id: card._id, 'checklist._id': req.params.itemId }, { $set: set }, { returnDocument: 'after' }).lean();
    if (!updated) throw notFound('That checklist item was not found.');
    res.json({ card: await publish(req, board, updated) });
  });

  router.delete('/:cardId/checklist/:itemId', validIds('cardId', 'itemId'), async (req, res) => {
    const { card, board } = await loadCard(req.params.cardId, req.user);
    const updated = await Card.findOneAndUpdate(
      { _id: card._id, 'checklist._id': req.params.itemId },
      { $pull: { checklist: { _id: req.params.itemId } } },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) throw notFound('That checklist item was not found.');
    res.json({ card: await publish(req, board, updated) });
  });

  /* ---------------- Comments ---------------- */

  router.get('/:cardId/comments', validIds('cardId'), async (req, res) => {
    const { card } = await loadCard(req.params.cardId, req.user);
    const items = await Comment.find({ card: card._id }).sort({ createdAt: 1, _id: 1 }).limit(200).populate('author', 'name').lean();
    res.json({ comments: items.map((c) => toComment(c, c.author)) });
  });

  router.post('/:cardId/comments', validIds('cardId'), validate(commentSchema), async (req, res) => {
    const { card, board } = await loadCard(req.params.cardId, req.user);
    const members = await User.find({ _id: { $in: board.members } }).select('name').lean();
    const mentions = findMentions(req.body.body, members);
    const comment = await Comment.create({ board: board._id, card: card._id, author: req.user._id, body: req.body.body, mentions });
    const updated = await Card.findByIdAndUpdate(card._id, { $inc: { commentCount: 1 } }, { returnDocument: 'after' }).lean();

    const dto = toComment(comment, req.user);
    rt(req).toBoard(board._id, 'comment:created', dto);
    const cardDto = await publish(req, board, updated);
    await logActivity(rt(req), board._id, req.user, `commented on “${card.title}”`);
    for (const userId of mentions) await notify(rt(req), { userId, actor: req.user, type: 'mentioned', board, card });
    res.status(201).json({ comment: dto, card: cardDto });
  });

  /* ---------------- Attachments (Cloudinary) ---------------- */

  function requireUploads(req) {
    const c = cfg(req).cloudinary;
    if (!c) throw new HttpError(503, 'File uploads are not set up on this server.');
    return c;
  }

  // Step 1: the browser asks for a one-time signature, then uploads straight to Cloudinary.
  router.post('/:cardId/attachments/sign', validIds('cardId'), validate(signSchema), async (req, res) => {
    const c = requireUploads(req);
    const { card, board } = await loadCard(req.params.cardId, req.user);
    if ((card.attachments?.length ?? 0) >= MAX_ATTACHMENTS) throw badRequest(`A card can have up to ${MAX_ATTACHMENTS} files.`);
    res.json(uploadSignature(c, { boardId: String(board._id), cardId: String(card._id), ...req.body }));
  });

  // Step 2: the browser reports the upload. Cloudinary's signature proves it is real.
  router.post('/:cardId/attachments', validIds('cardId'), validate(attachSchema), async (req, res) => {
    const c = requireUploads(req);
    const { card, board } = await loadCard(req.params.cardId, req.user);
    const { publicId, version, signature, resourceType, format, bytes, name } = req.body;
    if (!publicId.startsWith(`kanso/${board._id}/${card._id}/`) || !verifyUpload({ publicId, version, signature }, c.apiSecret)) {
      throw badRequest('That upload could not be verified.');
    }
    const updated = await Card.findOneAndUpdate(
      { _id: card._id, 'attachments.publicId': { $ne: publicId }, [`attachments.${MAX_ATTACHMENTS - 1}`]: { $exists: false } },
      { $push: { attachments: { name, publicId, resourceType, format: resourceType === 'raw' ? '' : format, version, bytes, uploadedBy: req.user._id } } },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) throw badRequest(`That file is already attached, or the card has ${MAX_ATTACHMENTS} files.`);
    const dto = await publish(req, board, updated);
    await logActivity(rt(req), board._id, req.user, `attached “${name}” to “${card.title}”`);
    res.status(201).json({ card: dto });
  });

  router.delete('/:cardId/attachments/:attachmentId', validIds('cardId', 'attachmentId'), async (req, res) => {
    const { card, board } = await loadCard(req.params.cardId, req.user);
    const file = card.attachments.find((a) => String(a._id) === req.params.attachmentId);
    if (!file) throw notFound('That file was not found.');
    const updated = await Card.findOneAndUpdate(
      { _id: card._id },
      { $pull: { attachments: { _id: file._id } } },
      { returnDocument: 'after' },
    ).lean();
    const dto = await publish(req, board, updated);
    destroyFile(cfg(req).cloudinary, file); // best effort, not awaited
    await logActivity(rt(req), board._id, req.user, `removed “${file.name}” from “${card.title}”`);
    res.json({ card: dto });
  });

  return router;
}
