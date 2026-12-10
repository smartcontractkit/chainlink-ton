import tsParser from '@typescript-eslint/parser'
import importPlugin from 'eslint-plugin-import'

export default [
  { ignores: ['**/dist/**', '.typeroots/**'] },
  {
    files: ['**/*.ts'],
    // The generated bindings carry eslint-disable headers meant for other lint setups
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    languageOptions: { parser: tsParser, sourceType: 'module' },
    plugins: { import: importPlugin },
    rules: {
      // Node ESM resolves a relative import exactly as written, so it has to carry its extension
      'import/extensions': ['error', 'always', { ignorePackages: true, checkTypeImports: true }],
      // The packages also run in browsers
      'import/no-nodejs-modules': 'error',
      // Every package a source imports is declared in the package.json of its own package
      'import/no-extraneous-dependencies': [
        'error',
        { devDependencies: false, includeTypes: true },
      ],
    },
  },
]
