import { Server } from 'socket.io';
import { parseCookie } from 'cookie';
import { findUserByToken } from './auth.js';
import { Board } from './models.js';
import { objectId } from './http.js';
import { isMember } from './services.js';

const boardRoom = (id) => `board:${id}`;
const userRoom = (id) => `user:${id}`;

/** Same-origin check used by the API and by the socket handshake. */
export function originAllowed(origin, host) {
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Used when no socket server is attached (for example in API tests). */
export const noopRealtime = {
  toBoard() {},
  toUser() {},
  async removeUserFromBoard() {},
  async renameUser() {},
  async closeBoard() {},
};

export function createRealtime(httpServer, config) {
  const io = new Server(httpServer, {
    serveClient: true,
    allowRequest: (req, cb) => cb(null, originAllowed(req.headers.origin, req.headers.host)),
  });

  async function broadcastPresence(boardId) {
    const sockets = await io.in(boardRoom(boardId)).fetchSockets();
    const seen = new Map();
    for (const s of sockets) seen.set(s.data.user.id, s.data.user);
    io.to(boardRoom(boardId)).emit('presence', { boardId, users: [...seen.values()] });
  }

  function joinedBoards(socket) {
    return [...socket.rooms].filter((r) => r.startsWith('board:')).map((r) => r.slice(6));
  }

  io.use(async (socket, next) => {
    try {
      const cookies = parseCookie(socket.handshake.headers.cookie || '');
      const user = await findUserByToken(config, cookies[config.cookieName]);
      if (!user) return next(new Error('unauthorized'));
      socket.data.user = { id: String(user._id), name: user.name };
      next();
    } catch (err) {
      next(err);
    }
  });

  io.on('connection', (socket) => {
    const me = socket.data.user;
    socket.join(userRoom(me.id));

    socket.on('board:join', async (boardId, ack = () => {}) => {
      try {
        if (!objectId.safeParse(boardId).success) return ack({ ok: false, error: 'Board not found.' });
        const board = await Board.findById(boardId).select('members').lean();
        if (!board || !isMember(board, me.id)) return ack({ ok: false, error: 'Board not found.' });

        for (const other of joinedBoards(socket)) {
          if (other !== boardId) {
            socket.leave(boardRoom(other));
            broadcastPresence(other);
          }
        }
        socket.join(boardRoom(boardId));
        ack({ ok: true });
        broadcastPresence(boardId);
      } catch (err) {
        console.error('[socket] board:join failed', err);
        ack({ ok: false, error: 'Could not join board.' });
      }
    });

    socket.on('board:leave', (boardId) => {
      if (typeof boardId !== 'string') return;
      socket.leave(boardRoom(boardId));
      broadcastPresence(boardId);
    });

    let leaving = [];
    socket.on('disconnecting', () => {
      leaving = joinedBoards(socket);
    });
    socket.on('disconnect', () => {
      for (const id of leaving) broadcastPresence(id);
    });
  });

  return {
    io,
    toBoard(boardId, event, payload) {
      io.to(boardRoom(boardId)).emit(event, payload);
    },
    toUser(userId, event, payload) {
      io.to(userRoom(userId)).emit(event, payload);
    },
    /** Updates the name on this person's open sockets and refreshes "online" lists. */
    async renameUser(userId, name) {
      const boards = new Set();
      for (const s of await io.in(userRoom(userId)).fetchSockets()) {
        s.data.user = { ...s.data.user, name };
        for (const room of s.rooms) if (room.startsWith('board:')) boards.add(room.slice(6));
      }
      await Promise.all([...boards].map((id) => broadcastPresence(id)));
    },
    async removeUserFromBoard(boardId, userId) {
      const sockets = await io.in(boardRoom(boardId)).fetchSockets();
      for (const s of sockets) if (s.data.user.id === String(userId)) s.leave(boardRoom(boardId));
      await broadcastPresence(String(boardId));
    },
    async closeBoard(boardId) {
      io.in(boardRoom(boardId)).socketsLeave(boardRoom(boardId));
    },
  };
}
