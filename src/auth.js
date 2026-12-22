import jwt from 'jsonwebtoken';
import { User } from './models.js';
import { unauthorized } from './http.js';

export function signToken(config, userId) {
  return jwt.sign({ sub: String(userId) }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
    algorithm: 'HS256',
  });
}

/** Returns the user id from a token, or null if the token is missing or invalid. */
export function verifyToken(config, token) {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}

export function cookieOptions(config) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };
}

export function setAuthCookie(res, config, userId) {
  res.cookie(config.cookieName, signToken(config, userId), cookieOptions(config));
}

export function clearAuthCookie(res, config) {
  const { maxAge: _maxAge, ...opts } = cookieOptions(config);
  res.clearCookie(config.cookieName, opts);
}

export async function findUserByToken(config, token) {
  const id = verifyToken(config, token);
  if (!id) return null;
  return User.findById(id).lean();
}

/** Requires a signed-in user. Sets req.user (a lean user document). */
export function requireAuth(config) {
  return async (req, _res, next) => {
    const user = await findUserByToken(config, req.cookies?.[config.cookieName]);
    if (!user) return next(unauthorized());
    req.user = user;
    next();
  };
}
