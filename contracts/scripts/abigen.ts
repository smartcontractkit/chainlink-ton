#!/usr/bin/env node
import { execFileSync } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import { Project } from 'ts-morph'

import { parseToml } from './acton/toml'
import transformCellRef from './abigen/transforms/cellRefs'
import addSend from './abigen/transforms/addSend'
import sortErrorsBlocks from './abigen/transforms/sortErrorsBlocks'
import unwrapSnakedCell from './abigen/transforms/unwrapSnakedCell'
import transformLispListStore from './abigen/transforms/lispLists'
import makeQueryIDOptional from './abigen/transforms/makeQueryIDOptional'
import transformDictionaryMaps from './abigen/transforms/maps'
import removeCodeCell from './abigen/transforms/removeCodeCell'
import registerCustomSerializers from './abigen/transforms/customSerializers'
import { checkGenerator, generatorEnv } from './abigen/generator'

// ---------------------------------------------------------------------------
//   manifest resolution + acton invocation
// ---------------------------------------------------------------------------

function findManifest(args: string[]): string {
  if (args.length > 0) {
    return path.resolve(args[0])
  }

  const cwd = process.cwd()
  const candidates = [path.join(cwd, 'Acton.toml'), path.join(cwd, 'contracts', 'Acton.toml')]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return path.resolve(candidate)
    }
  }

  throw new Error(
    'Acton.toml not found. Run from the contracts directory, repo root, or pass a manifest path.',
  )
}

interface ContractEntry {
  name: string
  /** Directory the wrapper is written to, relative to the project root. */
  outputDir: string
}

interface ContractTable {
  /** Directory under `[wrappers.typescript] output-dir`. */
  domain?: string
  /** Acton's per-contract `[contracts.<name>.wrappers.typescript] output-dir`. */
  wrappers?: { typescript?: { 'output-dir'?: string } }
}

// A wrapper is generated for a contract that sets its own `wrappers.typescript.output-dir` (relative
// to the project root) or a `domain` (a directory under the manifest's `[wrappers.typescript]
// output-dir`). Contracts with neither get no wrapper.
function readManifest(manifestPath: string): {
  projectRoot: string
  contracts: ContractEntry[]
} {
  const manifest = parseToml(fs.readFileSync(manifestPath, 'utf-8'))
  const projectRoot = path.dirname(manifestPath)
  const defaultOutputDir: string | undefined = manifest.wrappers?.typescript?.['output-dir']

  const contractsTable: Record<string, ContractTable> = manifest.contracts ?? {}
  const contracts: ContractEntry[] = []
  for (const [name, contract] of Object.entries(contractsTable)) {
    const own = contract.wrappers?.typescript?.['output-dir']
    if (own) {
      contracts.push({ name, outputDir: own })
    } else if (contract.domain) {
      if (!defaultOutputDir) {
        throw new Error(
          `Manifest ${manifestPath} is missing [wrappers.typescript] output-dir, which contract ${name} needs for its domain`,
        )
      }
      contracts.push({ name, outputDir: path.join(defaultOutputDir, contract.domain) })
    }
  }

  return { projectRoot, contracts }
}

function generateWrapper(projectRoot: string, name: string, outputPath: string): void {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  execFileSync('acton', ['wrapper', '--ts', name, '-o', outputPath], {
    cwd: projectRoot,
    env: generatorEnv(),
    stdio: 'inherit',
  })
}

function buildContracts(projectRoot: string): void {
  // Wrapper compilation resolves Acton's precompiled-BOC imports from gen/.
  // Those files are build outputs, so create them first for fresh CI checkouts.
  execFileSync('acton', ['build'], {
    cwd: projectRoot,
    stdio: 'inherit',
  })
}

function main(): void {
  const manifestPath = findManifest(process.argv.slice(2))
  const { projectRoot, contracts } = readManifest(manifestPath)

  checkGenerator(projectRoot)
  buildContracts(projectRoot)

  const project = new Project({ useInMemoryFileSystem: true })

  for (const { name, outputDir } of contracts) {
    const outputPath = path.join(projectRoot, outputDir, `${name}.ts`)
    generateWrapper(projectRoot, name, outputPath)

    const original = fs.readFileSync(outputPath, 'utf-8')
    const sourceFile = project.createSourceFile(outputPath, original, { overwrite: true })

    sortErrorsBlocks(sourceFile)
    transformLispListStore(sourceFile)
    unwrapSnakedCell(sourceFile)
    transformCellRef(sourceFile)
    addSend(sourceFile)
    makeQueryIDOptional(sourceFile)
    transformDictionaryMaps(sourceFile)
    removeCodeCell(sourceFile)
    registerCustomSerializers(sourceFile)

    const transformed = sourceFile.getFullText()
    project.removeSourceFile(sourceFile)

    if (transformed !== original) {
      fs.writeFileSync(outputPath, transformed)
    }
  }
}

main()
