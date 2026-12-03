// Resolves `@chainlink/ton*-contracts` package specifiers to the sources under `packages/*/src` for
// scripts that run through ts-node (jest and tsc resolve them through `moduleNameMapper` and
// tsconfig `paths`).
//
//   node --require ts-node/register/transpile-only --require ./scripts/workspacePaths.js <script>
//
// `yarn start` already loads it for `blueprint run`.
const Module = require('module')
const path = require('path')

const PACKAGES_DIR = path.resolve(__dirname, '..', '..', 'packages')
// `@chainlink/ton-ccip-contracts` is the package root, `@chainlink/ton-ccip-contracts/bindings/Router`
// a file in it.
const SPECIFIER = /^@chainlink\/(ton(?:-[a-z]+)*-contracts)(?:\/(.+))?$/

// The sources under `packages/` write the extension Node ESM needs on their relative imports
// (`./x.js`), and the file is `x.ts`.
const RELATIVE_JS = /^(\.{1,2}\/.*)\.js$/

const resolveFilename = Module._resolveFilename
Module._resolveFilename = function (request, parent, ...rest) {
  const match = SPECIFIER.exec(request)
  if (match) {
    request = path.join(PACKAGES_DIR, match[1], 'src', match[2] ?? 'index')
  } else if (RELATIVE_JS.test(request) && parent?.filename?.startsWith(PACKAGES_DIR + path.sep)) {
    request = request.replace(RELATIVE_JS, '$1')
  }
  return resolveFilename.call(this, request, parent, ...rest)
}
