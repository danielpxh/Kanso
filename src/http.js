import { z } from 'zod';

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const badRequest = (msg, details) => new HttpError(400, msg, details);
export const unauthorized = (msg = 'Please sign in.') => new HttpError(401, msg);
export const forbidden = (msg = 'You do not have permission to do that.') => new HttpError(403, msg);
export const notFound = (msg = 'Not found.') => new HttpError(404, msg);
export const conflict = (msg) => new HttpError(409, msg);

/** Validates req[part] against a zod schema and replaces it with the parsed value. */
export function validate(schema, part = 'body') {
  return (req, _res, next) => {
    const result = schema.safeParse(req[part] ?? {});
    if (!result.success) {
      const details = result.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      }));
      return next(badRequest('Validation failed.', details));
    }
    if (part === 'body') req.body = result.data;
    else req.valid = { ...req.valid, [part]: result.data };
    next();
  };
}

export const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

/** Validates route params named in `names` as Mongo ObjectIds. */
export function validIds(...names) {
  return (req, _res, next) => {
    for (const name of names) {
      if (!objectId.safeParse(req.params[name]).success) return next(notFound());
    }
    next();
  };
}

export function apiNotFound(_req, _res, next) {
  next(notFound('Route not found.'));
}

export function errorHandler(err, req, res, _next) {
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body is not valid JSON.' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large.' });
  }
  if (err instanceof HttpError) {
    const body = { error: err.message };
    if (err.details) body.details = err.details;
    return res.status(err.status).json(body);
  }
  if (err?.code === 11000) {
    return res.status(409).json({ error: 'That record already exists.' });
  }
  console.error(`[error] ${req.method} ${req.originalUrl}`, err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
}
