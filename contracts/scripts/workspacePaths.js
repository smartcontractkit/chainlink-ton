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

const resolveFilename = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  const match = SPECIFIER.exec(request)
  return resolveFilename.call(
    this,
    match ? path.join(PACKAGES_DIR, match[1], 'src', match[2] ?? 'index') : request,
    ...rest,
  )
}
