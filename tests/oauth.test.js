import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { User } from '../src/models.js';
import { signUp, startTestServer } from './helpers.js';

/**
 * A tiny fake sign-in provider: an OIDC issuer (used as "sso") plus GitHub-style endpoints.
 * Tests hand it a profile for each code, like a person finishing sign-in at the provider.
 */
async function startFakeProvider() {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  const codes = new Map(); // code -> { challenge, redirectUri, profile }
  const tokens = new Map(); // access token -> profile
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  app.get('/.well-known/openid-configuration', (_req, res) =>
    res.json({
      issuer: base,
      authorization_endpoint: `${base}/authorize`,
      token_endpoint: `${base}/token`,
      userinfo_endpoint: `${base}/userinfo`,
      token_endpoint_auth_methods_supported: ['client_secret_post'],
    }),
  );

  function exchange(req, res) {
    const { code, code_verifier: verifier, redirect_uri: redirectUri, client_id: id, client_secret: secret } = req.body;
    const entry = codes.get(code);
    codes.delete(code); // one use only
    const challenge = crypto.createHash('sha256').update(String(verifier)).digest('base64url');
    if (id !== 'client-id' || secret !== 'client-secret' || !entry || entry.challenge !== challenge || entry.redirectUri !== redirectUri) {
      return res.status(400).json({ error: 'invalid_grant' });
    }
    const token = crypto.randomBytes(8).toString('hex');
    tokens.set(token, entry.profile);
    res.json({ access_token: token, token_type: 'Bearer' });
  }
  const bearer = (req) => tokens.get(String(req.get('authorization')).replace('Bearer ', ''));

  app.post('/token', exchange);
  app.get('/userinfo', (req, res) => (bearer(req) ? res.json(bearer(req)) : res.status(401).json({ error: 'invalid_token' })));

  app.post('/gh/access_token', exchange);
  app.get('/gh/api/user', (req, res) => (bearer(req) ? res.json(bearer(req).user) : res.status(401).end()));
  app.get('/gh/api/user/emails', (req, res) => (bearer(req) ? res.json(bearer(req).emails) : res.status(401).end()));

  return {
    base,
    /** Records what the provider would return for the next code. */
    issueCode(authorizeLocation, profile) {
      const url = new URL(authorizeLocation);
      const code = crypto.randomBytes(8).toString('hex');
      codes.set(code, { challenge: url.searchParams.get('code_challenge'), redirectUri: url.searchParams.get('redirect_uri'), profile });
      return { code, state: url.searchParams.get('state') };
    },
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}

describe('Google, GitHub and SSO sign-in', () => {
  let t;
  let fake;

  beforeAll(async () => {
    fake = await startFakeProvider();
    t = await startTestServer({
      // Supertest uses a new port per request, so pin the base URL like APP_URL does in production.
      appUrl: 'http://kanso.test',
      oauth: {
        google: null,
        sso: { type: 'oidc', label: 'Acme SSO', issuer: fake.base, scope: 'openid email profile', clientId: 'client-id', clientSecret: 'client-secret' },
        github: {
          type: 'github',
          label: 'GitHub',
          authorizeUrl: `${fake.base}/gh/authorize`,
          tokenUrl: `${fake.base}/gh/access_token`,
          apiUrl: `${fake.base}/gh/api`,
          scope: 'read:user user:email',
          clientId: 'client-id',
          clientSecret: 'client-secret',
        },
      },
    });
  });
  afterAll(async () => {
    await t.stop();
    await fake.stop();
  });
  beforeEach(() => t.reset());

  /** Runs start -> provider -> callback and returns the agent and the final redirect. */
  async function signIn(provider, profile, { agent = request.agent(t.app), tamper } = {}) {
    const start = await agent.get(`/api/auth/${provider}/start`).expect(303);
    expect(start.headers.location.startsWith(fake.base)).toBe(true);
    let { code, state } = fake.issueCode(start.headers.location, profile);
    if (tamper === 'state') state = 'not-the-state';
    const query = tamper === 'denied' ? { error: 'access_denied', state } : { code, state };
    const done = await agent.get(`/api/auth/${provider}/callback`).query(query).expect(303);
    return { agent, location: done.headers.location };
  }

  const ssoProfile = (over = {}) => ({ sub: 'acme-42', email: 'Pat@Acme.test', email_verified: true, name: 'Pat Lee', ...over });

  it('lists only the providers that are set up', async () => {
    const res = await request(t.app).get('/api/auth/providers').expect(200);
    expect(res.body.providers).toEqual([
      { id: 'github', label: 'GitHub' },
      { id: 'sso', label: 'Acme SSO' },
    ]);
  });

  it('sends people to the provider with state and PKCE', async () => {
    const res = await request(t.app).get('/api/auth/sso/start').expect(303);
    const url = new URL(res.headers.location);
    expect(url.origin + url.pathname).toBe(`${fake.base}/authorize`);
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toMatch(/^[\w-]{20,}$/);
    expect(url.searchParams.get('redirect_uri')).toMatch(/\/api\/auth\/sso\/callback$/);
    expect(res.headers['set-cookie'].join(';')).toMatch(/kanso_oauth=.*HttpOnly/);
  });

  it('creates an account on first SSO sign-in and signs in', async () => {
    const { agent, location } = await signIn('sso', ssoProfile());
    expect(location).toBe('/#/');
    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.user).toMatchObject({ name: 'Pat Lee', email: 'pat@acme.test' });

    // Signing in again finds the same account.
    const again = await signIn('sso', ssoProfile());
    const me2 = await again.agent.get('/api/auth/me').expect(200);
    expect(me2.body.user.id).toBe(me.body.user.id);
    expect(await User.countDocuments()).toBe(1);
  });

  it('links to an existing password account with the same verified email', async () => {
    const { user, email } = await signUp(t.app, 'Pat');
    const { agent } = await signIn('sso', ssoProfile({ email }));
    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.user.id).toBe(user.id);
    // The password still works too.
    await request(t.app).post('/api/auth/login').send({ email, password: 'correct-horse-9' }).expect(200);
  });

  it('refuses an unverified email and creates nothing', async () => {
    const { location } = await signIn('sso', ssoProfile({ email_verified: false }));
    expect(location).toBe('/?auth_error=unverified');
    expect(await User.countDocuments()).toBe(0);
  });

  it('refuses a callback whose state does not match', async () => {
    const { location } = await signIn('sso', ssoProfile(), { tamper: 'state' });
    expect(location).toBe('/?auth_error=mismatch');
    expect(await User.countDocuments()).toBe(0);
  });

  it('refuses a callback with no sign-in in progress', async () => {
    const res = await request(t.app).get('/api/auth/sso/callback').query({ code: 'x', state: 'y' }).expect(303);
    expect(res.headers.location).toBe('/?auth_error=expired');
  });

  it('handles a cancelled sign-in', async () => {
    const { location } = await signIn('sso', ssoProfile(), { tamper: 'denied' });
    expect(location).toBe('/?auth_error=cancelled');
  });

  it('signs in with GitHub using the primary verified email', async () => {
    const profile = {
      user: { id: 777, login: 'octo', name: null },
      emails: [
        { email: 'old@octo.test', primary: false, verified: true },
        { email: 'Octo@Octo.test', primary: true, verified: true },
      ],
    };
    const { agent, location } = await signIn('github', profile);
    expect(location).toBe('/#/');
    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.user).toMatchObject({ name: 'octo', email: 'octo@octo.test' });

    // Same GitHub account with a new email is still the same Kanso user.
    const changed = { ...profile, emails: [{ email: 'new@octo.test', primary: true, verified: true }] };
    const again = await signIn('github', changed);
    expect((await again.agent.get('/api/auth/me').expect(200)).body.user.id).toBe(me.body.user.id);
  });

  it('refuses a GitHub account with no verified email', async () => {
    const profile = { user: { id: 9, login: 'ghost' }, emails: [{ email: 'g@x.test', primary: true, verified: false }] };
    const { location } = await signIn('github', profile);
    expect(location).toBe('/?auth_error=unverified');
  });

  it('returns 404 for unknown or disabled providers', async () => {
    await request(t.app).get('/api/auth/google/start').expect(404);
    await request(t.app).get('/api/auth/constructor/start').expect(404);
    await request(t.app).get('/api/auth/nope/callback').expect(404);
  });
});
