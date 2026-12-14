import { describe, expect, it, vi } from 'vitest'
import { on, waitFor, type Source } from 'yuuka-flow'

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
})

describe('on', () => {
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
