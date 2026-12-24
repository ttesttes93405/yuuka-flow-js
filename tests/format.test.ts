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
