import { Router } from 'express';
import { setAuthCookie } from '../auth.js';
import {
  OAuthError,
  authorizationUrl,
  enabledProviders,
  fetchProfile,
  newFlow,
  readStateCookie,
  setStateCookie,
  signInWithProvider,
} from '../oauth.js';

/** Sign in with Google, GitHub or an OIDC SSO provider. */
export function oauthRoutes(config) {
  const router = Router();

  // Own keys only, so names like "constructor" do not match.
  const findProvider = (id) => (Object.hasOwn(config.oauth ?? {}, id) ? config.oauth[id] : null);
  const baseUrl = (req) => config.appUrl || `${req.protocol}://${req.get('host')}`;
  const redirectUri = (req, id) => `${baseUrl(req)}/api/auth/${id}/callback`;

  // Only ever redirect to our own page, with a short error code (never free text).
  function fail(res, id, err) {
    const code = err instanceof OAuthError ? err.code : 'failed';
    if (!(err instanceof OAuthError)) console.error(`[oauth] ${id} sign-in failed`, err);
    else if (!['cancelled', 'expired', 'mismatch'].includes(code)) console.warn(`[oauth] ${id}: ${err.message}`);
    res.redirect(303, `/?auth_error=${code}`);
  }

  router.get('/providers', (_req, res) => {
    // Also says whether file uploads are set up, so the client can show or hide them.
    res.json({ providers: enabledProviders(config), uploads: Boolean(config.cloudinary) });
  });

  router.get('/:provider/start', async (req, res, next) => {
    const id = req.params.provider;
    const provider = findProvider(id);
    if (!provider) return next();
    try {
      const flow = newFlow();
      const url = await authorizationUrl(provider, { redirectUri: redirectUri(req, id), flow });
      setStateCookie(res, config, id, flow);
      res.redirect(303, url);
    } catch (err) {
      fail(res, id, err);
    }
  });

  router.get('/:provider/callback', async (req, res, next) => {
    const id = req.params.provider;
    const provider = findProvider(id);
    if (!provider) return next();
    try {
      const verifier = readStateCookie(req, res, config, id);
      if (req.query.error) {
        throw new OAuthError(req.query.error === 'access_denied' ? 'cancelled' : 'rejected', `provider error: ${String(req.query.error).slice(0, 80)}`);
      }
      const code = String(req.query.code ?? '');
      if (!code || code.length > 2048) throw new OAuthError('rejected', 'missing or oversized code');

      const profile = await fetchProfile(provider, { code, redirectUri: redirectUri(req, id), verifier });
      const user = await signInWithProvider(id, provider, profile);
      setAuthCookie(res, config, user._id);
      res.redirect(303, '/#/');
    } catch (err) {
      fail(res, id, err);
    }
  });

  return router;
}
