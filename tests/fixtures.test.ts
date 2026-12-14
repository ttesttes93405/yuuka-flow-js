import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assertFlow, parseFlow, runFlow, type Transition } from 'yuuka-flow'

const root = join(import.meta.dirname, '..', 'fixtures')
const read = (path: string) => readFileSync(join(root, path), 'utf8')
const list = (dir: string, filter: (f: string) => boolean) => readdirSync(join(root, dir)).filter(filter).sort()

describe('fixtures/valid', () => {
  it.each(list('valid', (f) => f.endsWith('.json')))('%s', (file) => {
    const result = parseFlow(read(`valid/${file}`))
    expect(result.ok ? [] : result.issues).toEqual([])
  })
})

describe('fixtures/invalid', () => {
  const cases = list('invalid', (f) => f.endsWith('.json') && !f.endsWith('.expected.json'))

  it('every case has an expectation', () => {
    for (const file of cases) expect(() => read(`invalid/${file.replace(/\.json$/, '.expected.json')}`)).not.toThrow()
  })

  it('covers every issue code', () => {
    const codes = new Set(
      cases.flatMap((f) => JSON.parse(read(`invalid/${f.replace(/\.json$/, '.expected.json')}`)).map((i: { code: string }) => i.code)),
    )
    expect([...codes].sort()).toEqual(
      [
        'invalid-json',
        'unsupported-format',
        'unsupported-version',
        'invalid-shape',
        'unknown-field',
        'invalid-flow-name',
        'invalid-node-name',
        'duplicate-node-name',
        'missing-entry-node',
        'missing-target-node',
        'empty-flow',
      ].sort(),
    )
  })

  it.each(cases)('%s', (file) => {
    const expected = JSON.parse(read(`invalid/${file.replace(/\.json$/, '.expected.json')}`))
    const result = parseFlow(read(`invalid/${file}`))
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.issues.map(({ code, path }) => ({ code, path }))).toEqual(expected)
      for (const issue of result.issues) expect(issue.message).not.toBe('')
    }
  })
})

interface RunCase {
  flow: string
  choices: Record<string, string[]>
  expectedPath: Omit<Transition, 'flowPath'>[]
  expectedEnd: string
}

describe('fixtures/runs', () => {
  it.each(list('runs', (f) => f.endsWith('.json')))('%s', async (file) => {
    const run: RunCase = JSON.parse(read(`runs/${file}`))
    const flow = assertFlow(read(run.flow))
    const remaining = new Map(Object.entries(run.choices).map(([k, v]) => [k, [...v]]))
    const impl = Object.fromEntries(
      flow.flowNodes.map((n) => [
        n.name,
        () => {
          if (Object.keys(n.outputPorts).length === 0) return
          const next = remaining.get(n.name)?.shift()
          if (next === undefined) throw new Error(`No choice left for ${n.name}`)
          return next
        },
      ]),
    )
    const path: Transition[] = []
    const result = await runFlow(flow, impl, null, { onTransition: (t) => path.push(t) })
    expect(path.map(({ from, port, to }) => ({ from, port, to }))).toEqual(run.expectedPath)
    expect(path.every((t) => t.flowPath.length === 1 && t.flowPath[0] === flow.name)).toBe(true)
    expect(result.endNode).toBe(run.expectedEnd)
    for (const [node, left] of remaining) expect(left, `unused choices for ${node}`).toEqual([])
  })
})
