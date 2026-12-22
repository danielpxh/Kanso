import { Router } from 'express';
import { z } from 'zod';
import { Board, Card, List, Notification } from '../models.js';
import { objectId, validate } from '../http.js';
import { toCard, toNotification } from '../serialize.js';

const readSchema = z.strictObject({
  // Leave out to mark everything as read.
  ids: z.array(objectId).max(100).optional(),
});

/** Things about the signed-in person: their tasks and their notifications. */
export function meRoutes() {
  const router = Router();

  // Every open card assigned to me on boards I can still see.
  router.get('/tasks', async (req, res) => {
    const boards = await Board.find({ members: req.user._id, archivedAt: null }).select('title color').lean();
    const boardIds = boards.map((b) => b._id);
    const cards = await Card.find({ board: { $in: boardIds }, assignee: req.user._id, archivedAt: null }).limit(500).lean();
    const lists = await List.find({ _id: { $in: [...new Set(cards.map((c) => String(c.list)))] } })
      .select('title')
      .lean();
    const boardById = new Map(boards.map((b) => [String(b._id), b]));
    const listById = new Map(lists.map((l) => [String(l._id), l]));

    // Soonest due first, cards with no date last, then the most recently changed.
    const due = (c) => (c.dueDate ? new Date(c.dueDate).getTime() : Infinity);
    cards.sort((a, b) => due(a) - due(b) || new Date(b.updatedAt) - new Date(a.updatedAt));

    res.json({
      tasks: cards.map((c) => {
        const board = boardById.get(String(c.board));
        return {
          ...toCard(c),
          board: { id: String(board._id), title: board.title, color: board.color },
          listTitle: listById.get(String(c.list))?.title ?? '',
        };
      }),
    });
  });

  router.get('/notifications', async (req, res) => {
    const [items, unreadCount] = await Promise.all([
      Notification.find({ user: req.user._id }).sort({ createdAt: -1, _id: -1 }).limit(30).populate('actor', 'name').lean(),
      Notification.countDocuments({ user: req.user._id, read: false }),
    ]);
    res.json({ notifications: items.map((n) => toNotification(n, n.actor)), unreadCount });
  });

  router.post('/notifications/read', validate(readSchema), async (req, res) => {
    const filter = { user: req.user._id, read: false };
    if (req.body.ids) filter._id = { $in: req.body.ids };
    await Notification.updateMany(filter, { $set: { read: true } });
    const unreadCount = await Notification.countDocuments({ user: req.user._id, read: false });
    req.app.locals.realtime.toUser(String(req.user._id), 'notification:read', { unreadCount });
    res.json({ unreadCount });
  });

  return router;
}
