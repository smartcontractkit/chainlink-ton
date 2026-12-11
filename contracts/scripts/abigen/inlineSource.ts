import * as fs from 'fs'
import * as morph from 'ts-morph'

// ---------------------------------------------------------------------------
//   inlining hand-written code into generated bindings
//
//   Some code that every generated binding needs lives in a real TypeScript file of the
//   published packages, where it is typechecked and tested. The abigen transforms copy the
//   functions they need from that file into each binding, so a binding still imports only
//   `@ton/core`.
//
//   A file copied this way must be self-contained: its only import is
//   `import * as c from '@ton/core'`, the alias generated bindings use for `@ton/core`, and
//   everything else it uses is declared in the file itself.
// ---------------------------------------------------------------------------

// The namespace import generated files already use for `@ton/core`.
const TON_CORE_IMPORT = "import * as c from '@ton/core'"

interface TopLevelDeclaration {
  names: string[]
  node: morph.Statement
}

function topLevelDeclarations(source: morph.SourceFile): TopLevelDeclaration[] {
  const declarations: TopLevelDeclaration[] = []
  for (const statement of source.getStatements()) {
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
 * The declarations of `source` that `roots` need, in source order: the roots and, transitively,
 * every top-level declaration whose name they mention.
 */
function reachableDeclarations(source: morph.SourceFile, roots: string[]): morph.Statement[] {
  const declarations = topLevelDeclarations(source)
  const byName = new Map(declarations.flatMap((d) => d.names.map((name) => [name, d] as const)))

  const needed = new Set<TopLevelDeclaration>()
  const pending = [...roots]
  while (pending.length > 0) {
    const name = pending.pop()!
    const declaration = byName.get(name)
    if (!declaration) {
      throw new Error(`${source.getBaseName()}: no top-level declaration named ${name}`)
    }
    if (needed.has(declaration)) continue
    needed.add(declaration)
    for (const identifier of declaration.node.getDescendantsOfKind(morph.SyntaxKind.Identifier)) {
      if (byName.has(identifier.getText())) pending.push(identifier.getText())
    }
  }
  return declarations.filter((d) => needed.has(d)).map((d) => d.node)
}

function loadSource(project: morph.Project, sourcePath: string): morph.SourceFile {
  const source = project.createSourceFile(sourcePath, fs.readFileSync(sourcePath, 'utf-8'), {
    overwrite: true,
  })
  const imports = source.getImportDeclarations().map((i) => i.getText())
  if (imports.length !== 1 || imports[0] !== TON_CORE_IMPORT) {
    throw new Error(
      `${sourcePath} is copied into generated bindings, so its only import must be \`${TON_CORE_IMPORT}\``,
    )
  }
  return source
}

/**
 * The declaration as it is written in the source file, with its doc comment and without the
 * `export` keyword.
 */
function declarationText(node: morph.Statement): string {
  const withDoc = node.getText(true)
  const declaration = node.getText(false)
  if (!withDoc.endsWith(declaration)) {
    throw new Error(`cannot tell the doc comment from the declaration in:\n${withDoc}`)
  }
  const doc = withDoc.slice(0, withDoc.length - declaration.length)
  return doc + declaration.replace(/^export\s+/, '')
}

/**
 * The text of the declarations in `sourcePath` that `roots` need, in source order, ready to be
 * inserted into a generated file.
 */
export function declarationsToInline(
  project: morph.Project,
  sourcePath: string,
  roots: string[],
): string[] {
  const source = loadSource(project, sourcePath)
  const texts = reachableDeclarations(source, roots).map(declarationText)
  project.removeSourceFile(source)
  return texts
}
