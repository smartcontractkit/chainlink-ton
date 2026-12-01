import * as fs from 'fs'
import * as path from 'path'
import * as morph from 'ts-morph'
import { declarationsToInline } from '../inlineSource'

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
    for (const text of declarationsToInline(project, sourcePath, [pack, unpack])) {
      statements.push('', text)
    }
    statements.push('', `customSerializersRegistry.set('${typeName}', [${pack}, ${unpack}]);`)
  }
  sourceFile.insertStatements(registry.getChildIndex() + 1, statements.join('\n'))
}
