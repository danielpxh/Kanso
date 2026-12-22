import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/', '.data/', 'coverage/'] },
  js.configs.recommended,
  {
    files: ['src/**/*.js', 'tests/**/*.js', 'scripts/**/*.js', '*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: globals.node },
  },
  {
    files: ['public/js/**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.browser, io: 'readonly' } },
  },
  {
    files: ['public/js/theme.js'],
    languageOptions: { sourceType: 'script' },
  },
  {
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-unused-expressions': 'off',
    },
  },
];
