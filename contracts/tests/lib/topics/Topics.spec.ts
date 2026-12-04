import * as fs from 'fs'
import * as path from 'path'
import { crc32 } from 'zlib'

const PACKAGES_DIR = path.resolve(__dirname, '../../../../packages')

function bindingFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(dir, entry.name)
    if (entry.isDirectory()) return bindingFiles(entryPath)
    return entry.name.endsWith('.ts') ? [entryPath] : []
  })
}

// Every `*_Topic` enum the published bindings export, as `[file, enum, event name, value]`.
const topics = fs
  .readdirSync(PACKAGES_DIR)
  .map((pkg) => path.join(PACKAGES_DIR, pkg, 'src', 'bindings'))
  .filter((dir) => fs.existsSync(dir))
  .flatMap(bindingFiles)
  .flatMap((file) =>
    Object.entries(require(file) as Record<string, unknown>)
      .filter(([name, value]) => name.endsWith('_Topic') && typeof value === 'object')
      .flatMap(([enumName, members]) =>
        Object.entries(members as Record<string, unknown>)
          .filter(([, value]) => typeof value === 'bigint')
          .map(
            ([event, value]) =>
              [path.relative(PACKAGES_DIR, file), enumName, event, value as bigint] as const,
          ),
      ),
  )

describe('event topics', () => {
  it('are exported by the bindings', () => {
    expect(topics.length).toBeGreaterThan(0)
  })

  // A topic is the crc32 of the event name and the enum members are named after the events, so a
  // member bound to the wrong constant shows up as a value that is not the crc32 of its name.
  it('is the crc32 of the event name for every exported topic', () => {
    const wrong = topics
      .filter(([, , event, value]) => value !== BigInt(crc32(event)))
      .map(([file, enumName, event]) => `${file}: ${enumName}.${event}`)

    expect(wrong).toEqual([])
  })
})
