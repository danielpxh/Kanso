import { Router } from 'express';
import { z } from 'zod';
import { Activity, BOARD_COLORS, Board, Card, Comment, List, Notification, User } from '../models.js';
import { badRequest, conflict, forbidden, notFound, validIds, validate } from '../http.js';
import { ACTIVE, cleanUpCards, isOwner, loadBoard, logActivity, notify, placeAt, touchBoard } from '../services.js';
import { TEMPLATES, TEMPLATE_IDS } from '../templates.js';
import { toActivity, toBoardSummary, toCard, toList, toUser } from '../serialize.js';

const title = z.string().trim().min(1, 'Title is required.').max(80);
const description = z.string().trim().max(280);
const color = z.enum(BOARD_COLORS);

const createBoardSchema = z.strictObject({
  title,
  description: description.optional(),
  color: color.optional(),
  template: z.enum(TEMPLATE_IDS).default('kanban'),
});

const updateBoardSchema = z
  .strictObject({ title: title.optional(), description: description.optional(), color: color.optional(), archived: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, 'Send at least one field to update.');

const addMemberSchema = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).email('Enter a valid email.'),
});

const createListSchema = z.strictObject({ title: z.string().trim().min(1, 'Title is required.').max(60) });

export function boardRoutes() {
  const router = Router();
  const rt = (req) => req.app.locals.realtime;

  /** Tell every member's other tabs to refresh their board list. */
  const notifyMembers = (req, board, extraUserIds = []) => {
    const ids = new Set([...board.members.map(String), ...extraUserIds.map(String)]);
    for (const id of ids) rt(req).toUser(id, 'boards:changed', { boardId: String(board._id) });
  };

  router.get('/', async (req, res) => {
    const boards = await Board.find({ members: req.user._id })
      .sort({ updatedAt: -1 })
      .populate('members', 'name email')
      .lean();
    const ids = boards.map((b) => b._id);
    const [cardCounts, listCounts] = await Promise.all([
      Card.aggregate([{ $match: { board: { $in: ids }, ...ACTIVE } }, { $group: { _id: '$board', n: { $sum: 1 } } }]),
      List.aggregate([{ $match: { board: { $in: ids } } }, { $group: { _id: '$board', n: { $sum: 1 } } }]),
    ]);
    const count = (rows, id) => rows.find((r) => String(r._id) === String(id))?.n ?? 0;
    res.json({
      boards: boards.map((b) =>
        toBoardSummary(b, {
          isOwner: isOwner(b, req.user._id),
          members: b.members.map(toUser),
          cardCount: count(cardCounts, b._id),
          listCount: count(listCounts, b._id),
        }),
      ),
    });
  });

  router.get('/templates', (_req, res) => {
    res.json({ templates: TEMPLATES.map(({ id, name, description, lists }) => ({ id, name, description, lists })) });
  });

  router.post('/', validate(createBoardSchema), async (req, res) => {
    const { template, ...fields } = req.body;
    const board = await Board.create({ ...fields, owner: req.user._id, members: [req.user._id] });
    // Start with the template's lists so the board is useful right away.
    const lists = TEMPLATES.find((t) => t.id === template).lists;
    if (lists.length) await List.insertMany(lists.map((t, i) => ({ board: board._id, title: t, position: (i + 1) * 1024 })));
    await logActivity(rt(req), board._id, req.user, `created the board “${board.title}”`);
    notifyMembers(req, board);
    res.status(201).json({ board: toBoardSummary(board, { isOwner: true }) });
  });

  router.get('/:boardId', validIds('boardId'), async (req, res) => {
    const board = await loadBoard(req.params.boardId, req.user);
    const [members, lists, cards] = await Promise.all([
      User.find({ _id: { $in: board.members } }).select('name email').lean(),
      List.find({ board: board._id }).sort({ position: 1, _id: 1 }).lean(),
      Card.find({ board: board._id, ...ACTIVE }).sort({ position: 1, _id: 1 }).lean(),
    ]);
    res.json({
      board: toBoardSummary(board, { isOwner: isOwner(board, req.user._id) }),
      members: members.map(toUser),
      lists: lists.map(toList),
      cards: cards.map(toCard),
    });
  });

  router.patch('/:boardId', validIds('boardId'), validate(updateBoardSchema), async (req, res) => {
    const board = await loadBoard(req.params.boardId, req.user, { ownerOnly: true });
    const { archived, ...fields } = req.body;
    const renamed = fields.title && fields.title !== board.title;
    const archiveChange = archived !== undefined && archived !== Boolean(board.archivedAt);
    Object.assign(board, fields);
    if (archiveChange) board.archivedAt = archived ? new Date() : null;
    await board.save();
    const summary = toBoardSummary(board, { isOwner: true });
    rt(req).toBoard(board._id, 'board:updated', summary);
    notifyMembers(req, board);
    let text = renamed ? `renamed the board to “${board.title}”` : 'updated board details';
    if (archiveChange) text = archived ? 'archived the board' : 'restored the board';
    await logActivity(rt(req), board._id, req.user, text);
    res.json({ board: summary });
  });

  router.delete('/:boardId', validIds('boardId'), async (req, res) => {
    const board = await loadBoard(req.params.boardId, req.user, { ownerOnly: true });
    await cleanUpCards(req.app.locals.config, { board: board._id });
    // Remove the board first so it is unreachable even if a cleanup step below fails.
    await Board.deleteOne({ _id: board._id });
    await Promise.all([
      Comment.deleteMany({ board: board._id }),
      Notification.deleteMany({ board: board._id }),
      List.deleteMany({ board: board._id }),
      Card.deleteMany({ board: board._id }),
      Activity.deleteMany({ board: board._id }),
    ]);
    rt(req).toBoard(board._id, 'board:deleted', { id: String(board._id), by: req.user.name });
    await rt(req).closeBoard(String(board._id));
    notifyMembers(req, board);
    res.status(204).end();
  });

  // Archived cards, newest first, so they can be restored.
  router.get('/:boardId/archived', validIds('boardId'), async (req, res) => {
    const board = await loadBoard(req.params.boardId, req.user);
    const cards = await Card.find({ board: board._id, archivedAt: { $ne: null } }).sort({ archivedAt: -1 }).limit(200).lean();
    res.json({ cards: cards.map(toCard) });
  });

  router.get('/:boardId/activity', validIds('boardId'), async (req, res) => {
    const board = await loadBoard(req.params.boardId, req.user);
    const items = await Activity.find({ board: board._id })
      .sort({ createdAt: -1, _id: -1 })
      .limit(50)
      .populate('actor', 'name')
      .lean();
    res.json({ activity: items.map((a) => toActivity(a, a.actor)) });
  });

  router.post('/:boardId/members', validIds('boardId'), validate(addMemberSchema), async (req, res) => {
    const board = await loadBoard(req.params.boardId, req.user, { ownerOnly: true });
    const user = await User.findOne({ email: req.body.email }).lean();
    if (!user) throw notFound('No Kanso account uses that email. Ask them to sign up first.');
    // Atomic so two invites at once cannot add the same person twice.
    const result = await Board.updateOne(
      { _id: board._id, members: { $ne: user._id } },
      { $addToSet: { members: user._id }, $set: { updatedAt: new Date() } },
    );
    if (result.modifiedCount === 0) throw conflict(`${user.name} is already on this board.`);
    const member = toUser(user);
    rt(req).toBoard(board._id, 'member:added', { boardId: String(board._id), member });
    rt(req).toUser(user._id, 'boards:changed', { boardId: String(board._id) });
    await logActivity(rt(req), board._id, req.user, `added ${user.name} to the board`);
    await notify(rt(req), { userId: user._id, actor: req.user, type: 'added', board });
    res.status(201).json({ member });
  });

  router.delete('/:boardId/members/:userId', validIds('boardId', 'userId'), async (req, res) => {
    const board = await loadBoard(req.params.boardId, req.user);
    const targetId = req.params.userId;
    const self = String(req.user._id) === targetId;
    if (!self && !isOwner(board, req.user._id)) throw forbidden('Only the board owner can remove members.');
    if (isOwner(board, targetId)) throw badRequest('The owner cannot leave. Delete the board instead.');
    if (!board.members.some((m) => String(m) === targetId)) throw notFound('That person is not on this board.');

    const target = await User.findById(targetId).select('name').lean();
    await Board.updateOne({ _id: board._id }, { $pull: { members: board.members.find((m) => String(m) === targetId) } });
    await Card.updateMany({ board: board._id, assignee: targetId }, { $set: { assignee: null } });
    await Notification.deleteMany({ board: board._id, user: targetId });

    rt(req).toBoard(board._id, 'member:removed', { boardId: String(board._id), userId: targetId });
    await rt(req).removeUserFromBoard(board._id, targetId);
    rt(req).toUser(targetId, 'boards:changed', { boardId: String(board._id) });
    await touchBoard(board._id);
    const name = target?.name ?? 'a member';
    await logActivity(rt(req), board._id, req.user, self ? 'left the board' : `removed ${name} from the board`);
    res.status(204).end();
  });

  router.post('/:boardId/lists', validIds('boardId'), validate(createListSchema), async (req, res) => {
    const board = await loadBoard(req.params.boardId, req.user);
    const { position } = await placeAt(List, { board: board._id });
    const list = await List.create({ board: board._id, title: req.body.title, position });
    const dto = toList(list);
    rt(req).toBoard(board._id, 'list:created', dto);
    await touchBoard(board._id);
    await logActivity(rt(req), board._id, req.user, `added the list “${list.title}”`);
    res.status(201).json({ list: dto });
  });

  return router;
}
