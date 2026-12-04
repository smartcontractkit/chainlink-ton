#!/usr/bin/env ts-node
/**
 * Builds the published packages under `packages/`: each package into `dist/esm` and `dist/cjs`, with
 * the type declarations next to the code.
 *
 * The ESM output is marked as such by a `package.json` in `dist/esm`, so the packages themselves stay
 * CommonJS-typed while their `exports` map sends `import` and `require` to the right directory.
 *
 * Usage (from the contracts/ directory):
 *   yarn build:packages [package-directory-name ...]
 */

import { execFileSync } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'

const PACKAGES_DIR = path.resolve(__dirname, '..', '..', 'packages')
const TSC = require.resolve('typescript/bin/tsc')

interface Format {
  dir: string
  args: string[]
}

const FORMATS: Format[] = [
  { dir: 'esm', args: ['--module', 'ESNext', '--moduleResolution', 'bundler'] },
  { dir: 'cjs', args: ['--module', 'commonjs', '--moduleResolution', 'node'] },
]

const requested = process.argv.slice(2)
const packages = fs
  .readdirSync(PACKAGES_DIR, { withFileTypes: true })
  .filter(
    (entry) =>
      entry.isDirectory() &&
      fs.existsSync(path.join(PACKAGES_DIR, entry.name, 'tsconfig.build.json')),
  )
  .map((entry) => entry.name)
  .filter((name) => requested.length === 0 || requested.includes(name))

if (packages.length === 0) {
  throw new Error(`no package to build${requested.length ? ` for ${requested.join(', ')}` : ''}`)
}

for (const name of packages) {
  const packageDir = path.join(PACKAGES_DIR, name)
  fs.rmSync(path.join(packageDir, 'dist'), { recursive: true, force: true })
  for (const format of FORMATS) {
    console.log(`${name}: ${format.dir}`)
    execFileSync(
      process.execPath,
      [
        TSC,
        '-p',
        path.join(packageDir, 'tsconfig.build.json'),
        ...format.args,
        '--outDir',
        path.join(packageDir, 'dist', format.dir),
      ],
      { stdio: 'inherit' },
    )
  }
  fs.writeFileSync(
    path.join(packageDir, 'dist', 'esm', 'package.json'),
    JSON.stringify({ type: 'module' }) + '\n',
  )
}
