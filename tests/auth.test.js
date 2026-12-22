import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { signUp, startTestServer } from './helpers.js';

let t;
beforeAll(async () => {
  t = await startTestServer();
});
afterAll(() => t.stop());
beforeEach(() => t.reset());

describe('auth', () => {
  it('registers a user, sets an httpOnly cookie and never returns the hash', async () => {
    const res = await request(t.app)
      .post('/api/auth/register')
      .send({ name: 'Ada', email: 'ADA@Example.com', password: 'longenough1' })
      .expect(201);
    expect(res.body.user).toEqual({ id: expect.any(String), name: 'Ada', email: 'ada@example.com' });
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);
    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toMatch(/kanso_token=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  it('rejects a duplicate email with 409', async () => {
    const body = { name: 'Ada', email: 'ada@example.com', password: 'longenough1' };
    await request(t.app).post('/api/auth/register').send(body).expect(201);
    const res = await request(t.app).post('/api/auth/register').send({ ...body, email: 'Ada@Example.com' }).expect(409);
    expect(res.body.error).toMatch(/already exists/);
  });

  it('validates input and rejects unknown fields', async () => {
    const bad = await request(t.app).post('/api/auth/register').send({ name: '', email: 'nope', password: 'short' }).expect(400);
    expect(bad.body.error).toBe('Validation failed.');
    expect(bad.body.details.map((d) => d.path)).toEqual(expect.arrayContaining(['name', 'email', 'password']));

    await request(t.app)
      .post('/api/auth/register')
      .send({ name: 'Ada', email: 'ada@example.com', password: 'longenough1', isAdmin: true })
      .expect(400);
  });

  it('returns 400 for malformed JSON', async () => {
    const res = await request(t.app).post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":').expect(400);
    expect(res.body.error).toMatch(/not valid JSON/);
  });

  it('logs in with the right password only', async () => {
    const { email } = await signUp(t.app, 'Grace');
    await request(t.app).post('/api/auth/login').send({ email, password: 'wrong-password' }).expect(401);
    await request(t.app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'whatever1' }).expect(401);
    const ok = await request(t.app).post('/api/auth/login').send({ email, password: 'correct-horse-9' }).expect(200);
    expect(ok.body.user.email).toBe(email);
    expect(ok.headers['set-cookie'][0]).toMatch(/kanso_token=/);
  });

  it('protects /me and ends the session on logout', async () => {
    await request(t.app).get('/api/auth/me').expect(401);
    const { agent, user } = await signUp(t.app, 'Linus');
    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.user.id).toBe(user.id);
    await agent.post('/api/auth/logout').expect(204);
    await agent.get('/api/auth/me').expect(401);
  });

  it('rejects a tampered token', async () => {
    const { cookie } = await signUp(t.app, 'Mallory');
    const tampered = cookie.slice(0, -3) + 'abc';
    await request(t.app).get('/api/boards').set('Cookie', tampered).expect(401);
  });

  it('serves a health check and JSON 404s for unknown API routes', async () => {
    await request(t.app).get('/api/health').expect(200, { ok: true });
    const res = await request(t.app).get('/api/nope').expect(404);
    expect(res.body.error).toBe('Route not found.');
  });
});
