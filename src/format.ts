import { describeValue } from './describe.js'

/** Yuuka JSON v1: a language-neutral flow format (flow name, entry node, nodes with named output ports). */

export interface FlowNode {
  readonly name: string
  /** Port ID → target node name. Empty object means the node is a terminal. */
  readonly outputPorts: { readonly [port: string]: string }
}

export interface YuukaFlow {
  readonly format: 'yuuka-flow'
  readonly version: 1
  readonly name: string
  readonly entryNodeName: string
  readonly flowNodes: readonly FlowNode[]
}

export type FlowIssueCode =
  | 'invalid-json'
  | 'unsupported-format'
  | 'unsupported-version'
  | 'invalid-shape'
  | 'unknown-field'
  | 'invalid-flow-name'
  | 'invalid-node-name'
  | 'duplicate-node-name'
  | 'missing-entry-node'
  | 'missing-target-node'
  | 'empty-flow'

export interface FlowIssue {
  readonly code: FlowIssueCode
  readonly message: string
  /** Location in the document, e.g. `flowNodes[2].outputPorts["Cut"]`. The root is `""`. */
  readonly path: string
}

export type ParseResult =
  | { readonly ok: true; readonly flow: YuukaFlow }
  | { readonly ok: false; readonly issues: readonly FlowIssue[] }

export class FlowParseError extends Error {
  readonly issues: readonly FlowIssue[]
  constructor(issues: readonly FlowIssue[]) {
    super(`Invalid Yuuka flow:\n${issues.map((i) => `  ${i.path || '(root)'}: ${i.message}`).join('\n')}`)
    this.name = 'FlowParseError'
    this.issues = issues
  }
}

const ROOT_FIELDS = ['format', 'version', 'name', 'entryNodeName', 'flowNodes'] as const
const NODE_FIELDS = ['name', 'outputPorts'] as const

type Obj = Record<string, unknown>

const hasOwn = (o: object, k: string) => Object.hasOwn(o, k)
const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isBlank = (s: string) => s.trim() === ''
const quote = (k: string) => `[${JSON.stringify(k)}]`
const describe = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)

/**
 * Parses and validates a Yuuka JSON v1 document.
 * Accepts either JSON text or an already parsed value. Never mutates the input.
 */
export function parseFlow(json: string | unknown): ParseResult {
  let doc: unknown = json
  if (typeof json === 'string') {
    try {
      doc = JSON.parse(json)
    } catch (e) {
      return fail({ code: 'invalid-json', path: '', message: `Invalid JSON: ${(e as Error).message}` })
    }
  }

  if (!isObject(doc)) {
    return fail({ code: 'invalid-shape', path: '', message: `The document must be an object, got ${describe(doc)}` })
  }
  if (!hasOwn(doc, 'format') || doc.format !== 'yuuka-flow') {
    return fail({
      code: 'unsupported-format',
      path: 'format',
      message: `"format" must be "yuuka-flow", got ${hasOwn(doc, 'format') ? describeValue(doc.format) : 'nothing'}`,
    })
  }
  if (!hasOwn(doc, 'version') || doc.version !== 1) {
    return fail({
      code: 'unsupported-version',
      path: 'version',
      message: `"version" must be 1, got ${hasOwn(doc, 'version') ? describeValue(doc.version) : 'nothing'}`,
    })
  }

  const issues: FlowIssue[] = []
  const add = (code: FlowIssueCode, path: string, message: string) => issues.push({ code, path, message })

  // Node names are collected first so references can be checked wherever they appear.
  // If any node's name cannot be determined, reference checks are skipped (they would not be reliable).
  const rawNodes = Array.isArray(doc.flowNodes) ? (doc.flowNodes as unknown[]) : null
  const names = new Set<string>()
  let namesKnown = rawNodes !== null
  for (const n of rawNodes ?? []) {
    if (isObject(n) && hasOwn(n, 'name') && typeof n.name === 'string') names.add(n.name)
    else namesKnown = false
  }

  for (const key of Object.keys(doc)) {
    const value = doc[key]
    switch (key) {
      case 'format':
      case 'version':
        break
      case 'name':
        if (typeof value !== 'string') add('invalid-shape', 'name', `"name" must be a string, got ${describe(value)}`)
        else if (isBlank(value)) add('invalid-flow-name', 'name', 'Flow name must not be blank')
        break
      case 'entryNodeName':
        if (typeof value !== 'string') {
          add('invalid-shape', 'entryNodeName', `"entryNodeName" must be a string, got ${describe(value)}`)
        } else if (namesKnown && names.size > 0 && !names.has(value)) {
          add('missing-entry-node', 'entryNodeName', `Entry node ${JSON.stringify(value)} does not exist`)
        }
        break
      case 'flowNodes':
        if (rawNodes === null) {
          add('invalid-shape', 'flowNodes', `"flowNodes" must be an array, got ${describe(value)}`)
        } else if (rawNodes.length === 0) {
          add('empty-flow', 'flowNodes', 'The flow must have at least one node')
        } else {
          const seen = new Set<string>()
          // Not forEach: it skips the holes of a sparse array.
          for (let i = 0; i < rawNodes.length; i++) {
            checkNode(rawNodes[i], `flowNodes[${i}]`, seen, namesKnown ? names : null, add)
          }
        }
        break
      default:
        add('unknown-field', quote(key), `Unknown field ${JSON.stringify(key)}`)
    }
  }
  for (const key of ROOT_FIELDS) {
    if (!hasOwn(doc, key)) add('invalid-shape', key, `Missing required field ${JSON.stringify(key)}`)
  }

  if (issues.length > 0) return { ok: false, issues }

  const d = doc as unknown as YuukaFlow
  const flow: YuukaFlow = {
    format: 'yuuka-flow',
    version: 1,
    name: d.name,
    entryNodeName: d.entryNodeName,
    flowNodes: d.flowNodes.map((n) => ({
      name: n.name,
      // Object.fromEntries defines own properties, so keys like "__proto__" stay plain ports.
      outputPorts: Object.freeze(Object.fromEntries(Object.keys(n.outputPorts).map((k) => [k, n.outputPorts[k]!]))),
    })),
  }
  flow.flowNodes.forEach((n) => Object.freeze(n))
  Object.freeze(flow.flowNodes)
  return { ok: true, flow: Object.freeze(flow) }
}

function checkNode(
  node: unknown,
  path: string,
  seen: Set<string>,
  names: Set<string> | null,
  add: (code: FlowIssueCode, path: string, message: string) => void,
) {
  if (!isObject(node)) {
    add('invalid-shape', path, `Node must be an object, got ${describe(node)}`)
    return
  }
  for (const key of Object.keys(node)) {
    const value = node[key]
    if (key === 'name') {
      if (typeof value !== 'string') add('invalid-shape', `${path}.name`, `Node name must be a string, got ${describe(value)}`)
      else if (isBlank(value)) add('invalid-node-name', `${path}.name`, 'Node name must not be blank')
      else if (seen.has(value)) add('duplicate-node-name', `${path}.name`, `Duplicate node name ${JSON.stringify(value)}`)
      if (typeof value === 'string') seen.add(value)
    } else if (key === 'outputPorts') {
      if (!isObject(value)) {
        add('invalid-shape', `${path}.outputPorts`, `"outputPorts" must be an object, got ${describe(value)}`)
        continue
      }
      for (const port of Object.keys(value)) {
        const target = value[port]
        const portPath = `${path}.outputPorts${quote(port)}`
        if (typeof target !== 'string') {
          add('invalid-shape', portPath, `Port target must be a string, got ${describe(target)}`)
        } else if (names !== null && !names.has(target)) {
          add('missing-target-node', portPath, `Port ${JSON.stringify(port)} targets missing node ${JSON.stringify(target)}`)
        }
      }
    } else {
      add('unknown-field', `${path}${quote(key)}`, `Unknown field ${JSON.stringify(key)}`)
    }
  }
  for (const key of NODE_FIELDS) {
    if (!hasOwn(node, key)) add('invalid-shape', `${path}.${key}`, `Missing required field ${JSON.stringify(key)}`)
  }
}

function fail(issue: FlowIssue): ParseResult {
  return { ok: false, issues: [issue] }
}

/** Like {@link parseFlow}, but throws {@link FlowParseError} on failure. */
export function assertFlow(json: string | unknown): YuukaFlow {
  const result = parseFlow(json)
  if (!result.ok) throw new FlowParseError(result.issues)
  return result.flow
}
