import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  // The Liquid Glass registry is installed byte-for-byte and must not be edited;
  // its hooks/refresh rules are the kit's own, so keep it out of app lint.
  // Vendored component kits keep their upstream file layout and export surface.
  globalIgnores(['dist', 'coverage', 'src/components/liquid-glass']),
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
      'no-control-regex': 'off',
      'no-empty-pattern': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-empty-object-type': 'off',
      '@typescript-eslint/no-unused-vars': ['error', {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^[A-Z_]',
        caughtErrors: 'none',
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
    // Enforce single integration points for vendored kits and Zustand state.
    // Note: in ESLint flat config, later matching blocks replace `no-restricted-imports`
    // rather than merging, so all active import boundaries live together here and
    // narrow overrides below re-declare the remaining boundaries.
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      'src/components/liquid-glass/**',
      'src/components/glass/**',
      'src/components/PreviewModeControls.tsx',
      'src/styles/glisse-layer.ts',
      'src/state/**',
    ],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [
          {
            name: 'glisse/styles.css',
            message: 'Glisse styles are injected once through src/styles/glisse-layer.ts.',
          },
          {
            name: '@zakisheriff/liquid-glass',
            message: 'Use the vendored Liquid Glass kit via @/components/glass.',
          },
        ],
        patterns: [
          {
            group: ['glisse/styles.css*'],
            message: 'Glisse styles are injected once through src/styles/glisse-layer.ts.',
          },
          {
            group: ['@/state/*', '../state/*', './state/*'],
            message: 'Import Zustand stores from the @/state barrel instead of deep-importing store files.',
          },
          {
            group: ['@/components/liquid-glass', '@/components/liquid-glass/*'],
            message: 'Import glass primitives from @/components/glass.',
          },
        ],
      }],
    },
  },
  {
    // Adapter and documented GlassTabs exception may import from liquid-glass,
    // but still follow the glisse-layer and state-barrel boundaries.
    files: [
      'src/components/glass/**/*.{ts,tsx}',
      'src/components/PreviewModeControls.tsx',
    ],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [
          {
            name: 'glisse/styles.css',
            message: 'Glisse styles are injected once through src/styles/glisse-layer.ts.',
          },
          {
            name: '@zakisheriff/liquid-glass',
            message: 'Use the vendored Liquid Glass kit via @/components/glass.',
          },
        ],
        patterns: [
          {
            group: ['glisse/styles.css*'],
            message: 'Glisse styles are injected once through src/styles/glisse-layer.ts.',
          },
          {
            group: ['@/state/*', '../state/*', './state/*'],
            message: 'Import Zustand stores from the @/state barrel instead of deep-importing store files.',
          },
        ],
      }],
    },
  },
  {
    // Store modules may import sibling store files, but not vendored CSS/kits.
    files: ['src/state/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [
          {
            name: 'glisse/styles.css',
            message: 'Glisse styles are injected once through src/styles/glisse-layer.ts.',
          },
          {
            name: '@zakisheriff/liquid-glass',
            message: 'Use the vendored Liquid Glass kit via @/components/glass.',
          },
        ],
        patterns: [
          {
            group: ['glisse/styles.css*'],
            message: 'Glisse styles are injected once through src/styles/glisse-layer.ts.',
          },
          {
            group: ['@/components/liquid-glass', '@/components/liquid-glass/*'],
            message: 'Import glass primitives from @/components/glass.',
          },
        ],
      }],
    },
  },
])
