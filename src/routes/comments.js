import { Router } from 'express';
import { Card, Comment } from '../models.js';
import { forbidden, notFound, validIds } from '../http.js';
import { isOwner, loadBoard } from '../services.js';
import { toCard } from '../serialize.js';

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Finds board members mentioned as "@Full Name" in a comment.
 * Case does not matter. The name must end at a space, punctuation or the end.
 */
export function findMentions(body, members) {
  const found = new Set();
  for (const m of members) {
    const name = m.name.trim();
    if (!name) continue;
    const re = new RegExp(`(^|[^\\w@])@${escapeRegex(name)}(?![\\w])`, 'i');
    if (re.test(body)) found.add(String(m._id));
  }
  return [...found];
}

/** Deleting a comment. Reading and writing live under /api/cards/:cardId/comments. */
export function commentRoutes() {
  const router = Router();

  router.delete('/:commentId', validIds('commentId'), async (req, res) => {
    const comment = await Comment.findById(req.params.commentId).lean();
    if (!comment) throw notFound('Comment not found.');
    const board = await loadBoard(comment.board, req.user).catch(() => {
      throw notFound('Comment not found.');
    });
    const mine = String(comment.author) === String(req.user._id);
    if (!mine && !isOwner(board, req.user._id)) throw forbidden('You can only delete your own comments.');

    const { deletedCount } = await Comment.deleteOne({ _id: comment._id });
    if (deletedCount) {
      const card = await Card.findOneAndUpdate(
        { _id: comment.card, commentCount: { $gt: 0 } },
        { $inc: { commentCount: -1 } },
        { returnDocument: 'after' },
      ).lean();
      const rt = req.app.locals.realtime;
      rt.toBoard(board._id, 'comment:deleted', { id: String(comment._id), cardId: String(comment.card), boardId: String(board._id) });
      if (card) rt.toBoard(board._id, 'card:updated', toCard(card));
    }
    res.status(204).end();
  });

  return router;
}
