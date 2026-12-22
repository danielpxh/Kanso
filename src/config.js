export function loadConfig(overrides = {}) {
  const env = process.env;
  const nodeEnv = env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';
  const isTest = nodeEnv === 'test';

  const config = {
    nodeEnv,
    isProduction,
    port: Number(env.PORT) || 3000,
    mongoUri: env.MONGODB_URI || '',
    jwtSecret: env.JWT_SECRET || '',
    jwtExpiresIn: '7d',
    cookieName: 'kanso_token',
    bcryptRounds: isTest ? 4 : 12,
    rateLimit: !isTest,
    // Public base URL for OAuth redirect URIs, e.g. https://project-kanso.up.railway.app.
    // When empty, it is worked out from each request.
    appUrl: (env.APP_URL || '').replace(/\/+$/, ''),
    oauth: {
      google: provider(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, {
        type: 'oidc',
        label: 'Google',
        issuer: 'https://accounts.google.com',
        scope: 'openid email profile',
      }),
      github: provider(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET, {
        type: 'github',
        label: 'GitHub',
        authorizeUrl: 'https://github.com/login/oauth/authorize',
        tokenUrl: 'https://github.com/login/oauth/access_token',
        apiUrl: 'https://api.github.com',
        scope: 'read:user user:email',
      }),
      sso: provider(env.OIDC_CLIENT_ID, env.OIDC_CLIENT_SECRET, {
        type: 'oidc',
        label: env.OIDC_LABEL || 'SSO',
        issuer: (env.OIDC_ISSUER || '').replace(/\/+$/, ''),
        scope: env.OIDC_SCOPES || 'openid email profile',
        // Some company identity providers (e.g. Microsoft Entra) do not send email_verified.
        // Set OIDC_TRUST_EMAIL=true only if your provider controls who owns each email.
        trustEmail: env.OIDC_TRUST_EMAIL === 'true',
      }),
    },
    // File attachments. Either CLOUDINARY_URL (cloudinary://key:secret@cloud)
    // or the three separate variables. Off when not set.
    cloudinary: cloudinaryConfig(env),
    ...overrides,
  };
  if (config.oauth.sso && !config.oauth.sso.issuer) {
    throw new Error('OIDC_ISSUER must be set when OIDC_CLIENT_ID is set.');
  }

  if (!config.jwtSecret) {
    if (isProduction) throw new Error('JWT_SECRET must be set in production.');
    config.jwtSecret = 'dev-only-secret-do-not-use-in-production';
  }
  if (isProduction && config.jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters in production.');
  }
  if (isProduction && !config.mongoUri) {
    throw new Error('MONGODB_URI must be set in production.');
  }

  return config;
}

/** A provider is on only when both its client id and secret are set. */
function provider(clientId, clientSecret, settings) {
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret, ...settings };
}

function cloudinaryConfig(env) {
  let cloudName = env.CLOUDINARY_CLOUD_NAME;
  let apiKey = env.CLOUDINARY_API_KEY;
  let apiSecret = env.CLOUDINARY_API_SECRET;
  if (env.CLOUDINARY_URL) {
    try {
      const url = new URL(env.CLOUDINARY_URL);
      cloudName = url.hostname;
      apiKey = decodeURIComponent(url.username);
      apiSecret = decodeURIComponent(url.password);
    } catch {
      throw new Error('CLOUDINARY_URL must look like cloudinary://<api_key>:<api_secret>@<cloud_name>.');
    }
  }
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}
