import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist', 'demo-dist', 'server-dist', 'node_modules', '*.dc.html', 'altcoin-rotation-intelligence.html'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      // The repository boundary, enforced rather than documented.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/node_modules/**', 'axios', 'ws', 'binance*', '@binance/*'],
              message:
                'Components must not reach an exchange or a transport directly. Go through RotationRepository.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['server/**/*.ts', 'scripts/**/*.ts', 'vite.config.ts'],
    languageOptions: { globals: globals.node },
    rules: {
      'no-restricted-imports': 'off',
      'react-hooks/rules-of-hooks': 'off',
      'react-refresh/only-export-components': 'off',
    },
  },
  {
    // Only repository adapters and contracts may depend on exchange modules.
    files: ['handoff/**/*.ts', 'src/data/public-feed.ts', 'src/data/public-books.ts', 'src/data/public-market.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // Shared modules export helpers next to components by design; the
    // fast-refresh rule is aimed at route/page files.
    files: ['src/components/**/*.tsx', 'src/design/**/*.ts', 'src/data/**/*.tsx'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
)
