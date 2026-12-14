import type { YuukaFlow } from './format.js'

/** Passed to every node implementation. */
export interface StepInfo {
  /** Aborted as soon as the node finishes (or the flow is stopped). Hang event listeners on it. */
  readonly signal: AbortSignal
  /** Name of the flow that owns the node. */
  readonly flow: string
  /** Name of the node being executed. */
  readonly node: string
}

type FlowNodesOf<F> = F extends { readonly flowNodes: readonly (infer N)[] } ? N : never
type NameOfNode<N> = N extends { readonly name: infer X extends string } ? X : never
type PortsOfNode<N> = N extends { readonly outputPorts: infer O } ? keyof O & string : never
type TerminalNameOfNode<N> = N extends { readonly name: infer X extends string; readonly outputPorts: infer O }
  ? [keyof O] extends [never]
    ? X
    : never
  : never

/** Union of all node names in flow `F`. `string` for a flow without literal types. */
export type NodeName<F> = NameOfNode<FlowNodesOf<F>>

/** Union of the port IDs of node `N`. `never` for a terminal node. */
export type PortOf<F, N extends NodeName<F>> = PortsOfNode<Extract<FlowNodesOf<F>, { readonly name: N }>>

/** Union of terminal node names. `never` when the flow has no terminal; `string` for a flow without literal types. */
export type TerminalOf<F> = string extends NodeName<F> ? string : TerminalNameOfNode<FlowNodesOf<F>>

/**
 * A node implementation. Non-terminal nodes return one of their ports;
 * terminal nodes (`P` is `never`) return nothing.
 */
export type NodeImplementation<Ctx, P extends string> = (
  ctx: Ctx,
  step: StepInfo,
) => [P] extends [never] ? void | Promise<void> : P | Promise<P>

/** Implementation type used when the flow has no literal types (loaded at runtime). */
export type LooseImplementation<Ctx> = (ctx: Ctx, step: StepInfo) => string | void | Promise<string | void>

/** Exactly one implementation per node. */
export type Implementations<F, Ctx> = string extends NodeName<F>
  ? { readonly [node: string]: LooseImplementation<Ctx> }
  : { readonly [N in NodeName<F>]: NodeImplementation<Ctx, PortOf<F, N>> }

export interface FlowResult<F> {
  readonly endNode: TerminalOf<F>
}

export interface Transition {
  /** e.g. `["ScreenFlow"]`, or `["ScreenFlow", "DexFlow"]` inside a subflow. */
  readonly flowPath: readonly string[]
  /** `null` when entering the entry node. */
  readonly from: string | null
  readonly port: string | null
  readonly to: string
}

/**
 * Type-checks implementations against a flow. `Ctx` is given explicitly, the flow type is inferred:
 *
 * ```ts
 * const impl = defineImplementations<ScreenCtx>()(screenFlow, { Today: ..., Dex: ... })
 * ```
 */
export function defineImplementations<Ctx>() {
  return <F extends YuukaFlow>(_flow: F, implementations: NoInfer<Implementations<F, Ctx>>): Implementations<F, Ctx> =>
    implementations
}
