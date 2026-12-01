import * as fs from 'fs'
import * as path from 'path'
import * as morph from 'ts-morph'

// ---------------------------------------------------------------------------
//   custom serializers
//
//   Types with custom logic in Tolk (`fun T__packToBuilder`, `fun T__unpackFromSlice`) have no
//   generated codec: acton emits a per-file registry that callers must fill through
//   `Contract.registerCustomPackUnpack(...)` before any such value is encoded or decoded. A
//   binding imported on its own would throw on the first such value.
//
//   `customSerializers.json` maps a type name to a TypeScript file and the names of its pack and
//   unpack functions. This transform copies those functions, and the top-level declarations they
//   use, into every generated file that serializes the type, and registers them at load. The
//   binding then works as soon as it is imported and still imports only `@ton/core`. A type
//   without a mapping fails the generation.
// ---------------------------------------------------------------------------

interface SerializerSpec {
  /** TypeScript file with the codec, relative to the mapping file. */
  source: string
  /** Name of the function declaring how to write a value into a `Builder`. */
  pack: string
  /** Name of the function declaring how to read a value from a `Slice`. */
  unpack: string
}

const MAPPING_PATH = path.join(__dirname, '..', 'customSerializers.json')
const INVOKERS = new Set(['invokeCustomPackToBuilder', 'invokeCustomUnpackFromSlice'])
// The namespace import generated files already use for `@ton/core`.
const TON_CORE_IMPORT = "import * as c from '@ton/core'"

function readMapping(): Record<string, SerializerSpec> {
  return JSON.parse(fs.readFileSync(MAPPING_PATH, 'utf-8'))
}

/** Names of the custom-serialized types the file encodes or decodes. */
function usedCustomTypes(sourceFile: morph.SourceFile): string[] {
  const names = new Set<string>()
  for (const call of sourceFile.getDescendantsOfKind(morph.SyntaxKind.CallExpression)) {
    if (!INVOKERS.has(call.getExpression().getText())) continue
    const typeName = call.getArguments()[0]
    if (typeName && morph.Node.isStringLiteral(typeName)) names.add(typeName.getLiteralValue())
  }
  return [...names].sort()
}

interface TopLevelDeclaration {
  names: string[]
  node: morph.Statement
}

function topLevelDeclarations(codec: morph.SourceFile): TopLevelDeclaration[] {
  const declarations: TopLevelDeclaration[] = []
  for (const statement of codec.getStatements()) {
    if (morph.Node.isFunctionDeclaration(statement)) {
      const name = statement.getName()
      if (name) declarations.push({ names: [name], node: statement })
    } else if (morph.Node.isVariableStatement(statement)) {
      declarations.push({
        names: statement.getDeclarations().map((d) => d.getName()),
        node: statement,
      })
    } else if (
      morph.Node.isInterfaceDeclaration(statement) ||
      morph.Node.isTypeAliasDeclaration(statement)
    ) {
      declarations.push({ names: [statement.getName()], node: statement })
    }
  }
  return declarations
}

/**
 * The declarations of `codec` that `roots` need, in source order: the roots and, transitively,
 * every top-level declaration whose name they mention.
 */
function reachableDeclarations(codec: morph.SourceFile, roots: string[]): morph.Statement[] {
  const declarations = topLevelDeclarations(codec)
  const byName = new Map(declarations.flatMap((d) => d.names.map((name) => [name, d] as const)))

  const needed = new Set<TopLevelDeclaration>()
  const pending = [...roots]
  while (pending.length > 0) {
    const name = pending.pop()!
    const declaration = byName.get(name)
    if (!declaration) {
      throw new Error(`${codec.getBaseName()}: no top-level declaration named ${name}`)
    }
    if (needed.has(declaration)) continue
    needed.add(declaration)
    for (const identifier of declaration.node.getDescendantsOfKind(morph.SyntaxKind.Identifier)) {
      if (byName.has(identifier.getText())) pending.push(identifier.getText())
    }
  }
  return declarations.filter((d) => needed.has(d)).map((d) => d.node)
}

function loadCodec(project: morph.Project, sourcePath: string): morph.SourceFile {
  const codec = project.createSourceFile(sourcePath, fs.readFileSync(sourcePath, 'utf-8'), {
    overwrite: true,
  })
  const imports = codec.getImportDeclarations().map((i) => i.getText())
  if (imports.length !== 1 || imports[0] !== TON_CORE_IMPORT) {
    throw new Error(
      `${sourcePath} is copied into generated bindings, so its only import must be \`${TON_CORE_IMPORT}\``,
    )
  }
  return codec
}

/** The declaration as it is written in the codec file, minus the `export` keyword. */
function declarationText(node: morph.Statement): string {
  return node.getText(true).replace(/^export\s+/, '')
}

export default function registerCustomSerializers(sourceFile: morph.SourceFile): void {
  const used = usedCustomTypes(sourceFile)
  if (used.length === 0) return

  const mapping = readMapping()
  const unmapped = used.filter((name) => !mapping[name])
  if (unmapped.length > 0) {
    throw new Error(
      `${sourceFile.getBaseName()}: no custom serializer for ${unmapped.join(', ')}. ` +
        `Map it to a codec in scripts/abigen/customSerializers.json.`,
    )
  }

  const registry = sourceFile.getVariableStatement((statement) =>
    statement.getDeclarations().some((d) => d.getName() === 'customSerializersRegistry'),
  )
  if (!registry) {
    throw new Error(`${sourceFile.getBaseName()}: customSerializersRegistry declaration not found`)
  }

  const project = sourceFile.getProject()
  const statements: string[] = []
  for (const typeName of used) {
    const { source, pack, unpack } = mapping[typeName]
    const sourcePath = path.resolve(path.dirname(MAPPING_PATH), source)
    const codec = loadCodec(project, sourcePath)
    for (const declaration of reachableDeclarations(codec, [pack, unpack])) {
      statements.push('', declarationText(declaration))
    }
    statements.push('', `customSerializersRegistry.set('${typeName}', [${pack}, ${unpack}]);`)
    project.removeSourceFile(codec)
  }
  sourceFile.insertStatements(registry.getChildIndex() + 1, statements.join('\n'))
}
