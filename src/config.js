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
    ...overrides,
  };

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
