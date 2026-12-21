import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', 'coverage']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      ...tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 'latest',
      globals: globals.browser,
      parserOptions: {
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': ['error', {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^[A-Z_]',
        caughtErrors: 'all',
        caughtErrorsIgnorePattern: '^_',
        ignoreRestSiblings: true,
      }],
      'no-restricted-globals': ['error', {
        name: 'confirm',
        message: 'Use ConfirmDialog instead of window.confirm.',
      }],
      'no-restricted-properties': ['error', {
        object: 'window',
        property: 'confirm',
        message: 'Use ConfirmDialog instead of window.confirm.',
      }],
    },
  },
  {
    // Enforce the Zustand state barrel boundary outside src/state/.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/state/**'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          {
            group: ['@/state/*', '../state/*', './state/*'],
            message: 'Import Zustand stores from the @/state barrel instead of deep-importing store files.',
          },
        ],
      }],
    },
  },
])
