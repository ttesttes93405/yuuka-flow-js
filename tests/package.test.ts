import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

/** Source files reachable from `file` through relative imports. */
function reachable(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen
  seen.add(file)
  const code = readFileSync(file, 'utf8')
  for (const [, spec] of code.matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]/g)) {
    if (spec!.startsWith('.')) reachable(join(dirname(file), spec!.replace(/\.js$/, '.ts')), seen)
  }
  return seen
}

describe('package', () => {
  it('is an ESM package without side effects or runtime dependencies', () => {
    expect(pkg.type).toBe('module')
    expect(pkg.sideEffects).toBe(false)
    expect(pkg.dependencies ?? {}).toEqual({})
    expect(pkg.exports['.'].types).toBeDefined()
  })

  it('ships the fixtures', () => {
    expect(pkg.files).toContain('fixtures')
  })

  it('keeps the root entry free of Node built-ins and the CLI', () => {
    const files = [...reachable(join(root, 'src', 'index.ts'))]
    expect(files.map((f) => f.slice(root.length + 1))).not.toContain('src/cli.ts')
    for (const file of files) {
      const imports = [...readFileSync(file, 'utf8').matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]!)
      expect(imports.filter((s) => !s.startsWith('.')), file).toEqual([])
    }
  })
})
