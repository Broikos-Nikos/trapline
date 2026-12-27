/**
 * One server, five defences, one worker pool, and a count of everything it
 * spent answering.
 *
 * The visitor and the attacker arrive at the same server and compete for the
 * same slots, because that is the whole question. A defence that is measured
 * with nobody else on the machine measures the attacker's inconvenience and
 * calls it a result.
 *
 * Two paths are not probes and never reach a defence:
 *
 *   /            the page a visitor came for
 *   /robots.txt  what a crawler asks for first
 *
 * Everything else is treated as a request for a file that never existed, which
 * is what the defence answers. On a real site that decision is the dangerous
 * one: a trap that fires on a path a visitor can reach is a trap for visitors.
 * Here the rule is a whitelist of two rather than a blacklist of guesses, and
 * `check-paths.ts` holds it.
 */

import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { DEFENCES, NOT_FOUND_BODY, Pool, REEL_DELAY_MS, bomb, maze, token } from './defences.ts'
import type { Defence } from './defences.ts'

/** The page a visitor is here for: small, static, and the thing being protected. */
export const VISITOR_PAGE =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>A small site</title></head>' +
  '<body><h1>A small site</h1><p>Open for business.</p></body></html>'

export type Counts = {
  defence: Defence
  delayMs: number
  poolSize: number
  probes: number
  probesFinished: number
  stillHeldAtEnd: number
  visitors: number
  visitorsRefused: number
  bytesToProbes: number
  bytesToVisitors: number
  slotMs: number
  queuedWaitMs: number
  peakQueue: number
  tokensMinted: number
}

export type Harness = {
  url: string
  counts: Counts
  pool: Pool
  stop: () => Promise<void>
}

/**
 * The work answering a real request costs, in milliseconds of a worker's time.
 *
 * Measured rather than chosen, and measured on the site this question is about.
 * At tick 276, five requests to https://broikos.gr/ from this machine gave a
 * median time to first byte of 250 ms with 65 ms of it in the TCP connect, and
 * eleven requests to the same site served by this machine's own PHP gave a
 * median of 210 ms. Both put the page at roughly 185 ms of a worker's time, so
 * that is the number, and the page and the README both say where it came from.
 *
 * It is a sleep rather than a spin. A worker holding a slot is a process that is
 * occupied, and the other workers keep running: a spin loop here would block the
 * whole event loop and model one core shared by everybody, which is a different
 * machine. CPU contention between workers is named in the limits as not
 * modelled.
 */
export const VISITOR_WORK_MS = 185

export async function startHarness(options: {
  defence: Defence
  poolSize: number
  delayMs?: number
  /** A queue this deep is the listen backlog: past it the server refuses rather than waits. */
  backlog?: number
}): Promise<Harness> {
  const { defence, poolSize } = options
  const delayMs = options.delayMs ?? REEL_DELAY_MS
  const backlog = options.backlog ?? 128
  if (!DEFENCES.includes(defence)) throw new Error(`unknown defence ${defence}`)

  const pool = new Pool(poolSize)
  const counts: Counts = {
    defence,
    delayMs,
    poolSize,
    probes: 0,
    probesFinished: 0,
    stillHeldAtEnd: 0,
    visitors: 0,
    visitorsRefused: 0,
    bytesToProbes: 0,
    bytesToVisitors: 0,
    slotMs: 0,
    queuedWaitMs: 0,
    peakQueue: 0,
    tokensMinted: 0,
  }

  const answerVisitor = async (res: ServerResponse) => {
    await sleep(VISITOR_WORK_MS)
    const body = Buffer.from(VISITOR_PAGE)
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': body.length })
    res.end(body)
    counts.visitors++
    counts.bytesToVisitors += body.length
  }

  const answerProbe = async (req: IncomingMessage, res: ServerResponse) => {
    const path = req.url ?? '/'
    const ip = req.socket.remoteAddress ?? 'unknown'
    counts.probes++

    if (defence === 'notfound') {
      const body = Buffer.from(NOT_FOUND_BODY)
      res.writeHead(404, { 'content-type': 'text/plain', 'content-length': body.length })
      res.end(body)
      counts.bytesToProbes += body.length
      return
    }

    if (defence === 'delay') {
      await sleep(delayMs)
      const body = Buffer.from(NOT_FOUND_BODY)
      res.writeHead(404, { 'content-type': 'text/plain', 'content-length': body.length })
      res.end(body)
      counts.bytesToProbes += body.length
      return
    }

    if (defence === 'maze') {
      const body = Buffer.from(maze(path))
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': body.length })
      res.end(body)
      counts.bytesToProbes += body.length
      return
    }

    if (defence === 'bomb') {
      const { wire, unpacked } = await bomb()
      res.writeHead(200, {
        'content-type': 'application/sql',
        'content-encoding': 'gzip',
        'content-length': wire.length,
        'x-unpacked-bytes': String(unpacked),
      })
      res.end(wire)
      counts.bytesToProbes += wire.length
      return
    }

    const minted = token(ip, path)
    const body = Buffer.from(minted.body)
    res.writeHead(200, { 'content-type': 'text/plain', 'content-length': body.length })
    res.end(body)
    counts.bytesToProbes += body.length
    counts.tokensMinted++
  }

  const server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]
    const real = path === '/' || path === '/robots.txt'

    if (pool.free === 0 && pool.waiting.length >= backlog) {
      /*
       * The listen backlog is full. A real server answers this with a refused
       * connection or a 503 from the front end; either way the visitor sees an
       * error, and counting it is the point of the column.
       */
      if (real) counts.visitorsRefused++
      res.writeHead(503, { 'content-type': 'text/plain', connection: 'close' })
      res.end('Service unavailable')
      return
    }

    void pool.take().then(async (release) => {
      try {
        if (real) await answerVisitor(res)
        else {
          await answerProbe(req, res)
          counts.probesFinished++
        }
      } finally {
        release()
      }
    })
  })

  /*
   * A port the operating system hands out, for the reason tokenlab's serve.mjs
   * gives: a hardcoded port measures whatever is already listening on it.
   */
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  const url = `http://127.0.0.1:${address.port}`

  return {
    url,
    counts,
    pool,
    stop: async () => {
      /*
       * Settle before reading. A slot held by a request that has not finished is
       * a slot the host does not have, and counting it only on release reported
       * the delay as the cheapest defence here.
       */
      counts.stillHeldAtEnd = pool.settle().stillHeld
      counts.slotMs = pool.slotMs
      counts.queuedWaitMs = pool.queuedWaitMs
      counts.peakQueue = pool.peakQueue
      await new Promise<void>((ok) => {
        server.closeAllConnections()
        server.close(() => ok())
      })
    },
  }
}
