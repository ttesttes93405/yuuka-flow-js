import { describe, expect, it } from 'vitest'
import { assertFlow, FlowParseError, parseFlow } from 'yuuka-flow'

const base = () => ({
  format: 'yuuka-flow',
  version: 1,
  name: 'F',
  entryNodeName: 'A',
  flowNodes: [
    { name: 'A', outputPorts: { Go: 'B' } },
    { name: 'B', outputPorts: {} },
  ],
})

describe('parseFlow', () => {
  it('accepts JSON text and parsed values alike', () => {
    const a = parseFlow(JSON.stringify(base()))
    const b = parseFlow(base())
    expect(a).toEqual(b)
    expect(a.ok).toBe(true)
  })

  it('does not mutate the input and returns a frozen copy', () => {
    const input = base()
    const snapshot = structuredClone(input)
    const result = parseFlow(input)
    expect(input).toEqual(snapshot)
    if (!result.ok) throw new Error('expected ok')
    expect(result.flow).not.toBe(input)
    expect(Object.isFrozen(result.flow)).toBe(true)
    expect(Object.isFrozen(result.flow.flowNodes[0]!.outputPorts)).toBe(true)
  })

  it('accepts deeply frozen input', () => {
    const input = base()
    input.flowNodes.forEach((n) => Object.freeze(Object.freeze(n).outputPorts))
    Object.freeze(Object.freeze(input).flowNodes)
    expect(parseFlow(input).ok).toBe(true)
    const invalid = Object.freeze({ ...input, extra: true })
    expect(parseFlow(invalid).ok).toBe(false)
  })

  it('normalises field order', () => {
    const { flowNodes, entryNodeName, name, version, format } = base()
    const result = parseFlow({ flowNodes, entryNodeName, name, version, format })
    if (!result.ok) throw new Error('expected ok')
    expect(Object.keys(result.flow)).toEqual(['format', 'version', 'name', 'entryNodeName', 'flowNodes'])
  })

  it('keeps __proto__ as an ordinary own port', () => {
    const text = JSON.stringify(base()).replace('"Go"', '"__proto__"')
    const flow = assertFlow(text)
    const ports = flow.flowNodes[0]!.outputPorts
    expect(Object.keys(ports)).toEqual(['__proto__'])
    expect(Object.hasOwn(ports, '__proto__')).toBe(true)
    expect(Object.getPrototypeOf(ports)).toBe(Object.prototype)
  })

  it('does not resolve targets through the prototype chain', () => {
    const doc = base()
    doc.flowNodes[0]!.outputPorts = { Go: 'toString' }
    const result = parseFlow(doc)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.issues.map((i) => i.code)).toEqual(['missing-target-node'])
  })

  it('is deterministic', () => {
    const bad = { ...base(), name: '', extra: 1 }
    expect(parseFlow(bad)).toEqual(parseFlow(bad))
  })

  it('treats a non-string JSON text value as a shape error', () => {
    const result = parseFlow('"just a string"')
    expect(result).toMatchObject({ ok: false, issues: [{ code: 'invalid-shape', path: '' }] })
  })

  it('rejects holes in a sparse node list', () => {
    const [a, b] = base().flowNodes
    for (const [flowNodes, hole] of [[[,], 0], [[a, , b], 1], [[a, b, ,], 2]] as const) {
      const result = parseFlow({ ...base(), flowNodes })
      expect(result).toMatchObject({ ok: false, issues: [{ code: 'invalid-shape', path: `flowNodes[${hole}]` }] })
    }
  })

  describe('JSON text details that other implementations must copy', () => {
    const text = (from: string, to: string) => JSON.stringify(base()).replace(from, to)
    const issues = (json: string) => {
      const result = parseFlow(json)
      return result.ok ? [] : result.issues.map((i) => `${i.code} ${i.path}`)
    }

    it('a repeated key keeps its first position and its last value', () => {
      expect(issues(text('"Go":"B"', '"Go":"no","\\u0047o":"B"'))).toEqual([])
      expect(issues(text('"Go":"B"', '"p":"A","q":"no","p":"no"'))).toEqual([
        'missing-target-node flowNodes[0].outputPorts["p"]',
        'missing-target-node flowNodes[0].outputPorts["q"]',
      ])
    })

    it.each([
      ['1.0', []],
      ['10e-1', []],
      ['1.5', ['unsupported-version version']],
      ['1e999', ['unsupported-version version']],
      ['01', ['invalid-json ']],
    ])('version %s', (version, expected) => {
      expect(issues(text('"version":1', `"version":${version}`))).toEqual(expected)
    })

    it.each([
      ['\\u00a0', true],
      ['\\u3000', true],
      ['\\ufeff', true],
      ['\\u0085', false],
      ['\\u200b', false],
    ])('a flow name of only %s is blank: %s', (name, blank) => {
      expect(issues(text('"name":"F"', `"name":"${name}"`))).toEqual(blank ? ['invalid-flow-name name'] : [])
    })

    it.each([
      ['\\"', '\\"'],
      ['\\u0001\\n', '\\u0001\\n'],
      ['\\u2028', '\u2028'],
      ['\\ud83d', '\\ud83d'],
      ['\\ud83d\\ude00', '😀'],
    ])('the key %s in a path', (key, shown) => {
      expect(issues(text('"version":1', `"version":1,"${key}":1`))).toEqual([`unknown-field ["${shown}"]`])
    })
  })

  describe('reports a wrong "format" or "version" whatever the value is', () => {
    const circular: Record<string, unknown> = {}
    circular.self = circular
    const values: [string, unknown][] = [
      ['a BigInt', 1n],
      ['a circular object', circular],
      ['an object that throws in toJSON', { toJSON: () => { throw new Error('no') } }],
      ['a symbol', Symbol('s')],
      ['undefined', undefined],
    ]
    it.each(values)('%s', (_, value) => {
      expect(parseFlow({ ...base(), format: value })).toMatchObject({ ok: false, issues: [{ code: 'unsupported-format' }] })
      expect(parseFlow({ ...base(), version: value })).toMatchObject({ ok: false, issues: [{ code: 'unsupported-version' }] })
    })

    it('very deep JSON text', () => {
      const deep = '['.repeat(200_000) + ']'.repeat(200_000)
      expect(parseFlow(`{"format":${deep}}`)).toMatchObject({ ok: false, issues: [{ code: 'unsupported-format' }] })
      expect(parseFlow(`{"format":"yuuka-flow","version":${deep}}`)).toMatchObject({
        ok: false,
        issues: [{ code: 'unsupported-version' }],
      })
    })

    it('shortens long values', () => {
      const result = parseFlow({ ...base(), format: 'x'.repeat(100_000) })
      if (result.ok) throw new Error('expected issues')
      expect(result.issues[0]!.message.length).toBeLessThan(300)
    })
  })
})

describe('assertFlow', () => {
  it('throws FlowParseError with the issues', () => {
    try {
      assertFlow({ ...base(), flowNodes: [] })
      expect.unreachable()
    } catch (e) {
      expect(e).toBeInstanceOf(FlowParseError)
      expect((e as FlowParseError).issues.map((i) => i.code)).toEqual(['empty-flow'])
    }
  })
})
