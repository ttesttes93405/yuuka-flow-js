import type { YuukaFlow } from './format.js'
import { checkImplementations, execute, getStepInternal } from './run.js'
import type { Implementations, StepInfo, TerminalOf } from './types.js'

/**
 * Runs `child` as the implementation of a parent node.
 * The terminal node the child ends on becomes the port the parent node returns.
 */
export function subflow<Child extends YuukaFlow, Ctx>(
  child: Child,
  implementations: Implementations<Child, Ctx>,
): (ctx: Ctx, step: StepInfo) => Promise<TerminalOf<Child>> {
  checkImplementations(child, implementations, [child.name])
  return (ctx, step) => {
    const parent = getStepInternal(step)
    return execute(child, implementations as never, ctx, {
      signal: step.signal,
      flowPath: [...(parent?.flowPath ?? []), child.name],
      reporter: parent?.reporter,
    }) as Promise<TerminalOf<Child>>
  }
}
