/**
 * An event source for {@link waitFor}. Call `fire` when the event happens;
 * remove every listener when `signal` aborts.
 */
export type Source = (signal: AbortSignal, fire: () => void) => void

/**
 * Waits until one of `sources` fires and resolves with its key (the port).
 * Rejects with `signal.reason` if `signal` aborts first. All listeners are removed either way.
 *
 * Note: write a `__proto__` port as a computed key (`{ ['__proto__']: ... }`),
 * otherwise the object literal sets the prototype instead.
 */
export function waitFor<P extends string>(signal: AbortSignal, sources: Record<P, Source>): Promise<P> {
  return new Promise<P>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason)
      return
    }

    const controllers: AbortController[] = []
    let settled = false
    const settle = (reason: unknown) => {
      settled = true
      signal.removeEventListener('abort', onAbort)
      for (const c of controllers) c.abort(reason)
    }
    const onAbort = () => {
      if (settled) return
      settle(signal.reason)
      reject(signal.reason)
    }
    signal.addEventListener('abort', onAbort, { once: true })

    for (const port of Object.keys(sources) as P[]) {
      if (settled) break
      const controller = new AbortController()
      controllers.push(controller)
      const fire = () => {
        if (settled || controller.signal.aborted) return
        settle(new DOMException(`waitFor resolved with ${JSON.stringify(port)}`, 'AbortError'))
        resolve(port)
      }
      try {
        sources[port](controller.signal, fire)
      } catch (error) {
        if (!settled) {
          settle(error)
          reject(error)
        }
      }
    }
  })
}

/**
 * A {@link Source} that fires on `target`'s `type` event.
 * When `guard` returns `false` the event is ignored and waiting continues.
 */
export function on(target: EventTarget, type: string, guard?: (event: Event) => boolean): Source {
  return (signal, fire) => {
    target.addEventListener(
      type,
      (event) => {
        if (!guard || guard(event)) fire()
      },
      { signal },
    )
  }
}
