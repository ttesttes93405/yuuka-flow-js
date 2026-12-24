/** Pause at the latest after this many steps in a row without waiting. */
const MAX_STEPS = 1000
/** Pause a loop at the latest after this time without waiting (its nodes are slow but synchronous). */
const MAX_MS = 500

/**
 * Lets the event loop run when a flow goes round and round without ever really waiting.
 * Otherwise timers and events, and so the code that would abort the flow, never run.
 *
 * It must not pause more often than needed: an event that arrives between two nodes has no listener and is lost.
 * A timer tells whether the event loop ran by itself since the last check; if so, no pause is needed.
 */
export class Breather {
  readonly #nodeCount: number
  #timer: ReturnType<typeof setTimeout> | undefined
  #steps = 0
  #since = 0

  constructor(nodeCount: number) {
    this.#nodeCount = nodeCount
    this.#restart()
  }

  /** Call after every node. True when the flow must `pause` before the next node. */
  stepNeedsPause(): boolean {
    if (this.#timer === undefined) {
      this.#restart()
      return false
    }
    this.#steps++
    if (this.#steps >= MAX_STEPS) return true
    // With more steps than nodes, some node ran twice: this is a loop, not just a slow start.
    return this.#steps > this.#nodeCount && performance.now() - this.#since >= MAX_MS
  }

  /** Lets the event loop run once. Ends early if `signal` aborts. */
  async pause(signal: AbortSignal | undefined): Promise<void> {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, 0)
      signal?.addEventListener('abort', done, { once: true })
    })
    this.#restart()
  }

  stop() {
    clearTimeout(this.#timer)
    this.#timer = undefined
  }

  #restart() {
    clearTimeout(this.#timer)
    this.#steps = 0
    this.#since = performance.now()
    this.#timer = setTimeout(() => (this.#timer = undefined), 0)
  }
}
