/**
 * Type-level tests. The `@ts-expect-error` lines are verified by `tsc --noEmit` (part of `npm test`);
 * vitest only executes the runtime parts.
 */
import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  defineImplementations,
  on,
  runFlow,
  subflow,
  waitFor,
  type FlowResult,
  type Implementations,
  type NodeName,
  type PortOf,
  type Source,
  type StepInfo,
  type TerminalOf,
  type YuukaFlow,
} from 'yuuka-flow'
import { dexFlow } from './flows/dex.yuuka.js'
import { screenFlow } from './flows/screen.yuuka.js'
import { specialKeysFlow } from './flows/special.yuuka.js'

interface ScreenCtx {
  readonly user: string
}

const button = new EventTarget()
const noop = () => {}

describe('type derivation', () => {
  it('derives node names, ports and terminals', () => {
    expectTypeOf<NodeName<typeof screenFlow>>().toEqualTypeOf<'Today' | 'Cutting' | 'Collecting' | 'Dex'>()
    expectTypeOf<PortOf<typeof screenFlow, 'Today'>>().toEqualTypeOf<'Cut' | 'Dex'>()
    expectTypeOf<PortOf<typeof screenFlow, 'Dex'>>().toEqualTypeOf<'Back' | 'OpenPiece'>()
    expectTypeOf<TerminalOf<typeof screenFlow>>().toBeNever()
    expectTypeOf<TerminalOf<typeof dexFlow>>().toEqualTypeOf<'Back' | 'OpenPiece'>()
    expectTypeOf<PortOf<typeof dexFlow, 'Back'>>().toBeNever()
  })

  it('handles special keys', () => {
    expectTypeOf<PortOf<typeof specialKeysFlow, 'Start'>>().toEqualTypeOf<'__proto__' | '' | 'constructor'>()
    expectTypeOf<TerminalOf<typeof specialKeysFlow>>().toEqualTypeOf<'End'>()
  })

  it('falls back to string for flows without literal types', () => {
    expectTypeOf<NodeName<YuukaFlow>>().toEqualTypeOf<string>()
    expectTypeOf<PortOf<YuukaFlow, string>>().toEqualTypeOf<string>()
    expectTypeOf<TerminalOf<YuukaFlow>>().toEqualTypeOf<string>()
  })
})

describe('defineImplementations', () => {
  it('accepts complete, correct implementations', () => {
    const impl = defineImplementations<ScreenCtx>()(screenFlow, {
      Today: async (ctx, { signal }) => {
        expectTypeOf(ctx).toEqualTypeOf<ScreenCtx>()
        expectTypeOf(signal).toEqualTypeOf<AbortSignal>()
        return waitFor(signal, { Cut: on(button, 'click', () => true), Dex: on(button, 'click') })
      },
      Cutting: async (_, { signal }) => {
        try {
          return await waitFor(signal, { Cancel: on(button, 'click'), Confirm: on(button, 'click') })
        } finally {
          noop()
        }
      },
      Collecting: async () => {
        try {
          await Promise.resolve()
          return 'Done'
        } catch {
          return 'Error'
        }
      },
      Dex: () => 'Back',
    })
    expectTypeOf(impl).toEqualTypeOf<Implementations<typeof screenFlow, ScreenCtx>>()
  })

  it('rejects a missing node', () => {
    defineImplementations<ScreenCtx>()(
      screenFlow,
      // @ts-expect-error Dex is missing
      {
        Today: () => 'Cut',
        Cutting: () => 'Cancel',
        Collecting: () => 'Done',
      },
    )
  })

  it('rejects an extra node', () => {
    defineImplementations<ScreenCtx>()(screenFlow, {
      Today: () => 'Cut',
      Cutting: () => 'Cancel',
      Collecting: () => 'Done',
      Dex: () => 'Back',
      // @ts-expect-error Settings is not a node
      Settings: () => 'Back',
    })
  })

  it('does not reject an extra node in an object that was stored in a variable first (runFlow does)', () => {
    const stored = {
      Today: () => 'Cut' as const,
      Cutting: () => 'Cancel' as const,
      Collecting: () => 'Done' as const,
      Dex: () => 'Back' as const,
      Settings: () => {},
    }
    expect(() => defineImplementations<null>()(screenFlow, stored)).not.toThrow()
  })

  it('rejects an unknown or misspelled port', () => {
    defineImplementations<ScreenCtx>()(screenFlow, {
      // @ts-expect-error "Cutt" is not a port of Today
      Today: () => 'Cutt',
      Cutting: () => 'Cancel',
      // @ts-expect-error "Back" belongs to Dex, not Collecting
      Collecting: async () => 'Back',
      Dex: () => 'Back',
    })
  })

  it('rejects waitFor with a port the node does not have', () => {
    defineImplementations<ScreenCtx>()(screenFlow, {
      // @ts-expect-error waitFor can resolve to "Settings"
      Today: (_, { signal }) => waitFor(signal, { Cut: on(button, 'click'), Settings: on(button, 'click') }),
      Cutting: () => 'Cancel',
      Collecting: () => 'Done',
      Dex: () => 'Back',
    })
  })

  it('rejects void from a non-terminal node and allows it for terminals', () => {
    defineImplementations<ScreenCtx>()(screenFlow, {
      // @ts-expect-error Today must return a port
      Today: () => {},
      Cutting: () => 'Cancel',
      Collecting: () => 'Done',
      Dex: () => 'Back',
    })
    defineImplementations<ScreenCtx>()(dexFlow, {
      List: () => 'Close',
      Detail: () => 'Return',
      Back: () => {},
      OpenPiece: async () => {},
    })
  })

  it('needs `as const` for a single literal return in an async function (TypeScript widens it)', () => {
    defineImplementations<ScreenCtx>()(dexFlow, {
      // @ts-expect-error widened to Promise<string>
      List: async () => {
        await Promise.resolve()
        return 'Close'
      },
      Detail: async () => {
        await Promise.resolve()
        return 'Return' as const
      },
      Back: noop,
      OpenPiece: noop,
    })
  })

  it('checks the context type', () => {
    defineImplementations<ScreenCtx>()(dexFlow, {
      // @ts-expect-error ctx has no "missing" property
      List: (ctx) => (ctx.missing ? 'Close' : 'Select'),
      Detail: () => 'Return',
      Back: noop,
      OpenPiece: noop,
    })
  })
})

describe('runFlow', () => {
  it('types the result by terminal nodes', () => {
    const run = () =>
      runFlow(dexFlow, { List: () => 'Close', Detail: () => 'Return', Back: noop, OpenPiece: noop }, { user: 'x' })
    expectTypeOf(run).returns.resolves.toEqualTypeOf<FlowResult<typeof dexFlow>>()
    expectTypeOf<FlowResult<typeof dexFlow>['endNode']>().toEqualTypeOf<'Back' | 'OpenPiece'>()
  })

  it('checks implementations passed directly', () => {
    const run = () =>
      runFlow(
        dexFlow,
        // @ts-expect-error OpenPiece is missing
        { List: () => 'Close', Detail: () => 'Return', Back: noop },
        null,
      )
    void run
  })

  it('accepts runtime-loaded flows with string-typed implementations', () => {
    const loaded = JSON.parse('{}') as YuukaFlow
    const run = () => runFlow(loaded, { A: () => 'x', B: () => {}, C: async () => 'y' }, null)
    expectTypeOf(run).returns.resolves.toEqualTypeOf<FlowResult<YuukaFlow>>()
    expectTypeOf<FlowResult<YuukaFlow>['endNode']>().toEqualTypeOf<string>()
  })
})

describe('subflow', () => {
  const dexImpl = defineImplementations<ScreenCtx>()(dexFlow, {
    List: () => 'Close',
    Detail: () => 'Return',
    Back: noop,
    OpenPiece: noop,
  })

  it('fits a parent node whose ports cover the child terminals', () => {
    const impl = subflow(dexFlow, dexImpl)
    expectTypeOf(impl).toEqualTypeOf<(ctx: ScreenCtx, step: StepInfo) => Promise<'Back' | 'OpenPiece'>>()
    defineImplementations<ScreenCtx>()(screenFlow, {
      Today: () => 'Dex',
      Cutting: () => 'Cancel',
      Collecting: () => 'Done',
      Dex: subflow(dexFlow, dexImpl),
    })
  })

  it('rejects a child terminal the parent node has no port for', () => {
    const narrow = {
      format: 'yuuka-flow',
      version: 1,
      name: 'Narrow',
      entryNodeName: 'Dex',
      flowNodes: [
        { name: 'Dex', outputPorts: { Back: 'End' } },
        { name: 'End', outputPorts: {} },
      ],
    } as const satisfies YuukaFlow
    defineImplementations<ScreenCtx>()(narrow, {
      // @ts-expect-error DexFlow can end on OpenPiece, which Narrow.Dex does not have
      Dex: subflow(dexFlow, dexImpl),
      End: noop,
    })
  })

  it('allows parent ports the child never produces', () => {
    const wide = {
      format: 'yuuka-flow',
      version: 1,
      name: 'Wide',
      entryNodeName: 'Dex',
      flowNodes: [
        { name: 'Dex', outputPorts: { Back: 'End', OpenPiece: 'End', Extra: 'End' } },
        { name: 'End', outputPorts: {} },
      ],
    } as const satisfies YuukaFlow
    defineImplementations<ScreenCtx>()(wide, { Dex: subflow(dexFlow, dexImpl), End: noop })
  })
})

describe('waitFor', () => {
  it('accepts sources with one, two or three parameters', () => {
    const sources: Source[] = [(_s) => {}, (_s, fire) => fire(), (_s, _fire, fail) => fail(new Error())]
    expect(sources).toHaveLength(3)
  })

  it('resolves to the union of source keys', () => {
    const signal = new AbortController().signal
    const wait = () => waitFor(signal, { A: on(button, 'x'), B: on(button, 'y'), '': on(button, 'z') })
    expectTypeOf(wait).returns.resolves.toEqualTypeOf<'A' | 'B' | ''>()
  })
})
