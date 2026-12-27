/**
 * The two clients: the attacker walking the trace, and the visitor trying to
 * read the page while it happens.
 *
 * Both speak `node:http` directly rather than `fetch`. Two reasons, and the
 * second one is the whole measurement:
 *
 *   1. `fetch` decompresses a gzip response on its own. Against the bomb that
 *      means the measuring instrument unpacks a gigabyte per request, which
 *      measures this script rather than the defence.
 *   2. A real scanner is not a browser. curl with no flags, Go's default client
 *      and Python's urllib all send no `Accept-Encoding` and do not decode one,
 *      and what they do with a bomb is a separate measurement in `clients.ts`.
 *
 * Wire bytes are counted as they arrive, so the bomb's cost to the attacker is
 * what the socket carried, not what it would have become.
 */

import { Agent, request } from 'node:http'

export type AttackResult = {
  sent: number
  completed: number
  failed: number
  wireBytes: number
  statuses: Record<string, number>
  achievedPerSecond: number
  elapsedMs: number
}

export type VisitorResult = {
  asked: number
  served: number
  refused: number
  failed: number
  /** Waited past the limit and left. Not a slow success. */
  gaveUp: number
  /** Milliseconds from the request going out to the first byte coming back, for those served. */
  ttfbMs: number[]
  firstFailureAtMs: number | null
  gaveUpAfterMs: number
}

const percentile = (values: number[], p: number): number => {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return Math.round(sorted[index] * 10) / 10
}

export const stats = (values: number[]) => ({
  n: values.length,
  medianMs: percentile(values, 50),
  p95Ms: percentile(values, 95),
  maxMs: values.length === 0 ? 0 : Math.round(Math.max(...values) * 10) / 10,
})

/**
 * Walk the trace at a target rate for a fixed window.
 *
 * The rate is a target and the achieved rate is recorded beside it, because a
 * defence that holds connections open makes the target unreachable by design:
 * that gap is the attacker's half of the result and pretending the generator hit
 * its number would hide it.
 */
export async function attack(options: {
  url: string
  paths: string[]
  perSecond: number
  windowMs: number
  concurrency: number
  timeoutMs?: number
}): Promise<AttackResult> {
  const { url, paths, perSecond, windowMs, concurrency } = options
  const timeoutMs = options.timeoutMs ?? 20_000
  const agent = new Agent({ keepAlive: true, maxSockets: concurrency })
  const base = new URL(url)
  const result: AttackResult = {
    sent: 0,
    completed: 0,
    failed: 0,
    wireBytes: 0,
    statuses: {},
    achievedPerSecond: 0,
    elapsedMs: 0,
  }

  const started = performance.now()
  const inFlight = new Set<Promise<void>>()
  let index = 0

  const one = (path: string): Promise<void> =>
    new Promise<void>((done) => {
      const req = request(
        { host: base.hostname, port: base.port, path, method: 'GET', agent, timeout: timeoutMs },
        (res) => {
          const code = String(res.statusCode)
          result.statuses[code] = (result.statuses[code] ?? 0) + 1
          res.on('data', (chunk: Buffer) => {
            result.wireBytes += chunk.length
          })
          res.on('end', () => {
            result.completed++
            done()
          })
        },
      )
      req.on('timeout', () => req.destroy(new Error('timeout')))
      req.on('error', () => {
        result.failed++
        done()
      })
      req.end()
    })

  const gapMs = 1000 / perSecond
  let nextAt = started
  while (performance.now() - started < windowMs) {
    const now = performance.now()
    if (now < nextAt) {
      await new Promise((ok) => setTimeout(ok, Math.min(5, nextAt - now)))
      continue
    }
    nextAt += gapMs
    if (inFlight.size >= concurrency) continue
    const path = paths[index++ % paths.length]
    result.sent++
    const promise = one(path).finally(() => inFlight.delete(promise))
    inFlight.add(promise)
  }

  /*
   * The window closes and whatever is still held is abandoned, which is what a
   * scanner does: it has thousands of other hosts. Against the delay defence
   * every request in flight is abandoned, and that is the point of the column.
   */
  for (const promise of inFlight) void promise
  agent.destroy()
  result.elapsedMs = Math.round(performance.now() - started)
  result.achievedPerSecond = Math.round((result.completed / result.elapsedMs) * 1000 * 10) / 10
  return result
}

/**
 * One visitor, asking for the page every `everyMs` while the attack runs.
 *
 * Two decisions here are the difference between a number about the server and a
 * number about this file, and both were wrong in the first version:
 *
 * 1. **A socket per request.** The first version shared an agent with four
 *    sockets, the way a browser limits connections per origin. Against the delay
 *    that makes the client the bottleneck: four sockets each held for twelve
 *    seconds, and the eleventh request waits for a socket rather than for the
 *    server. It reported a median of 73,895 ms, which was mostly its own queue.
 * 2. **A visitor who gives up.** Nobody waits 74 seconds for a page, so a wait
 *    past `timeoutMs` is not a slow success, it is a visitor who left. They are
 *    counted separately and their time is not in the median, because a median
 *    taken over people who stayed is a median over the wrong population.
 */
export async function visit(options: {
  url: string
  everyMs: number
  windowMs: number
  /** How long a visitor waits before giving up. Ten seconds, and the page says so. */
  timeoutMs?: number
}): Promise<VisitorResult> {
  const { url, everyMs, windowMs } = options
  const timeoutMs = options.timeoutMs ?? 10_000
  const base = new URL(url)
  const out: VisitorResult = {
    asked: 0,
    served: 0,
    refused: 0,
    failed: 0,
    gaveUp: 0,
    ttfbMs: [],
    firstFailureAtMs: null,
    gaveUpAfterMs: timeoutMs,
  }
  const started = performance.now()

  const note = () => {
    if (out.firstFailureAtMs === null) out.firstFailureAtMs = Math.round(performance.now() - started)
  }

  const one = (): Promise<void> =>
    new Promise<void>((done) => {
      const sent = performance.now()
      out.asked++
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        done()
      }
      const req = request({ host: base.hostname, port: base.port, path: '/', method: 'GET', agent: false }, (res) => {
        const ttfb = performance.now() - sent
        if (res.statusCode === 200) {
          out.served++
          out.ttfbMs.push(ttfb)
        } else {
          out.refused++
          note()
        }
        res.resume()
        res.on('end', finish)
      })
      req.setTimeout(timeoutMs, () => {
        if (settled) return
        out.gaveUp++
        note()
        req.destroy(new Error('gave up'))
        finish()
      })
      req.on('error', () => {
        if (settled) return
        out.failed++
        note()
        finish()
      })
      req.end()
    })

  const waiting = new Set<Promise<void>>()
  while (performance.now() - started < windowMs) {
    const promise = one().finally(() => waiting.delete(promise))
    waiting.add(promise)
    await new Promise((ok) => setTimeout(ok, everyMs))
  }
  await Promise.all([...waiting])
  return out
}
