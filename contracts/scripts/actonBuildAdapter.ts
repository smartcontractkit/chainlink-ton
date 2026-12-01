#!/usr/bin/env ts-node
/**
 * Converts acton's native build output (build/<ContractKey>.json, holding
 * code_boc64 + hash) into the legacy blueprint artifact shape
 * (build/<artifactName>.compiled.json, holding a `hex` field) that
 * testing/helpers/common/codeLoader.ts and pkg/ton/boc/compiled.go both expect.
 *
 * Each contract is written under its Acton.toml contract key. Contracts listed in
 * scripts/acton/legacyArtifactNames.json are also written under their legacy name,
 * which released artifacts, hand-written wrappers (e.g. wrappers/mcms/MCMS.ts) and
 * the Go deployment code look up compiled code by. The key name is skipped when
 * scripts/pinArtifacts.ts writes a reference Jetton artifact under it.
 *
 * Stubs (contracts marked `deployable = false`) exist only so that their ABI and TypeScript
 * wrapper can be generated, and their code is a placeholder that must never be deployed. Their
 * bytecode is left out of build/: no `.compiled.json` is written and acton's own
 * build/<ContractKey>.json is removed. Their build/abi/<ContractKey>.json stays.
 *
 * Usage (from the contracts/ directory):
 *   ts-node scripts/actonBuildAdapter.ts
 */

import * as fs from 'fs'
import * as path from 'path'

import { parseToml } from './acton/toml'
import { PINNED_JETTON_ARTIFACT_NAMES } from './acton/pinnedArtifacts'

const MANIFEST_PATH = path.join('Acton.toml')
const LEGACY_ARTIFACT_NAMES_PATH = path.join('scripts', 'acton', 'legacyArtifactNames.json')

interface ActonBuildArtifact {
  code_boc64: string
  hash: string
}

function readManifest(): { outDir: string; contractKeys: string[]; stubKeys: Set<string> } {
  const manifest = parseToml(fs.readFileSync(MANIFEST_PATH, 'utf-8'))
  const outDir: string = manifest.build?.['out-dir'] ?? 'build'
  const contracts: Record<string, { deployable?: boolean }> = manifest.contracts ?? {}
  const contractKeys = Object.keys(contracts)
  const stubKeys = new Set(contractKeys.filter((key) => contracts[key].deployable === false))
  return { outDir, contractKeys, stubKeys }
}

/** Maps Acton.toml contract keys to the legacy artifact names they are also published under. */
function readLegacyArtifactNames(contractKeys: string[]): Map<string, string> {
  const names: Record<string, string> = JSON.parse(
    fs.readFileSync(LEGACY_ARTIFACT_NAMES_PATH, 'utf-8'),
  )
  const unknown = Object.keys(names).filter((key) => !contractKeys.includes(key))
  if (unknown.length > 0) {
    throw new Error(
      `${LEGACY_ARTIFACT_NAMES_PATH} maps keys missing from ${MANIFEST_PATH}: ${unknown.join(', ')}`,
    )
  }
  return new Map(Object.entries(names))
}

/** The build/<name>.compiled.json names a contract is written under. */
function artifactNames(key: string, legacyName: string | undefined): string[] {
  const keyIsPinned = PINNED_JETTON_ARTIFACT_NAMES.includes(key)
  if (keyIsPinned && legacyName === undefined) {
    throw new Error(
      `build/${key}.compiled.json is reserved for a pinned reference artifact; map ${key} to another name in ${LEGACY_ARTIFACT_NAMES_PATH}`,
    )
  }
  return [...(keyIsPinned ? [] : [key]), ...(legacyName === undefined ? [] : [legacyName])]
}

function main(): void {
  const { outDir, contractKeys, stubKeys } = readManifest()
  const legacyArtifactNames = readLegacyArtifactNames(contractKeys)

  const stubsWithLegacyName = [...stubKeys].filter((key) => legacyArtifactNames.has(key))
  if (stubsWithLegacyName.length > 0) {
    throw new Error(
      `${LEGACY_ARTIFACT_NAMES_PATH} maps stubs, which have no compiled artifact: ${stubsWithLegacyName.join(', ')}`,
    )
  }

  for (const key of contractKeys) {
    const artifactPath = path.join(outDir, `${key}.json`)
    if (stubKeys.has(key)) {
      // Not deployable: its placeholder bytecode stays out of the build output.
      fs.rmSync(artifactPath, { force: true })
      fs.rmSync(path.join(outDir, `${key}.compiled.json`), { force: true })
      process.stdout.write(`Skipped stub ${key} (no bytecode artifact)\n`)
      continue
    }
    if (!fs.existsSync(artifactPath)) {
      // Not every Acton.toml entry produces its own top-level build artifact
      // (e.g. library-only sources included via `depends`).
      continue
    }

    const artifact: ActonBuildArtifact = JSON.parse(fs.readFileSync(artifactPath, 'utf-8'))
    const hex = Buffer.from(artifact.code_boc64, 'base64').toString('hex')
    const compiled = JSON.stringify({ hex, hash: artifact.hash }, null, 2) + '\n'

    for (const name of artifactNames(key, legacyArtifactNames.get(key))) {
      const compiledPath = path.join(outDir, `${name}.compiled.json`)
      fs.writeFileSync(compiledPath, compiled)
      process.stdout.write(`Adapted ${artifactPath} -> ${compiledPath}\n`)
    }
  }
}

main()
