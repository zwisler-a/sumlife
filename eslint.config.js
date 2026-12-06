import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import prettier from 'eslint-config-prettier';

/** Globals provided by the PocketBase JSVM (pb_hooks / pb_migrations). */
const pocketbaseGlobals = Object.fromEntries(
  [
    '$app',
    '$apis',
    '$os',
    '$security',
    '$http',
    '$filesystem',
    '$template',
    '$mails',
    '$dbx',
    '$filepath',
    '__hooks',
    'routerAdd',
    'routerUse',
    'cronAdd',
    'cronRemove',
    'migrate',
    'require',
    'module',
    'sleep',
    'toString',
    'toBytes',
    'readerToString',
    'arrayOf',
    'unmarshal',
    'Record',
    'Collection',
    'Field',
    'TextField',
    'NumberField',
    'BoolField',
    'DateField',
    'AutodateField',
    'JSONField',
    'RelationField',
    'SelectField',
    'FileField',
    'EmailField',
    'URLField',
    'DynamicModel',
    'DateTime',
    'Timezone',
    'ApiError',
    'ValidationError',
    'NotFoundError',
    'BadRequestError',
    'ForbiddenError',
    'UnauthorizedError',
    'TooManyRequestsError',
    'InternalServerError',
    'onBootstrap',
    'onServe',
    'onRecordUpdateRequest',
    'onRecordCreateRequest',
    'onRecordDeleteRequest',
    'onRecordCreate',
    'onRecordUpdate',
    'onRecordAfterCreateSuccess',
    'onRecordAfterUpdateSuccess',
    'onRecordAfterDeleteSuccess',
    'onRecordsListRequest',
    'onRecordViewRequest',
    'onCollectionUpdate',
    'onRecordAuthWithOAuth2Request',
    'console',
  ].map((name) => [name, 'readonly']),
);

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/dev-dist/**',
      'server/bin/**',
      'server/pb_data/**',
      'android/**',
      'test-results/**',
      'playwright-report/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '.claude/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    languageOptions: { globals: globals.browser },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // providers/hooks live next to their components; fast-refresh granularity is not worth splitting files
      'react-refresh/only-export-components': 'off',
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    files: [
      'server/pb_hooks/**/*.js',
      'server/pb_migrations/**/*.js',
      'e2e/scripts/pb_migrations_e2e/**/*.js',
    ],
    languageOptions: { sourceType: 'script', globals: pocketbaseGlobals },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
      '@typescript-eslint/triple-slash-reference': 'off',
      'no-var': 'off',
    },
  },
  {
    files: [
      '**/scripts/**/*.{js,mjs}',
      'e2e/**/*.{js,mjs,ts}',
      '*.config.{js,ts}',
      '**/*.config.{js,ts}',
    ],
    languageOptions: { globals: globals.node },
  },
  prettier,
);
