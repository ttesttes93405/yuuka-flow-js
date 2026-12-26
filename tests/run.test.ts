import { describe, expect, it, vi } from 'vitest'
import { FlowRuntimeError, runFlow, subflow, waitFor, type StepInfo, type Transition, type YuukaFlow } from 'yuuka-flow'
import { screenFlow } from './flows/screen.yuuka.js'

const linear = {
  format: 'yuuka-flow',
  version: 1,
  name: 'Linear',
  entryNodeName: 'A',
  flowNodes: [
    { name: 'A', outputPorts: { Next: 'B' } },
    { name: 'B', outputPorts: { Next: 'C' } },
    { name: 'C', outputPorts: {} },
  ],
} as const satisfies YuukaFlow

const deferred = <T = void>() => {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('runFlow', () => {
  it('runs from the entry node to a terminal and reports transitions', async () => {
    const transitions: Transition[] = []
    const ctx = { visited: [] as string[] }
    const result = await runFlow(
      linear,
      {
        A: (c) => (c.visited.push('A'), 'Next'),
        B: async (c) => {
          c.visited.push('B')
          return 'Next' as const // a single literal return in an async function needs `as const`
        },
        C: (c) => void c.visited.push('C'),
      },
      ctx,
      { onTransition: (t) => transitions.push(t) },
    )
    expect(result).toEqual({ endNode: 'C' })
    expect(ctx.visited).toEqual(['A', 'B', 'C'])
    expect(transitions).toEqual([
      { flowPath: ['Linear'], from: null, port: null, to: 'A' },
      { flowPath: ['Linear'], from: 'A', port: 'Next', to: 'B' },
      { flowPath: ['Linear'], from: 'B', port: 'Next', to: 'C' },
    ])
  })

  it('passes step info with a per-node signal that aborts when the node ends', async () => {
    const steps: StepInfo[] = []
    const record = (s: StepInfo) => {
      steps.push(s)
      expect(s.signal.aborted).toBe(false)
    }
    await runFlow(
      linear,
      { A: (_, s) => (record(s), 'Next'), B: (_, s) => (record(s), 'Next'), C: (_, s) => record(s) },
      null,
    )
    expect(steps.map((s) => [s.flow, s.node])).toEqual([
      ['Linear', 'A'],
      ['Linear', 'B'],
      ['Linear', 'C'],
    ])
    expect(new Set(steps.map((s) => s.signal)).size).toBe(3)
    expect(steps.every((s) => s.signal.aborted)).toBe(true)
  })

  it('aborts the node signal even when the implementation fails', async () => {
    let signal: AbortSignal | undefined
    await expect(
      runFlow(linear, { A: (_, s) => ((signal = s.signal), Promise.reject(new Error('x'))), B: () => 'Next', C: () => {} }, null),
    ).rejects.toThrow(FlowRuntimeError)
    expect(signal?.aborted).toBe(true)
  })

  it('calls onTransition before the node implementation', async () => {
    const log: string[] = []
    await runFlow(
      linear,
      { A: () => (log.push('impl A'), 'Next'), B: () => (log.push('impl B'), 'Next'), C: () => void log.push('impl C') },
      null,
      { onTransition: (t) => log.push(`enter ${t.to}`) },
    )
    expect(log).toEqual(['enter A', 'impl A', 'enter B', 'impl B', 'enter C', 'impl C'])
  })

  it('fails the flow when onTransition throws, without wrapping', async () => {
    const boom = new Error('boom')
    const b = vi.fn(() => 'Next' as const)
    await expect(
      runFlow(linear, { A: () => 'Next', B: b, C: () => {} }, null, {
        onTransition: (t) => {
          if (t.to === 'B') throw boom
        },
      }),
    ).rejects.toBe(boom)
    expect(b).not.toHaveBeenCalled()
  })

  it('ignores the return value of terminal nodes', async () => {
    const loose: YuukaFlow = linear
    const result = await runFlow(loose, { A: () => 'Next', B: () => 'Next', C: () => 'whatever' }, null)
    expect(result.endNode).toBe('C')
  })

  describe('implementation checks', () => {
    it('rejects missing implementations before running anything', async () => {
      const a = vi.fn(() => 'Next')
      const loose: YuukaFlow = linear
      const error = await runFlow(loose, { A: a, B: () => 'Next' }, null).catch((e) => e)
      expect(error).toBeInstanceOf(FlowRuntimeError)
      expect(error.code).toBe('missing-implementation')
      expect(error.message).toContain('"C"')
      expect(a).not.toHaveBeenCalled()
    })

    it('rejects extra implementations', async () => {
      const loose: YuukaFlow = linear
      const error = await runFlow(loose, { A: () => 'Next', B: () => 'Next', C: () => {}, D: () => {} }, null).catch(
        (e) => e,
      )
      expect(error.code).toBe('extra-implementation')
      expect(error.message).toContain('"D"')
    })

    it('reports both differences, preferring missing-implementation', async () => {
      const loose: YuukaFlow = linear
      const error = await runFlow(loose, { A: () => 'Next', B: () => 'Next', X: () => {} }, null).catch((e) => e)
      expect(error.code).toBe('missing-implementation')
      expect(error.message).toContain('"C"')
      expect(error.message).toContain('"X"')
    })

    it('does not accept inherited properties as implementations', async () => {
      const flow: YuukaFlow = {
        format: 'yuuka-flow',
        version: 1,
        name: 'Proto',
        entryNodeName: 'toString',
        flowNodes: [{ name: 'toString', outputPorts: {} }],
      }
      const error = await runFlow(flow, {}, null).catch((e) => e)
      expect(error.code).toBe('missing-implementation')
    })
  })

  describe('ports', () => {
    it('rejects unknown ports with a helpful message', async () => {
      const loose: YuukaFlow = linear
      const error = await runFlow(loose, { A: () => 'Nxet', B: () => 'Next', C: () => {} }, null).catch((e) => e)
      expect(error).toBeInstanceOf(FlowRuntimeError)
      expect(error.code).toBe('unknown-port')
      expect(error.node).toBe('A')
      expect(error.message).toContain('"A"')
      expect(error.message).toContain('"Nxet"')
      expect(error.message).toContain('"Next"')
    })

    it('rejects undefined from a non-terminal node', async () => {
      const loose: YuukaFlow = linear
      const error = await runFlow(loose, { A: () => {}, B: () => 'Next', C: () => {} }, null).catch((e) => e)
      expect(error.code).toBe('unknown-port')
    })

    it('does not treat prototype properties as ports', async () => {
      const loose: YuukaFlow = linear
      const error = await runFlow(loose, { A: () => 'toString', B: () => 'Next', C: () => {} }, null).catch((e) => e)
      expect(error.code).toBe('unknown-port')
    })
  })

  describe('errors', () => {
    it('wraps thrown errors as node-failed with the cause', async () => {
      const cause = new Error('kaput')
      const error = await runFlow(
        linear,
        {
          A: () => 'Next',
          B: () => {
            throw cause
          },
          C: () => {},
        },
        null,
      ).catch((e) => e)
      expect(error).toBeInstanceOf(FlowRuntimeError)
      expect(error.code).toBe('node-failed')
      expect(error.cause).toBe(cause)
      expect(error.flowPath).toEqual(['Linear'])
      expect(error.node).toBe('B')
      expect(error.message).toContain('Linear')
      expect(error.message).toContain('"B"')
    })

    it('wraps async rejections as node-failed', async () => {
      const cause = new Error('later')
      const error = await runFlow(linear, { A: async () => Promise.reject(cause), B: () => 'Next', C: () => {} }, null).catch(
        (e) => e,
      )
      expect(error.code).toBe('node-failed')
      expect(error.cause).toBe(cause)
    })
  })

  describe('values that cannot be printed', () => {
    const circular: Record<string, unknown> = {}
    circular.self = circular
    const noString = Object.create(null)

    it.each([['a BigInt', 1n], ['a circular object', circular], ['an object without toString', noString], ['a symbol', Symbol('s')]])(
      'returning %s is still an unknown-port error',
      async (_, value) => {
        const impl = { A: () => value, B: () => 'Next', C: () => {} } as unknown as Record<string, () => string>
        const error = await runFlow(linear as YuukaFlow, impl, null).catch((e) => e)
        expect(error).toBeInstanceOf(FlowRuntimeError)
        expect(error.code).toBe('unknown-port')
        expect(error.node).toBe('A')
      },
    )

    it.each([
      ['an object without toString', noString],
      ['a circular object without toString', Object.assign(Object.create(null), { circular })],
      ['an error whose toString throws', { toString: () => { throw new Error('no') } }],
      ['a symbol', Symbol('s')],
      ['undefined', undefined],
    ])('throwing %s is still a node-failed error with the cause', async (_, value) => {
      const fails = () => {
        throw value
      }
      const error = await runFlow(linear, { A: fails, B: () => 'Next', C: () => {} }, null).catch((e) => e)
      expect(error).toBeInstanceOf(FlowRuntimeError)
      expect(error.code).toBe('node-failed')
      expect(error.cause).toBe(value)
    })
  })

  describe('loops that never wait', () => {
    const spin = {
      format: 'yuuka-flow',
      version: 1,
      name: 'Spin',
      entryNodeName: 'Load',
      flowNodes: [
        { name: 'Load', outputPorts: { Error: 'Retry' } },
        { name: 'Retry', outputPorts: { Again: 'Load' } },
      ],
    } as const satisfies YuukaFlow
    /** Runs until a timer aborts. `visit` throws after `limit` visits, so a blocked event loop fails the test instead of hanging it. */
    const stopByTimer = async (start: (visit: () => void, signal: AbortSignal) => Promise<unknown>, limit: number) => {
      const controller = new AbortController()
      const reason = new Error('stopped by the timer')
      setTimeout(() => controller.abort(reason), 10)
      let visits = 0
      const visit = () => {
        if (++visits > limit) throw new Error('the event loop never ran')
      }
      await expect(start(visit, controller.signal)).rejects.toBe(reason)
    }

    it('can be stopped when the nodes return synchronously', () =>
      stopByTimer(
        (visit, signal) => runFlow(spin, { Load: () => (visit(), 'Error'), Retry: () => 'Again' }, null, { signal }),
        500_000,
      ))

    it('can be stopped when the nodes only wait for microtasks', () =>
      stopByTimer(
        (visit, signal) =>
          runFlow(
            spin,
            { Load: async () => (await null, visit(), 'Error' as const), Retry: async () => 'Again' as const },
            null,
            { signal },
          ),
        500_000,
      ))

    it('can be stopped when every node is slow but synchronous', () =>
      stopByTimer(
        (visit, signal) =>
          runFlow(
            spin,
            {
              Load: () => {
                visit()
                for (const end = performance.now() + 50; performance.now() < end; );
                return 'Error'
              },
              Retry: () => 'Again',
            },
            null,
            { signal },
          ),
        40,
      ))

    it('can be stopped when the loop goes through, or is inside, a subflow', async () => {
      const child = {
        ...spin,
        name: 'Child',
        entryNodeName: 'In',
        flowNodes: [
          { name: 'In', outputPorts: { Out: 'Error' } },
          { name: 'Error', outputPorts: {} },
        ],
      } as const satisfies YuukaFlow
      await stopByTimer(
        (visit, signal) =>
          runFlow(
            spin,
            { Load: subflow(child, { In: () => (visit(), 'Out'), Error: () => {} }), Retry: () => 'Again' },
            null,
            { signal },
          ),
        500_000,
      )
      const parent: YuukaFlow = { ...spin, flowNodes: [{ name: 'Load', outputPorts: {} }] }
      await stopByTimer(
        (visit, signal) =>
          runFlow(
            parent,
            { Load: subflow(spin as YuukaFlow, { Load: () => (visit(), 'Error'), Retry: () => 'Again' }) },
            null,
            { signal },
          ),
        500_000,
      )
    })

    it('does not run the event loop between the nodes of a short run', async () => {
      const flowNodes = Array.from({ length: 900 }, (_, i) => ({
        name: `N${i}`,
        outputPorts: (i < 899 ? { Next: `N${i + 1}` } : {}) as Record<string, string>,
      }))
      let ranAfter = -1
      let visits = 0
      setImmediate(() => (ranAfter = visits))
      const impl = Object.fromEntries(flowNodes.map((n) => [n.name, () => (visits++, 'Next')]))
      await runFlow({ format: 'yuuka-flow', version: 1, name: 'Long', entryNodeName: 'N0', flowNodes }, impl, null)
      expect(visits).toBe(900)
      expect(ranAfter).toBe(-1)
    })

    it('never pauses between nodes when the nodes really wait, however long the run is', async () => {
      let gap: ReturnType<typeof setImmediate> | undefined
      let missed = 0
      let visits = 0
      const wait = async () => {
        clearImmediate(gap)
        await new Promise((r) => setTimeout(r, visits++ % 500 === 0 ? 600 : 0))
        gap = setImmediate(() => missed++) // runs only if the event loop runs before the next node starts
      }
      const controller = new AbortController()
      const reason = new Error('done')
      const run = runFlow(
        spin,
        {
          Load: async () => (await wait(), 'Error' as const),
          Retry: async () => {
            await wait()
            if (visits >= 1500) {
              clearImmediate(gap)
              controller.abort(reason)
            }
            return 'Again' as const
          },
        },
        null,
        { signal: controller.signal },
      )
      await expect(run).rejects.toBe(reason)
      expect(missed).toBe(0)
    }, 20_000)
  })

  describe('cancellation', () => {
    it('finishes synchronous cleanup before the caller sees the rejection', async () => {
      const log: string[] = []
      const controller = new AbortController()
      const run = runFlow(
        linear,
        {
          A: async (_, { signal }) => {
            signal.addEventListener('abort', () => log.push('listener'))
            try {
              return await waitFor(signal, { Next: () => {} })
            } finally {
              log.push('finally')
            }
          },
          B: () => 'Next',
          C: () => {},
        },
        null,
        { signal: controller.signal },
      )
      controller.abort()
      log.push('abort() returned')
      await run.catch(() => log.push('rejected'))
      expect(log).toEqual(['listener', 'abort() returned', 'finally', 'rejected'])
    })

    it('rejects immediately when the signal is already aborted', async () => {
      const controller = new AbortController()
      controller.abort()
      const a = vi.fn(() => 'Next' as const)
      const onTransition = vi.fn()
      await expect(runFlow(linear, { A: a, B: () => 'Next', C: () => {} }, null, { signal: controller.signal, onTransition })).rejects.toBe(
        controller.signal.reason,
      )
      expect(a).not.toHaveBeenCalled()
      expect(onTransition).not.toHaveBeenCalled()
    })

    it('stops an endless flow with signal.reason and aborts the node signal with the same reason', async () => {
      const controller = new AbortController()
      const entered = deferred()
      let nodeSignal: AbortSignal | undefined
      const onTransition = vi.fn()
      const run = runFlow(
        screenFlow,
        {
          Today: (_, s) => {
            nodeSignal = s.signal
            entered.resolve()
            return new Promise<never>(() => {}) // never settles; ignores the signal on purpose
          },
          Cutting: () => 'Cancel',
          Collecting: () => 'Done',
          Dex: () => 'Back',
        },
        null,
        { signal: controller.signal, onTransition },
      )
      await entered.promise
      const reason = new DOMException('stop', 'AbortError')
      controller.abort(reason)
      await expect(run).rejects.toBe(reason)
      expect(nodeSignal?.aborted).toBe(true)
      expect(nodeSignal?.reason).toBe(reason)
      expect(onTransition).toHaveBeenCalledTimes(1)
    })

    it('ignores results that arrive after the abort', async () => {
      const controller = new AbortController()
      const gate = deferred<'Next'>()
      const b = vi.fn(() => 'Next' as const)
      const run = runFlow(linear, { A: () => gate.promise, B: b, C: () => {} }, null, { signal: controller.signal })
      controller.abort()
      gate.resolve('Next')
      await expect(run).rejects.toBe(controller.signal.reason)
      await new Promise((r) => setTimeout(r, 0))
      expect(b).not.toHaveBeenCalled()
    })

    it('does not wrap the abort reason when the implementation rejects with it', async () => {
      const controller = new AbortController()
      const run = runFlow(
        linear,
        {
          A: (_, s) =>
            new Promise<'Next'>((_, reject) => s.signal.addEventListener('abort', () => reject(s.signal.reason))),
          B: () => 'Next',
          C: () => {},
        },
        null,
        { signal: controller.signal },
      )
      controller.abort()
      await expect(run).rejects.toBe(controller.signal.reason)
      expect((await run.catch((e) => e)).name).toBe('AbortError')
    })

    it.each([
      ['returns a port', () => 'Next' as const],
      ['throws', () => { throw new Error('ignored') }],
    ])('rejects with the reason when a node aborts the flow itself and then %s', async (_, end) => {
      const controller = new AbortController()
      const reason = new Error('stopped by the node')
      const b = vi.fn(() => 'Next' as const)
      const run = runFlow(linear, { A: () => (controller.abort(reason), end()), B: b, C: () => {} }, null, {
        signal: controller.signal,
      })
      await expect(run).rejects.toBe(reason)
      expect(b).not.toHaveBeenCalled()
    })

    it('rejects with the reason when the flow is aborted during the terminal node', async () => {
      const controller = new AbortController()
      const reason = new Error('stopped at the end')
      const run = runFlow(linear, { A: () => 'Next', B: () => 'Next', C: () => controller.abort(reason) }, null, {
        signal: controller.signal,
      })
      await expect(run).rejects.toBe(reason)
    })

    it.each([[null], [0], ['']])('keeps the falsy abort reason %j', async (reason) => {
      const controller = new AbortController()
      let nodeSignal: AbortSignal | undefined
      const run = runFlow(
        linear,
        { A: (_, s) => ((nodeSignal = s.signal), new Promise<never>(() => {})), B: () => 'Next', C: () => {} },
        null,
        { signal: controller.signal },
      )
      controller.abort(reason)
      await expect(run).rejects.toBe(reason)
      expect(nodeSignal?.reason).toBe(reason)
    })

    it('leaves no listeners on options.signal, also when the flow pauses or fails', async () => {
      const controller = new AbortController()
      const { signal } = controller
      let listeners = 0
      const add = vi.spyOn(signal, 'addEventListener').mockImplementation(() => void listeners++)
      const remove = vi.spyOn(signal, 'removeEventListener').mockImplementation(() => void listeners--)
      const loop: YuukaFlow = { ...linear, flowNodes: [{ name: 'A', outputPorts: { Again: 'A' } }] }
      let visits = 0
      const error = new Error('enough')
      const run = runFlow(
        loop,
        {
          A: () => {
            if (++visits > 1500) throw error
            return 'Again'
          },
        },
        null,
        { signal },
      )
      await expect(run).rejects.toMatchObject({ cause: error })
      expect(add.mock.calls.length).toBeGreaterThan(1500) // the nodes, and at least one pause
      expect(remove).toHaveBeenCalled()
      expect(listeners).toBe(0)
    })

    it('stops before the next node when onTransition aborts', async () => {
      const controller = new AbortController()
      const reason = new Error('stopped in onTransition')
      const b = vi.fn(() => 'Next' as const)
      const run = runFlow(linear, { A: () => 'Next', B: b, C: () => {} }, null, {
        signal: controller.signal,
        onTransition: (t) => {
          if (t.to === 'B') controller.abort(reason)
        },
      })
      await expect(run).rejects.toBe(reason)
      expect(b).not.toHaveBeenCalled()
    })
  })

  it('accepts flows loaded at runtime (no literal types)', async () => {
    const loaded: YuukaFlow = JSON.parse(JSON.stringify(linear))
    const impl: Record<string, () => string | void> = { A: () => 'Next', B: () => 'Next', C: () => {} }
    const result = await runFlow(loaded, impl, null)
    expect(result.endNode).toBe('C')
  })
})
