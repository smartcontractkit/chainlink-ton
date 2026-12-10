// Checks the built packages under `packages/` the way a consumer sees them. Run after
// `yarn build:packages`, from `contracts/` as `yarn check:packages`.
//
// 1. Node: every export of the package loads as an ES module.
// 2. Browser: all of them bundle for a browser, so none pulls in a Node built-in module.
// 3. `publint` and `attw` (are the types wrong) lint the packed tarball.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const here = path.dirname(fileURLToPath(import.meta.url))
const packagesDir = path.resolve(here, '..', '..', 'packages')
const bin = (name) => path.join(here, 'node_modules', '.bin', name)

// The import specifiers of a package: its root entry (when it has one) and one per built file under
// `bindings/`.
function specifiers(dir, pkg) {
  const specs = []
  if (pkg.exports['.']) specs.push(pkg.name)
  const bindings = path.join(dir, 'dist', 'bindings')
  for (const file of fs.readdirSync(bindings, { recursive: true })) {
    if (file.endsWith('.js'))
      specs.push(`${pkg.name}/bindings/${file.slice(0, -3).replaceAll(path.sep, '/')}`)
  }
  return specs
}

const failures = []
const check = async (label, fn) => {
  try {
    await fn()
    console.log(`ok    ${label}`)
  } catch (error) {
    failures.push(label)
    console.log(`FAIL  ${label}\n${error.stdout ?? ''}${error.message}`)
  }
}

const dirs = fs
  .readdirSync(packagesDir, { withFileTypes: true })
  .filter(
    (entry) =>
      entry.isDirectory() && fs.existsSync(path.join(packagesDir, entry.name, 'package.json')),
  )
  .map((entry) => path.join(packagesDir, entry.name))

for (const dir of dirs) {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
  if (!fs.existsSync(path.join(dir, 'dist')))
    throw new Error(`${pkg.name}: no dist, run yarn build:packages`)
  const specs = specifiers(dir, pkg)
  const entrypoints = specs.map((spec) => `.${spec.slice(pkg.name.length)}`)
  // A package can import itself by name, which goes through its own `exports`.
  const resolve = createRequire(path.join(dir, 'package.json')).resolve

  await check(`${pkg.name}: ${specs.length} exports load in Node`, async () => {
    for (const spec of specs) await import(pathToFileURL(resolve(spec)))
  })

  await check(`${pkg.name}: bundles for a browser`, async () => {
    await build({
      stdin: {
        contents: specs.map((spec, i) => `export * as m${i} from '${spec}'`).join('\n'),
        resolveDir: dir,
      },
      bundle: true,
      platform: 'browser',
      format: 'esm',
      treeShaking: false,
      write: false,
      logLevel: 'silent',
    })
  })

  await check(`${pkg.name}: publint`, () =>
    execFileSync(bin('publint'), ['run', dir, '--pack', 'npm', '--strict'], {
      encoding: 'utf8',
      stdio: 'pipe',
    }),
  )

  await check(`${pkg.name}: attw`, () =>
    // attw does not expand the wildcard in `./bindings/*`, so it gets every subpath by name
    execFileSync(
      bin('attw'),
      [
        '--pack',
        dir,
        '--profile',
        'esm-only',
        '--no-definitely-typed',
        '--no-emoji',
        '--entrypoints',
        ...entrypoints,
      ],
      { encoding: 'utf8', stdio: 'pipe' },
    ),
  )
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed`)
  process.exit(1)
}
