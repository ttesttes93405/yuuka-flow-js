import { Breather } from './breather.js'
import { describeError, describeValue } from './describe.js'
import type { FlowNode, YuukaFlow } from './format.js'
import type { FlowResult, Implementations, StepInfo, Transition } from './types.js'

export type FlowRuntimeErrorCode = 'missing-implementation' | 'extra-implementation' | 'unknown-port' | 'node-failed'

export class FlowRuntimeError extends Error {
  readonly code: FlowRuntimeErrorCode
  readonly flowPath: readonly string[]
  readonly node: string | undefined

  constructor(
    code: FlowRuntimeErrorCode,
    message: string,
    details: { flowPath: readonly string[]; node?: string; cause?: unknown },
  ) {
    super(message, 'cause' in details ? { cause: details.cause } : undefined)
    this.name = 'FlowRuntimeError'
    this.code = code
    this.flowPath = details.flowPath
    this.node = details.node
  }
}

export interface RunOptions {
  /** Stops the flow. `runFlow` then rejects with `signal.reason`. */
  readonly signal?: AbortSignal
  /** Called synchronously before each node starts. Errors thrown here fail the flow. */
  readonly onTransition?: (transition: Transition) => void
}

/** Hidden per-step data, used by `subflow` to forward transitions. */
interface StepInternal {
  readonly flowPath: readonly string[]
  readonly emit: ((t: Transition) => void) | undefined
}
const stepInternals = new WeakMap<StepInfo, StepInternal>()

/** @internal */
export function getStepInternal(step: StepInfo): StepInternal | undefined {
  return stepInternals.get(step)
}

type AnyImplementation = (ctx: unknown, step: StepInfo) => unknown
type ImplementationMap = Readonly<Record<string, AnyImplementation>>

/**
 * Runs `flow` from its entry node until a terminal node finishes.
 * Flows without terminals run until `options.signal` aborts.
 */
export async function runFlow<F extends YuukaFlow, Ctx>(
  flow: F,
  implementations: NoInfer<Implementations<F, Ctx>>,
  context: Ctx,
  options: RunOptions = {},
): Promise<FlowResult<F>> {
  const endNode = await execute(flow, implementations as unknown as ImplementationMap, context, {
    signal: options.signal,
    flowPath: [flow.name],
    emit: options.onTransition,
  })
  return { endNode } as FlowResult<F>
}

/** @internal */
export function checkImplementations(flow: YuukaFlow, implementations: object, flowPath: readonly string[]) {
  const names = new Set(flow.flowNodes.map((n) => n.name))
  const missing = [...names].filter((n) => !Object.hasOwn(implementations, n))
  const extra = Object.keys(implementations).filter((k) => !names.has(k))
  if (missing.length === 0 && extra.length === 0) return

  const list = (xs: string[]) => xs.map((x) => JSON.stringify(x)).join(', ')
  const parts = [
    missing.length > 0 ? `missing implementations for ${list(missing)}` : '',
    extra.length > 0 ? `implementations for unknown nodes ${list(extra)}` : '',
  ].filter(Boolean)
  throw new FlowRuntimeError(
    missing.length > 0 ? 'missing-implementation' : 'extra-implementation',
    `Flow ${flowPath.join(' > ')}: ${parts.join('; ')}`,
    { flowPath },
  )
}

/** @internal */
export async function execute(
  flow: YuukaFlow,
  implementations: ImplementationMap,
  context: unknown,
  opts: { signal: AbortSignal | undefined; flowPath: readonly string[]; emit: ((t: Transition) => void) | undefined },
): Promise<string> {
  const { signal, flowPath, emit } = opts
  signal?.throwIfAborted()
  checkImplementations(flow, implementations, flowPath)

  const nodes = new Map<string, FlowNode>(flow.flowNodes.map((n) => [n.name, n]))
  const where = (node: string) => `Flow ${flowPath.join(' > ')}, node ${JSON.stringify(node)}`
  const internal: StepInternal = { flowPath, emit }

  let from: string | null = null
  let port: string | null = null
  let current = flow.entryNodeName

  const breather = new Breather(nodes.size)
  try {
    for (;;) {
      const node = nodes.get(current)
      if (!node) throw new Error(`${where(current)}: node does not exist (was the flow validated with parseFlow?)`)

      emit?.({ flowPath, from, port, to: current })
      signal?.throwIfAborted()

      const result = await runNode(implementations[current]!, context, flow.name, current, signal, internal, where)
      signal?.throwIfAborted()

      const ports = Object.keys(node.outputPorts)
      if (ports.length === 0) return current

      if (typeof result !== 'string' || !Object.hasOwn(node.outputPorts, result)) {
        throw new FlowRuntimeError(
          'unknown-port',
          `${where(current)}: returned ${describeValue(result)}, ` +
            `which is not a port. Available ports: ${ports.map((p) => JSON.stringify(p)).join(', ')}`,
          { flowPath, node: current },
        )
      }
      from = current
      port = result
      current = node.outputPorts[result]!

      if (breather.stepNeedsPause()) {
        await breather.pause(signal)
        signal?.throwIfAborted()
      }
    }
  } finally {
    breather.stop()
  }
}

async function runNode(
  impl: AnyImplementation,
  context: unknown,
  flowName: string,
  nodeName: string,
  outer: AbortSignal | undefined,
  internal: StepInternal,
  where: (node: string) => string,
): Promise<unknown> {
  const controller = new AbortController()
  const step: StepInfo = { signal: controller.signal, flow: flowName, node: nodeName }
  stepInternals.set(step, internal)

  let onOuterAbort: (() => void) | undefined
  const stopped = new Promise<never>((_, reject) => {
    if (!outer) return
    onOuterAbort = () => {
      reject(outer.reason)
      controller.abort(outer.reason)
    }
    outer.addEventListener('abort', onOuterAbort, { once: true })
  })

  try {
    // The async wrapper turns synchronous throws into rejections; the race ignores late results.
    return await Promise.race([(async () => impl(context, step))(), stopped])
  } catch (error) {
    if (outer?.aborted) throw outer.reason
    throw new FlowRuntimeError('node-failed', `${where(nodeName)}: implementation failed: ${describeError(error)}`, {
      flowPath: internal.flowPath,
      node: nodeName,
      cause: error,
    })
  } finally {
    if (onOuterAbort) outer!.removeEventListener('abort', onOuterAbort)
    if (!controller.signal.aborted) {
      controller.abort(new DOMException(`Node ${JSON.stringify(nodeName)} finished`, 'AbortError'))
    }
  }
}
