// ESLint (flat config): recommended JS + TypeScript rules, with formatting left to Prettier.
import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  // Fixtures are Pixelblaze patterns (a JavaScript subset with its own built-ins), not app code.
  { ignores: ['node_modules/', 'tests/fixtures/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      eqeqeq: ['error', 'always'],
      'no-console': 'warn',
      'prefer-const': 'error',
    },
  },
  { files: ['tests/**', 'scripts/**'], languageOptions: { globals: { ...globals.node } }, rules: { 'no-console': 'off' } },
  prettier
)
