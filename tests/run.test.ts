import { describe, expect, it, vi } from 'vitest'
import { FlowRuntimeError, runFlow, type StepInfo, type Transition, type YuukaFlow } from 'yuuka-flow'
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

  describe('cancellation', () => {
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
