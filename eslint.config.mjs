import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['app/vendor/'] },
  js.configs.recommended,
  { rules: { eqeqeq: 'error', 'no-eval': 'error', 'no-implied-eval': 'error' } },
  { files: ['app/js/**'], languageOptions: { globals: globals.browser } },
  { files: ['scripts/**', 'tests/**', 'supabase/functions/**', '*.mjs'], languageOptions: { globals: globals.node } },
  { files: ['tests/e2e/**'], languageOptions: { globals: globals.browser } },
];
