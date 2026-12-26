import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { on, runFlow, waitFor, type Source, type YuukaFlow } from 'yuuka-flow'

/** An EventTarget that counts its listeners. */
class Button extends EventTarget {
  listeners = 0
  override addEventListener(...[type, cb, opts]: Parameters<EventTarget['addEventListener']>) {
    const signal = typeof opts === 'object' ? opts.signal : undefined
    if (signal?.aborted) return
    this.listeners++
    signal?.addEventListener('abort', () => this.listeners--, { once: true })
    super.addEventListener(type, cb, opts)
  }
  click() {
    this.dispatchEvent(new Event('click'))
  }
}

describe('waitFor', () => {
  it('resolves with the port of the first source that fires and removes all listeners', async () => {
    const a = new Button()
    const b = new Button()
    const controller = new AbortController()
    const wait = waitFor(controller.signal, { A: on(a, 'click'), B: on(b, 'click') })
    expect(a.listeners + b.listeners).toBe(2)
    b.click()
    await expect(wait).resolves.toBe('B')
    expect(a.listeners + b.listeners).toBe(0)
  })

  it('uses only the first of several sources firing in the same turn', async () => {
    const a = new Button()
    const b = new Button()
    const wait = waitFor(new AbortController().signal, { A: on(a, 'click'), B: on(b, 'click') })
    b.click()
    a.click()
    await expect(wait).resolves.toBe('B')
  })

  it('supports the empty-string port', async () => {
    const a = new Button()
    const wait = waitFor(new AbortController().signal, { '': on(a, 'click') })
    a.click()
    await expect(wait).resolves.toBe('')
  })

  it('rejects with signal.reason on abort and removes listeners', async () => {
    const a = new Button()
    const controller = new AbortController()
    const wait = waitFor(controller.signal, { A: on(a, 'click') })
    const reason = new Error('stop')
    controller.abort(reason)
    await expect(wait).rejects.toBe(reason)
    expect(a.listeners).toBe(0)
    a.click() // no effect
  })

  it('rejects immediately when already aborted without subscribing', async () => {
    const a = new Button()
    const controller = new AbortController()
    controller.abort()
    await expect(waitFor(controller.signal, { A: on(a, 'click') })).rejects.toBe(controller.signal.reason)
    expect(a.listeners).toBe(0)
  })

  it('handles a source that fires synchronously while subscribing', async () => {
    const later = vi.fn<Source>()
    const wait = waitFor(new AbortController().signal, {
      Now: (_, fire) => fire(),
      Later: later,
    })
    await expect(wait).resolves.toBe('Now')
    expect(later).not.toHaveBeenCalled()
  })

  it('gives each source its own signal, aborted once settled', async () => {
    const signals: AbortSignal[] = []
    let fireA!: () => void
    const wait = waitFor(new AbortController().signal, {
      A: (s, fire) => (signals.push(s), (fireA = fire)),
      B: (s) => void signals.push(s),
    })
    expect(signals[0]).not.toBe(signals[1])
    expect(signals.some((s) => s.aborted)).toBe(false)
    fireA()
    await wait
    expect(signals.every((s) => s.aborted)).toBe(true)
  })

  it('rejects when a source throws while subscribing', async () => {
    const error = new Error('bad source')
    const wait = waitFor(new AbortController().signal, {
      A: () => {
        throw error
      },
    })
    await expect(wait).rejects.toBe(error)
  })

  it('rejects when a source calls fail, and removes all listeners', async () => {
    const button = new Button()
    const error = new Error('load failed')
    let failA!: (error: unknown) => void
    let fireA!: () => void
    const wait = waitFor(new AbortController().signal, {
      A: (_, fire, fail) => ((fireA = fire), (failA = fail)),
      B: on(button, 'click'),
    })
    failA(error)
    fireA() // too late
    failA(new Error('second'))
    await expect(wait).rejects.toBe(error)
    expect(button.listeners).toBe(0)
  })

  it('stops subscribing when a source fails synchronously', async () => {
    const later = vi.fn<Source>()
    const error = new Error('bad')
    await expect(
      waitFor(new AbortController().signal, { A: (_s, _fire, fail) => fail(error), B: later }),
    ).rejects.toBe(error)
    expect(later).not.toHaveBeenCalled()
  })

  it('ignores fail after another source fired', async () => {
    let failA!: (error: unknown) => void
    const wait = waitFor(new AbortController().signal, {
      A: (_s, _fire, fail) => void (failA = fail),
      B: (_, fire) => fire(),
    })
    failA(new Error('late'))
    await expect(wait).resolves.toBe('B')
  })

  it('rejects when an async source rejects', async () => {
    const button = new Button()
    const error = new Error('async source')
    const wait = waitFor(new AbortController().signal, {
      A: async () => {
        await null
        throw error
      },
      B: on(button, 'click'),
    })
    await expect(wait).rejects.toBe(error)
    expect(button.listeners).toBe(0)
  })

  it('rejects when a source returns a promise of another realm that rejects', async () => {
    const button = new Button()
    const error = new Error('other realm')
    const foreign: Promise<never> = runInNewContext('(error) => Promise.reject(error)')(error)
    expect(foreign).not.toBeInstanceOf(Promise)
    const wait = waitFor(new AbortController().signal, { A: () => foreign, B: on(button, 'click') })
    setTimeout(() => button.click(), 20) // ends the wait if the rejection got lost
    await expect(wait).rejects.toBe(error)
    expect(button.listeners).toBe(0)
  })

  it('rejects when a guard aborts the signal, even if it then accepts the event', async () => {
    const button = new Button()
    const controller = new AbortController()
    const reason = new Error('stop')
    const wait = waitFor(controller.signal, { Go: on(button, 'click', () => (controller.abort(reason), true)) })
    button.click()
    await expect(wait).rejects.toBe(reason)
    expect(button.listeners).toBe(0)
  })

  it('ignores an async source that rejects because the wait is over', async () => {
    const button = new Button()
    const wait = waitFor(new AbortController().signal, {
      A: async (signal) => {
        await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
      },
      B: on(button, 'click'),
    })
    button.click()
    await expect(wait).resolves.toBe('B')
    await new Promise((r) => setTimeout(r, 0)) // an unhandled rejection would fail the test run
  })

  it('fails the node when a guard throws in a running flow', async () => {
    const button = new Button()
    const flow = {
      format: 'yuuka-flow',
      version: 1,
      name: 'F',
      entryNodeName: 'A',
      flowNodes: [
        { name: 'A', outputPorts: { Go: 'B' } },
        { name: 'B', outputPorts: {} },
      ],
    } as const satisfies YuukaFlow
    const cause = new Error('guard')
    const guard = () => {
      throw cause
    }
    const run = runFlow(flow, { A: (_, { signal }) => waitFor(signal, { Go: on(button, 'click', guard) }), B: () => {} }, null)
    button.click()
    await expect(run).rejects.toMatchObject({ code: 'node-failed', node: 'A', cause })
  })
})

describe('on', () => {
  it('rejects the wait when the guard throws', async () => {
    const button = new Button()
    const error = new Error('guard')
    const wait = waitFor(new AbortController().signal, {
      Go: on(button, 'click', () => {
        throw error
      }),
      Other: on(button, 'click'),
    })
    button.click()
    await expect(wait).rejects.toBe(error)
    expect(button.listeners).toBe(0)
  })

  it('can still be called with two arguments; a guard error is then thrown to the event target', () => {
    // As an EventTarget, but it lets listener errors through instead of reporting them globally.
    let listener!: (event: Event) => void
    const target = { addEventListener: (_: string, cb: (event: Event) => void) => void (listener = cb) }
    const error = new Error('guard')
    const fire = vi.fn()
    on(target as unknown as EventTarget, 'click', () => {
      throw error
    })(new AbortController().signal, fire)
    expect(() => listener(new Event('click'))).toThrow(error)
    expect(fire).not.toHaveBeenCalled()
  })

  it('keeps waiting while the guard returns false', async () => {
    const button = new Button()
    let allowed = false
    const guard = vi.fn(() => allowed)
    const wait = waitFor(new AbortController().signal, { Go: on(button, 'click', guard) })
    button.click()
    expect(guard).toHaveBeenCalledTimes(1)
    allowed = true
    button.click()
    await expect(wait).resolves.toBe('Go')
    expect(guard).toHaveBeenCalledTimes(2)
    expect(button.listeners).toBe(0)
  })

  it('passes the event to the guard', async () => {
    const target = new EventTarget()
    const wait = waitFor(new AbortController().signal, {
      Enter: on(target, 'key', (e) => (e as CustomEvent<string>).detail === 'Enter'),
    })
    target.dispatchEvent(new CustomEvent('key', { detail: 'Escape' }))
    target.dispatchEvent(new CustomEvent('key', { detail: 'Enter' }))
    await expect(wait).resolves.toBe('Enter')
  })
})
