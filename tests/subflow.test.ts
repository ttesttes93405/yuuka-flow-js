import { describe, expect, it, vi } from 'vitest'
import { defineImplementations, FlowRuntimeError, runFlow, subflow, type Transition, type YuukaFlow } from 'yuuka-flow'
import { dexFlow } from './flows/dex.yuuka.js'
import { screenFlow } from './flows/screen.yuuka.js'

interface Ctx {
  log: string[]
  dexChoices: string[]
}

const dexImpl = defineImplementations<Ctx>()(dexFlow, {
  List: (ctx) => (ctx.dexChoices.shift() === 'select' ? 'Select' : 'Close'),
  Detail: (ctx) => (ctx.dexChoices.shift() === 'open' ? 'Open' : 'Return'),
  Back: (ctx) => void ctx.log.push('dex back'),
  OpenPiece: (ctx) => void ctx.log.push('dex open'),
})

const outer = {
  format: 'yuuka-flow',
  version: 1,
  name: 'Outer',
  entryNodeName: 'Dex',
  flowNodes: [
    { name: 'Dex', outputPorts: { Back: 'Closed', OpenPiece: 'Piece' } },
    { name: 'Closed', outputPorts: {} },
    { name: 'Piece', outputPorts: {} },
  ],
} as const satisfies YuukaFlow

describe('subflow', () => {
  it("returns the child's terminal node as the parent's port and forwards transitions", async () => {
    const transitions: Transition[] = []
    const ctx: Ctx = { log: [], dexChoices: ['select', 'back', 'select', 'open'] }
    const result = await runFlow(
      outer,
      {
        Dex: subflow(dexFlow, dexImpl),
        Closed: (c) => void c.log.push('closed'),
        Piece: (c) => void c.log.push('piece'),
      },
      ctx,
      { onTransition: (t) => transitions.push(t) },
    )
    expect(result.endNode).toBe('Piece')
    expect(ctx.log).toEqual(['dex open', 'piece'])
    expect(transitions).toEqual([
      { flowPath: ['Outer'], from: null, port: null, to: 'Dex' },
      { flowPath: ['Outer', 'DexFlow'], from: null, port: null, to: 'List' },
      { flowPath: ['Outer', 'DexFlow'], from: 'List', port: 'Select', to: 'Detail' },
      { flowPath: ['Outer', 'DexFlow'], from: 'Detail', port: 'Return', to: 'List' },
      { flowPath: ['Outer', 'DexFlow'], from: 'List', port: 'Select', to: 'Detail' },
      { flowPath: ['Outer', 'DexFlow'], from: 'Detail', port: 'Open', to: 'OpenPiece' },
      { flowPath: ['Outer'], from: 'Dex', port: 'OpenPiece', to: 'Piece' },
    ])
  })

  it('passes the parent context and the child flow name in step info', async () => {
    const seen: [string, string][] = []
    const ctx: Ctx = { log: [], dexChoices: [] }
    await runFlow(
      outer,
      {
        Dex: subflow(dexFlow, {
          List: (c, s) => (expect(c).toBe(ctx), seen.push([s.flow, s.node]), 'Close'),
          Detail: () => 'Return',
          Back: (_, s) => void seen.push([s.flow, s.node]),
          OpenPiece: () => {},
        }),
        Closed: () => {},
        Piece: () => {},
      },
      ctx,
    )
    expect(seen).toEqual([
      ['DexFlow', 'List'],
      ['DexFlow', 'Back'],
    ])
  })

  it('nests flow paths', async () => {
    const inner = {
      format: 'yuuka-flow',
      version: 1,
      name: 'Inner',
      entryNodeName: 'Back',
      flowNodes: [{ name: 'Back', outputPorts: {} }],
    } as const satisfies YuukaFlow
    const middle = {
      format: 'yuuka-flow',
      version: 1,
      name: 'Middle',
      entryNodeName: 'Run',
      flowNodes: [
        { name: 'Run', outputPorts: { Back: 'Back' } },
        { name: 'Back', outputPorts: {} },
      ],
    } as const satisfies YuukaFlow
    const paths: string[] = []
    await runFlow(
      outer,
      {
        Dex: subflow(middle, { Run: subflow(inner, { Back: () => {} }), Back: () => {} }),
        Closed: () => {},
        Piece: () => {},
      },
      null,
      { onTransition: (t) => paths.push(`${t.flowPath.join('/')}:${t.to}`) },
    )
    expect(paths).toEqual(['Outer:Dex', 'Outer/Middle:Run', 'Outer/Middle/Inner:Back', 'Outer/Middle:Back', 'Outer:Closed'])
  })

  it('stops the child when the parent is aborted', async () => {
    const controller = new AbortController()
    let childSignal: AbortSignal | undefined
    let entered!: () => void
    const ready = new Promise<void>((r) => (entered = r))
    const run = runFlow(
      screenFlow,
      {
        Today: () => 'Dex',
        Cutting: () => 'Cancel',
        Collecting: () => 'Done',
        Dex: subflow(dexFlow, {
          List: (_, s) => {
            childSignal = s.signal
            entered()
            return new Promise<never>(() => {})
          },
          Detail: () => 'Return',
          Back: () => {},
          OpenPiece: () => {},
        }),
      },
      null,
      { signal: controller.signal },
    )
    await ready
    controller.abort()
    await expect(run).rejects.toBe(controller.signal.reason)
    expect(childSignal?.aborted).toBe(true)
  })

  it('wraps child errors in node-failed, keeping the cause chain', async () => {
    const cause = new Error('child broke')
    const error = await runFlow(
      outer,
      {
        Dex: subflow(dexFlow, {
          List: () => {
            throw cause
          },
          Detail: () => 'Return',
          Back: () => {},
          OpenPiece: () => {},
        }),
        Closed: () => {},
        Piece: () => {},
      },
      null,
    ).catch((e) => e)
    expect(error).toBeInstanceOf(FlowRuntimeError)
    expect(error.code).toBe('node-failed')
    expect(error.flowPath).toEqual(['Outer'])
    expect(error.node).toBe('Dex')
    expect(error.cause).toBeInstanceOf(FlowRuntimeError)
    expect(error.cause.code).toBe('node-failed')
    expect(error.cause.flowPath).toEqual(['Outer', 'DexFlow'])
    expect(error.cause.node).toBe('List')
    expect(error.cause.cause).toBe(cause)
  })

  it('checks child implementations eagerly', () => {
    const loose: YuukaFlow = dexFlow
    expect(() => subflow(loose, { List: () => 'Close' })).toThrow(FlowRuntimeError)
  })

  it.each([['the first node of the child', 'List'], ['a later node of the child', 'Back']])(
    'does not wrap an error that onTransition throws when entering %s',
    async (_, at) => {
      const boom = new Error('boom')
      const closed = vi.fn()
      const run = runFlow(
        outer,
        { Dex: subflow(dexFlow, dexImpl), Closed: closed, Piece: () => {} },
        { log: [], dexChoices: [] },
        {
          onTransition: (t) => {
            if (t.to === at) throw boom
          },
        },
      )
      await expect(run).rejects.toBe(boom)
      expect(closed).not.toHaveBeenCalled()
    },
  )

  it('does not wrap an onTransition error from a subflow inside a subflow', async () => {
    const inner = { ...outer, name: 'Inner' } as const
    const top = { ...outer, name: 'Top', flowNodes: [{ name: 'Dex', outputPorts: {} }] } as YuukaFlow
    const innerImpl = { Dex: subflow(dexFlow, dexImpl), Closed: () => {}, Piece: () => {} }
    const boom = new Error('boom')
    const run = runFlow(top, { Dex: subflow(inner as YuukaFlow, innerImpl as never) }, { log: [], dexChoices: [] }, {
      onTransition: (t) => {
        if (t.flowPath.length === 3) throw boom
      },
    })
    await expect(run).rejects.toBe(boom)
  })

  it('still wraps a node error after a node handled an onTransition error', async () => {
    const child = subflow(dexFlow, dexImpl)
    const cause = new Error('node error')
    const run = runFlow(
      outer,
      {
        Dex: async (ctx, step) => {
          await child(ctx, step).catch(() => {})
          throw cause
        },
        Closed: () => {},
        Piece: () => {},
      },
      { log: [], dexChoices: [] } as Ctx,
      {
        onTransition: (t) => {
          if (t.to === 'List') throw new Error('boom')
        },
      },
    )
    await expect(run).rejects.toMatchObject({ code: 'node-failed', node: 'Dex', cause })
  })

  it('forwards transitions when the node passes a copy of its step, for example to add a time limit', async () => {
    const paths: string[] = []
    let childSignal: AbortSignal | undefined
    const limit = new AbortController()
    const child = subflow(dexFlow, {
      List: (_, s) => {
        childSignal = s.signal
        return new Promise<never>(() => {})
      },
      Detail: () => 'Return',
      Back: () => {},
      OpenPiece: () => {},
    })
    const run = runFlow(
      outer,
      {
        Dex: (ctx, step) =>
          child(ctx, { ...step, signal: AbortSignal.any([step.signal, limit.signal]) }).catch(() => 'Back' as const),
        Closed: () => {},
        Piece: () => {},
      },
      null,
      { onTransition: (t) => paths.push(`${t.flowPath.join('/')}:${t.to}`) },
    )
    limit.abort()
    await expect(run).resolves.toEqual({ endNode: 'Closed' })
    expect(childSignal?.aborted).toBe(true)
    expect(paths).toEqual(['Outer:Dex', 'Outer/DexFlow:List', 'Outer:Closed'])
  })

  it('stops before the child node when onTransition aborts inside the child', async () => {
    const controller = new AbortController()
    const reason = new Error('stop')
    const list = vi.fn(() => 'Close' as const)
    const run = runFlow(
      outer,
      { Dex: subflow(dexFlow, { ...dexImpl, List: list }), Closed: () => {}, Piece: () => {} },
      { log: [], dexChoices: [] } as Ctx,
      {
        signal: controller.signal,
        onTransition: (t) => {
          if (t.to === 'List') controller.abort(reason)
        },
      },
    )
    await expect(run).rejects.toBe(reason)
    expect(list).not.toHaveBeenCalled()
  })

  it('can run outside runFlow', async () => {
    const impl = subflow(dexFlow, dexImpl)
    const ctx: Ctx = { log: [], dexChoices: [] }
    await expect(impl(ctx, { signal: new AbortController().signal, flow: 'X', node: 'Y' })).resolves.toBe('Back')
  })
})
