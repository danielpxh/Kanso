import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { User } from '../models.js';
import { conflict, unauthorized, validate } from '../http.js';
import { clearAuthCookie, requireAuth, setAuthCookie } from '../auth.js';
import { toUser } from '../serialize.js';

const email = z.string().trim().toLowerCase().max(254).email('Enter a valid email.');

const registerSchema = z.strictObject({
  name: z.string().trim().min(1, 'Name is required.').max(60),
  email,
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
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
    res.status(201).json({ user: toUser(user) });
  });

  router.post('/login', validate(loginSchema), async (req, res) => {
    const { email, password } = req.body;
    const user = await User.findOne({ email }).lean();
    const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) throw unauthorized('Email or password is incorrect.');
    setAuthCookie(res, config, user._id);
    res.json({ user: toUser(user) });
  });

  router.post('/logout', (_req, res) => {
    clearAuthCookie(res, config);
    res.status(204).end();
  });

  router.get('/me', requireAuth(config), (req, res) => {
    res.json({ user: toUser(req.user) });
  });

  return router;
}
