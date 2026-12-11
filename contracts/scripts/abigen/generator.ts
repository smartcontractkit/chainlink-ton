import { execFileSync } from 'child_process'
import * as fs from 'fs'

// ---------------------------------------------------------------------------
//   TypeScript generator pin
//
//   `acton wrapper --ts` shells out to `npx @ton/tolk-abi-to-typescript@<version>`, a version
//   hard-coded in acton. When that exact version is installed in the project, npx runs the
//   installed copy. Any other version makes npx download one from the registry, which makes the
//   generated bindings depend on whatever the registry serves at that moment.
//
//   The project therefore pins the generator in `package.json`, `checkGenerator` fails when the
//   pin and acton disagree, and `generatorEnv` makes npx refuse to download anything.
// ---------------------------------------------------------------------------

export const GENERATOR_PACKAGE = '@ton/tolk-abi-to-typescript'

/** Environment for `acton wrapper --ts`: npx runs the installed generator or fails. */
export function generatorEnv(): NodeJS.ProcessEnv {
  return { ...process.env, npm_config_offline: 'true' }
}

/** The generator version that the output of `acton help wrapper` says acton runs. */
export function pinnedGeneratorVersion(wrapperHelp: string): string | undefined {
  const escaped = GENERATOR_PACKAGE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = wrapperHelp.match(new RegExp(`${escaped}@(\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.]+)?)`))
  return match?.[1].replace(/\.+$/, '')
}

/** The version of the generator npx finds from `projectRoot`, if it is installed. */
export function installedGeneratorVersion(projectRoot: string): string | undefined {
  try {
    const manifest = require.resolve(`${GENERATOR_PACKAGE}/package.json`, { paths: [projectRoot] })
    return JSON.parse(fs.readFileSync(manifest, 'utf-8')).version
  } catch {
    return undefined
  }
}

/** Throws unless the installed generator is the version acton runs. */
export function checkGenerator(projectRoot: string): void {
  const help = execFileSync('acton', ['help', 'wrapper'], { cwd: projectRoot, encoding: 'utf-8' })
  const pinned = pinnedGeneratorVersion(help)
  if (!pinned) {
    throw new Error(
      `\`acton help wrapper\` does not say which ${GENERATOR_PACKAGE} version acton runs, ` +
        'so the installed one cannot be checked. Update scripts/abigen/generator.ts for this acton release.',
    )
  }

  const installed = installedGeneratorVersion(projectRoot)
  if (installed !== pinned) {
    throw new Error(
      `acton runs ${GENERATOR_PACKAGE}@${pinned}, but ` +
        (installed ? `${installed} is installed` : 'it is not installed') +
        `. Install exactly that version: yarn add -D --exact ${GENERATOR_PACKAGE}@${pinned}`,
    )
  }
}
