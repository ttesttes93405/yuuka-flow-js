/**
 * An event source for {@link waitFor}. Call `fire` when the event happens, or `fail` when
 * something goes wrong and waiting makes no sense any more; remove every listener when `signal` aborts.
 * A source that throws, or that is async and rejects, fails as well.
 */
export type Source = (signal: AbortSignal, fire: () => void, fail: (error: unknown) => void) => void

/**
 * Waits until one of `sources` fires and resolves with its key (the port).
 * Rejects with `signal.reason` if `signal` aborts first, or with the error if a source fails first.
 * All listeners are removed in every case.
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
    const fail = (error: unknown) => {
      if (settled) return
      settle(error)
      reject(error)
    }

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
        const returned: unknown = sources[port](controller.signal, fire, fail)
        // An async function is a valid Source for TypeScript, so its rejection must not get lost.
        // Not `instanceof Promise`: that misses promises from another realm (an iframe) and other thenables.
        if (typeof (returned as PromiseLike<unknown> | undefined)?.then === 'function') {
          Promise.resolve(returned).catch(fail)
        }
      } catch (error) {
        fail(error)
      }
    }
  })
}

/**
 * A {@link Source} that fires on `target`'s `type` event.
 * When `guard` returns `false` the event is ignored and waiting continues.
 * When `guard` throws, the wait fails with that error.
 */
export function on(
  target: EventTarget,
  type: string,
  guard?: (event: Event) => boolean,
): (signal: AbortSignal, fire: () => void, fail?: (error: unknown) => void) => void {
  return (signal, fire, fail) => {
    target.addEventListener(
      type,
      (event) => {
        let accepted: boolean
        try {
          accepted = !guard || guard(event)
        } catch (error) {
          if (!fail) throw error // called by hand with only two arguments
          fail(error)
          return
        }
        if (accepted) fire()
      },
      { signal },
    )
  }
}
