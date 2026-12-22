import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { User } from '../src/models.js';
import { signUp, startTestServer } from './helpers.js';

let t;
beforeAll(async () => {
  t = await startTestServer();
});
afterAll(() => t.stop());
beforeEach(() => t.reset());

const OLD = 'correct-horse-9'; // the password signUp() uses
const NEW = 'brand-new-pass!';

describe('account settings', () => {
  it('shows your own sign-in details only to you', async () => {
    const { agent } = await signUp(t.app, 'Ada');
    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.user).toMatchObject({ name: 'Ada', hasPassword: true, connected: [] });
    expect(JSON.stringify(me.body)).not.toMatch(/passwordHash|identities/);
  });

  it('changes the display name', async () => {
    const { agent, user } = await signUp(t.app, 'Ada');
    const res = await agent.patch('/api/auth/me').send({ name: '  Ada Lovelace  ' }).expect(200);
    expect(res.body.user).toMatchObject({ id: user.id, name: 'Ada Lovelace' });
    expect((await agent.get('/api/auth/me')).body.user.name).toBe('Ada Lovelace');
  });

  it('validates the name and refuses other fields', async () => {
    const { agent, email } = await signUp(t.app, 'Ada');
    await agent.patch('/api/auth/me').send({ name: '   ' }).expect(400);
    await agent.patch('/api/auth/me').send({ name: 'x'.repeat(61) }).expect(400);
    await agent.patch('/api/auth/me').send({ name: 'Ada', email: 'evil@example.com' }).expect(400);
    await agent.patch('/api/auth/me').send({ name: 'Ada', passwordHash: 'x' }).expect(400);
    expect((await agent.get('/api/auth/me')).body.user.email).toBe(email);
  });

  it('needs you to be signed in', async () => {
    await request(t.app).patch('/api/auth/me').send({ name: 'Nope' }).expect(401);
    await request(t.app).put('/api/auth/me/password').send({ newPassword: NEW }).expect(401);
  });

  it('changes the password only with the right current password', async () => {
    const { agent, email } = await signUp(t.app, 'Ada');
    const wrong = await agent.put('/api/auth/me/password').send({ currentPassword: 'not-it-at-all', newPassword: NEW }).expect(400);
    expect(wrong.body.error).toBe('Current password is incorrect.');
    await agent.put('/api/auth/me/password').send({ newPassword: NEW }).expect(400); // current missing
    await agent.put('/api/auth/me/password').send({ currentPassword: OLD, newPassword: 'weakpassword' }).expect(400);
    const same = await agent.put('/api/auth/me/password').send({ currentPassword: OLD, newPassword: OLD }).expect(400);
    expect(same.body.error).toMatch(/different/);

    await agent.put('/api/auth/me/password').send({ currentPassword: OLD, newPassword: NEW }).expect(200);
    await request(t.app).post('/api/auth/login').send({ email, password: OLD }).expect(401);
    await request(t.app).post('/api/auth/login').send({ email, password: NEW }).expect(200);
  });

  it('lets a Google or GitHub account add a password, then asks for it next time', async () => {
    await User.create({ name: 'Gus', email: 'gus@example.com', identities: [{ key: 'github:5', provider: 'github' }] });
    // Sign in as Gus the way the sign-in callback does.
    const { setAuthCookie } = await import('../src/auth.js');
    const gus = await User.findOne({ email: 'gus@example.com' });
    const fake = { cookie: (name, value) => (fake.value = `${name}=${value}`) };
    setAuthCookie(fake, t.config, gus._id);
    const agent = request.agent(t.app);
    agent.set('Cookie', fake.value);

    const before = await agent.get('/api/auth/me').expect(200);
    expect(before.body.user).toMatchObject({ hasPassword: false, connected: ['github'] });

    const set = await agent.put('/api/auth/me/password').send({ newPassword: NEW }).expect(200);
    expect(set.body.user.hasPassword).toBe(true);
    await request(t.app).post('/api/auth/login').send({ email: 'gus@example.com', password: NEW }).expect(200);

    // Now that a password exists, changing it needs the current one.
    await agent.put('/api/auth/me/password').send({ newPassword: 'another-pass-1!' }).expect(400);
  });
});
