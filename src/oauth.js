import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { User } from './models.js';

/**
 * A sign-in failure with a short code. Only the code goes into the redirect URL;
 * the client maps it to a message, so a crafted link cannot show arbitrary text.
 */
export class OAuthError extends Error {
  constructor(code, detail = code) {
    super(detail);
    this.code = code;
  }
}

const TIMEOUT = 10_000;
const STATE_COOKIE = 'kanso_oauth';

const ORDER = ['google', 'github', 'sso'];

/** Providers that are set up, in a fixed button order. */
export function enabledProviders(config) {
  return ORDER.filter((id) => config.oauth?.[id]).map((id) => ({ id, label: config.oauth[id].label }));
}

/* ---------------- State cookie (CSRF + PKCE) ---------------- */

export function newFlow() {
  const state = crypto.randomBytes(24).toString('base64url');
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { state, verifier, challenge };
}

export function setStateCookie(res, config, providerId, flow) {
  const token = jwt.sign({ p: providerId, s: flow.state, v: flow.verifier }, config.jwtSecret, { expiresIn: '10m', algorithm: 'HS256' });
  res.cookie(STATE_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: config.isProduction, path: '/api/auth', maxAge: 10 * 60 * 1000 });
}

/** Returns the PKCE verifier if the callback's state matches the cookie, else throws. */
export function readStateCookie(req, res, config, providerId) {
  const token = req.cookies?.[STATE_COOKIE];
  res.clearCookie(STATE_COOKIE, { httpOnly: true, sameSite: 'lax', secure: config.isProduction, path: '/api/auth' });
  let data;
  try {
    data = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw new OAuthError('expired');
  }
  const given = Buffer.from(String(req.query.state ?? ''));
  const expected = Buffer.from(String(data.s));
  const ok = data.p === providerId && given.length === expected.length && crypto.timingSafeEqual(given, expected);
  if (!ok) throw new OAuthError('mismatch');
  return data.v;
}

/* ---------------- HTTP helpers ---------------- */

async function http(url, options = {}) {
  let res;
  try {
    res = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT) });
  } catch (err) {
    throw new OAuthError('unreachable', `${new URL(url).origin}: ${err.message}`);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`[oauth] ${options.method ?? 'GET'} ${new URL(url).origin}${new URL(url).pathname} -> ${res.status} ${body.error ?? ''}`);
    throw new OAuthError('rejected');
  }
  return body;
}

const discoveryCache = new Map();

async function discover(issuer) {
  const hit = discoveryCache.get(issuer);
  if (hit && hit.expires > Date.now()) return hit.doc;
  const doc = await http(`${issuer}/.well-known/openid-configuration`);
  if (String(doc.issuer).replace(/\/+$/, '') !== issuer || !doc.authorization_endpoint || !doc.token_endpoint || !doc.userinfo_endpoint) {
    throw new OAuthError('setup', `Bad OIDC discovery document from ${issuer}`);
  }
  discoveryCache.set(issuer, { doc, expires: Date.now() + 60 * 60 * 1000 });
  return doc;
}

/* ---------------- Flows ---------------- */

export async function authorizationUrl(provider, { redirectUri, flow }) {
  const params = {
    client_id: provider.clientId,
    redirect_uri: redirectUri,
    scope: provider.scope,
    state: flow.state,
    code_challenge: flow.challenge,
    code_challenge_method: 'S256',
  };
  let base;
  if (provider.type === 'github') {
    base = provider.authorizeUrl;
  } else {
    base = (await discover(provider.issuer)).authorization_endpoint;
    params.response_type = 'code';
    if (provider.issuer === 'https://accounts.google.com') params.prompt = 'select_account';
  }
  const url = new URL(base);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

/** Exchanges the code and returns { subject, email, emailVerified, name }. */
export async function fetchProfile(provider, { code, redirectUri, verifier }) {
  if (provider.type === 'github') return githubProfile(provider, { code, redirectUri, verifier });

  const doc = await discover(provider.issuer);
  const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier });
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
  const methods = doc.token_endpoint_auth_methods_supported;
  if (Array.isArray(methods) && !methods.includes('client_secret_post') && methods.includes('client_secret_basic')) {
    const basic = `${encodeURIComponent(provider.clientId)}:${encodeURIComponent(provider.clientSecret)}`;
    headers.Authorization = `Basic ${Buffer.from(basic).toString('base64')}`;
  } else {
    form.set('client_id', provider.clientId);
    form.set('client_secret', provider.clientSecret);
  }
  const token = await http(doc.token_endpoint, { method: 'POST', headers, body: form });
  if (!token.access_token) throw new OAuthError('rejected', 'No access_token in token response');

  const info = await http(doc.userinfo_endpoint, { headers: { Authorization: `Bearer ${token.access_token}`, Accept: 'application/json' } });
  if (!info.sub) throw new OAuthError('rejected', 'No sub in userinfo response');
  return {
    subject: String(info.sub),
    email: info.email ?? null,
    emailVerified: info.email_verified === true || info.email_verified === 'true',
    name: info.name || [info.given_name, info.family_name].filter(Boolean).join(' ') || null,
  };
}

async function githubProfile(provider, { code, redirectUri, verifier }) {
  const form = new URLSearchParams({
    client_id: provider.clientId,
    client_secret: provider.clientSecret,
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
  const token = await http(provider.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form,
  });
  if (!token.access_token) throw new OAuthError('rejected', `GitHub token error: ${token.error ?? 'none'}`);

  const headers = { Authorization: `Bearer ${token.access_token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'Kanso' };
  const [user, emails] = await Promise.all([http(`${provider.apiUrl}/user`, { headers }), http(`${provider.apiUrl}/user/emails`, { headers })]);
  const list = Array.isArray(emails) ? emails : [];
  const best = list.find((e) => e.primary && e.verified) ?? list.find((e) => e.verified) ?? list.find((e) => e.primary);
  return {
    subject: String(user.id),
    email: best?.email ?? null,
    emailVerified: best?.verified === true,
    name: user.name || user.login || null,
  };
}

/**
 * Finds or creates the Kanso user for a provider account.
 * Links to an existing account with the same email only when the provider says the email is verified.
 */
export async function signInWithProvider(providerId, provider, profile) {
  const key = `${providerId}:${profile.subject}`;
  const linked = await User.findOne({ 'identities.key': key });
  if (linked) return linked;

  if (!profile.email) throw new OAuthError('no_email');
  if (!profile.emailVerified && !provider.trustEmail) {
    throw new OAuthError('unverified');
  }
  const email = String(profile.email).trim().toLowerCase();
  const identity = { key, provider: providerId };

  const existing = await User.findOneAndUpdate({ email }, { $addToSet: { identities: identity } }, { returnDocument: 'after' });
  if (existing) return existing;

  const name = (profile.name || email.split('@')[0]).trim().slice(0, 60) || 'New user';
  try {
    return await User.create({ name, email, identities: [identity] });
  } catch (err) {
    // Two sign-ins at the same moment: the other one created the account first.
    if (err?.code === 11000) {
      const again = await User.findOne({ $or: [{ 'identities.key': key }, { email }] });
      if (again) return again;
    }
    throw err;
  }
}
