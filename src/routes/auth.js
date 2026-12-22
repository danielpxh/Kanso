import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { Board, User } from '../models.js';
import { badRequest, conflict, unauthorized, validate } from '../http.js';
import { clearAuthCookie, requireAuth, setAuthCookie } from '../auth.js';
import { toSelf, toUser } from '../serialize.js';

const email = z.string().trim().toLowerCase().max(254).email('Enter a valid email.');

// New passwords: at least 12 characters with at least one symbol. Sign in accepts any
// existing password, so accounts made under the old rule keep working.
export const newPassword = z
  .string()
  .min(12, 'Password must be at least 12 characters.')
  .max(128, 'Password must be 128 characters or fewer.')
  .regex(/[^A-Za-z0-9\s]/, 'Password must include a symbol, like ! @ # or -.');

const registerSchema = z.strictObject({
  name: z.string().trim().min(1, 'Name is required.').max(60),
  email,
  password: newPassword,
});

const profileSchema = z.strictObject({
  name: z.string().trim().min(1, 'Name is required.').max(60, 'Name must be 60 characters or fewer.'),
});

const passwordSchema = z.strictObject({
  // Required only when the account already has a password.
  currentPassword: z.string().max(128).optional(),
  newPassword: newPassword,
});

const loginSchema = z.strictObject({
  email,
  password: z.string().min(1, 'Password is required.').max(128),
});

// Compared against when the email is unknown, so both paths take similar time.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

export function authRoutes(config) {
  const router = Router();

  router.post('/register', validate(registerSchema), async (req, res) => {
    const { name, email, password } = req.body;
    if (await User.exists({ email })) throw conflict('An account with that email already exists.');
    const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
    let user;
    try {
      user = await User.create({ name, email, passwordHash });
    } catch (err) {
      if (err?.code === 11000) throw conflict('An account with that email already exists.');
      throw err;
    }
    setAuthCookie(res, config, user._id);
    res.status(201).json({ user: toSelf(user) });
  });

  router.post('/login', validate(loginSchema), async (req, res) => {
    const { email, password } = req.body;
    const user = await User.findOne({ email }).lean();
    // Accounts made with Google, GitHub or SSO have no password. They still run the
    // dummy compare (same timing) but can never pass.
    const hash = user?.passwordHash || null;
    const ok = await bcrypt.compare(password, hash ?? DUMMY_HASH);
    if (!user || !hash || !ok) throw unauthorized('Email or password is incorrect.');
    setAuthCookie(res, config, user._id);
    res.json({ user: toSelf(user) });
  });

  router.post('/logout', (_req, res) => {
    clearAuthCookie(res, config);
    res.status(204).end();
  });

  router.get('/me', requireAuth(config), (req, res) => {
    res.json({ user: toSelf(req.user) });
  });

  // Change your display name. Everyone on your boards sees it live.
  router.patch('/me', requireAuth(config), validate(profileSchema), async (req, res) => {
    const user = await User.findByIdAndUpdate(req.user._id, { $set: { name: req.body.name } }, { returnDocument: 'after' }).lean();
    if (!user) throw unauthorized('Please sign in again.');

    const realtime = req.app.locals.realtime;
    const member = toUser(user);
    const boards = await Board.find({ members: user._id }).select('_id').lean();
    for (const b of boards) realtime.toBoard(String(b._id), 'member:updated', { boardId: String(b._id), member });
    realtime.toUser(String(user._id), 'me:updated', { user: toSelf(user) });
    await realtime.renameUser(String(user._id), user.name);

    res.json({ user: toSelf(user) });
  });

  // Change your password, or set one if you signed up with Google, GitHub or SSO.
  router.put('/me/password', requireAuth(config), validate(passwordSchema), async (req, res) => {
    const { currentPassword, newPassword: next } = req.body;
    const user = await User.findById(req.user._id).select('passwordHash').lean();
    if (!user) throw unauthorized('Please sign in again.');
    if (user.passwordHash) {
      const ok = currentPassword ? await bcrypt.compare(currentPassword, user.passwordHash) : false;
      if (!ok) throw badRequest('Current password is incorrect.', [{ path: 'currentPassword', message: 'Current password is incorrect.' }]);
      if (await bcrypt.compare(next, user.passwordHash)) {
        throw badRequest('New password must be different from the current one.', [{ path: 'newPassword', message: 'New password must be different from the current one.' }]);
      }
    }
    const passwordHash = await bcrypt.hash(next, config.bcryptRounds);
    // Only update if the hash is still the one we checked, so two changes at once cannot both win.
    const updated = await User.findOneAndUpdate({ _id: req.user._id, passwordHash: user.passwordHash ?? null }, { $set: { passwordHash } }, { returnDocument: 'after' }).lean();
    if (!updated) throw conflict('Your password was just changed somewhere else. Reload and try again.');
    res.json({ user: toSelf(updated) });
  });

  return router;
}
