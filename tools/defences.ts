/**
 * The five answers a server can give a request for a file that never existed,
 * and the worker pool that makes their cost visible.
 *
 * The reel this project started from describes three traps and a baseline: a
 * plain 404, a twelve second delay, an endless directory, and a backup file
 * that is one megabyte on the wire and a gigabyte once it is unpacked. Each is
 * described by what it does to the attacker. None of them is described by what
 * it does to the server, and that is the number this repository exists to
 * produce.
 *
 * ## Why there is a pool in here at all
 *
 * Node answers requests on one event loop, so a thousand idle connections cost
 * it almost nothing, and a delay trap written in Node looks free. Shared
 * hosting does not work that way. Apache with prefork, PHP-FPM with
 * `pm.max_children`, Passenger, uWSGI: all of them answer a request out of a
 * pool of a fixed number of worker processes, and a request that is waiting is
 * a worker that is doing nothing else. broikos.gr is on exactly such a plan.
 *
 * So the server here takes a slot for the whole life of a request and gives it
 * back at the end, and a request that arrives with every slot taken waits in a
 * queue. That is a model of a worker pool, not a measurement of one: it is
 * stated as a model on the page, in the README and in `check-model.ts`, because
 * a modelled number presented as a measured one is the defect this workspace
 * files most often.
 *
 * What the model does carry is the arithmetic, and the arithmetic is the
 * headline: a defence that holds a worker for twelve seconds has turned the
 * attacker's request rate into your own capacity.
 */

import { createHash, randomUUID } from 'node:crypto'
import { createGzip } from 'node:zlib'

/** The five answers, in the order the page shows them. */
export const DEFENCES = ['notfound', 'delay', 'maze', 'bomb', 'token'] as const
export type Defence = (typeof DEFENCES)[number]

export const DEFENCE_TITLES: Record<Defence, string> = {
  notfound: 'a plain 404',
  delay: 'a twelve second delay',
  maze: 'an endless directory',
  bomb: 'a compressed bomb',
  token: 'a file of fake keys',
}

/**
 * The delay the reel names, in milliseconds. It is the number under test, not
 * a setting: every run records the value it used beside its results.
 */
export const REEL_DELAY_MS = 12_000

/**
 * What a missing path actually costs on the site this question is about.
 *
 * The first version answered a probe with nine bytes and no work, on the
 * reasoning that a 404 is free. Nine bytes is what broikos.gr's own remote wipe
 * endpoint answers with, which is a single PHP file and not what the site does
 * with an unknown path. The auditor found the rewrite rule: `.htaccess` sends
 * everything that is not a real file to the same front controller as the page,
 * so a probe runs the framework. TRL-A2.
 *
 * Measured by `tools/measure-site.ts` into `data/site-timings.json`, eleven HEAD
 * requests each, server time taken as time to first byte minus the TLS handshake
 * minus one round trip, so the network is out of it:
 *
 *   the front page                  57.2 ms
 *   a path that has never existed   55.6 ms
 *
 * A missing path costs 97 percent of what the page costs. And the body is not
 * nine bytes either: across the 5,197 probes in the trace the host sent 3,625
 * bytes a probe on average, which is a framework's 404 page.
 *
 * Both are parameters rather than constants, because a trap written into the web
 * server's own configuration never reaches PHP and pays none of it. The matrix
 * runs at both: `baseWorkMs` 50 for a site like this one, and 0 for a static
 * host that answers a missing path itself.
 */
export const NOT_FOUND_BODY = 'Not found'

/**
 * The measured server time of a missing path, in milliseconds, rounded from
 * `data/site-timings.json`, which `tools/measure-site.ts` writes and
 * `check:model` holds this constant to. One measurement, one file, one number:
 * the first version of the page quoted a figure from a shell session nobody
 * could reproduce beside a figure from this tool, which is two claims about one
 * thing.
 */
export const FRONT_CONTROLLER_MS = 56

/**
 * The default size of a framework's 404 body, in bytes.
 *
 * A default only: the runs pass the figure the committed trace itself gives,
 * `bytes / probes`, so the body the harness sends is the size this site really
 * sent rather than a number somebody liked. Nine bytes, which the first version
 * used, is one PHP file answering one endpoint.
 */
export const FRONT_CONTROLLER_BYTES = 3625

/**
 * One megabyte on the wire, a gigabyte once unpacked, which is the ratio the
 * reel claims. Built once per process because gzipping a gigabyte takes about
 * as long as everything else here put together.
 *
 * Zeroes would compress better than any real file and would also be what a
 * careful attacker notices first, so the payload is a repeated line of plausible
 * SQL. The ratio is recorded from the bytes rather than assumed: whatever gzip
 * actually achieves on this input is what the page prints.
 */
let bombCache: { wire: Buffer; unpacked: number } | null = null

/** The size the bomb unpacks to. A gigabyte, which is the ratio the reel claims. */
export const BOMB_UNPACKED_BYTES = 1024 * 1024 * 1024

export async function bomb(): Promise<{ wire: Buffer; unpacked: number }> {
  if (bombCache) return bombCache
  const line = Buffer.from("INSERT INTO orders (id, email, total) VALUES (1, 'a@example.com', 19.90);\n")
  const chunk = Buffer.alloc(line.length * 14_000)
  for (let i = 0; i * line.length < chunk.length; i++) line.copy(chunk, i * line.length)

  /*
   * Streamed, not `gzipSync` over one buffer. The first version allocated the
   * whole gigabyte to compress it, on a machine whose free memory is a gate in
   * this workspace. Streaming the same chunk a thousand times holds about a
   * megabyte at a time and produces the identical output, because the input is
   * identical.
   */
  const zip = createGzip({ level: 9 })
  const parts: Buffer[] = []
  zip.on('data', (part: Buffer) => parts.push(part))
  const done = new Promise<void>((ok, no) => {
    zip.on('end', ok)
    zip.on('error', no)
  })
  let written = 0
  while (written < BOMB_UNPACKED_BYTES) {
    const left = BOMB_UNPACKED_BYTES - written
    const piece = left < chunk.length ? chunk.subarray(0, left) : chunk
    written += piece.length
    if (!zip.write(piece)) await new Promise<void>((ok) => zip.once('drain', () => ok()))
  }
  zip.end()
  zip.resume()
  await done
  bombCache = { wire: Buffer.concat(parts), unpacked: written }
  return bombCache
}

/**
 * The two strings a defence is recognised by, exported because two files need to
 * agree about them.
 *
 * TRL-C3 made `check-paths.ts` refuse a page that is one of these, and its first
 * version carried them as literals while the row in `docs/AUDITS.md` said they
 * came from here. That is a derivation claimed and not made: a maze whose
 * heading changed would leave the gate holding a string nothing produces. Both
 * the defences below and the gate read these now.
 */
export const MAZE_MARKER = 'Index of '
export const TOKEN_MARKER = 'AWS_ACCESS_KEY_ID='

/**
 * A directory that never ends: every path answers with a listing of ten more
 * directories under it, each name derived from the path so a crawler walking
 * them gets a tree that is consistent, infinite and entirely fictional.
 *
 * Deterministic on purpose. A random tree is cheaper to write and impossible to
 * gate: the same request has to produce the same bytes twice or nothing can
 * assert what the defence costs.
 */
export function maze(path: string): string {
  const seed = createHash('sha256').update(path).digest('hex')
  const rows = Array.from({ length: 10 }, (_, i) => {
    const name = seed.slice(i * 6, i * 6 + 6)
    return `<li><a href="${path.replace(/\/$/, '')}/${name}/">${name}/</a></li>`
  })
  return `<!doctype html><title>${MAZE_MARKER}${path}</title><h1>${MAZE_MARKER}${path}</h1><ul>${rows.join('')}</ul>`
}

/**
 * A credentials file whose keys are unique to whoever asked for it, so a later
 * use of one of them names the requester.
 *
 * The honest limit, which the page states: a honeytoken is an alert mechanism
 * and there is no alert here. Nothing in this repository receives a use. What
 * can be measured is the cost of minting one and the bytes it adds, and that is
 * all this defence claims.
 */
export function token(ip: string, path: string): { body: string; id: string } {
  const id = createHash('sha256').update(`${ip} ${path}`).digest('hex').slice(0, 16)
  const body = [
    '# production, do not commit',
    `${TOKEN_MARKER}AKIA${id.toUpperCase()}`,
    `AWS_SECRET_ACCESS_KEY=${createHash('sha256').update(id).digest('base64').slice(0, 40)}`,
    `DB_PASSWORD=${randomUUID()}`,
    'DB_HOST=db.internal',
    '',
  ].join('\n')
  return { body, id }
}

/**
 * A fixed pool of workers, FIFO queue behind it.
 *
 * `take` resolves when a slot is free. `held` is what the page's defender
 * column is computed from: slot seconds, counted as they are spent rather than
 * estimated from the delay setting, because a run that saturates spends less
 * than the arithmetic predicts and the difference is the interesting part.
 */
export type SlotKind = 'probe' | 'visitor'

export class Pool {
  size: number
  free: number
  waiting: Array<() => void> = []
  slotMs = 0
  /**
   * Slot time by who spent it, which is the whole defender column.
   *
   * The first version kept one total, and the auditor read the control run off
   * it: with no attacker at all, ten workers spent 11.247 slot seconds in a
   * fifteen second window, and the plain 404 under 1,680 probes spent 11.36.
   * The difference is 0.113 seconds, so a 404 costs about 0.07 slot seconds per
   * thousand probes and the 6.8 the page printed was the visitor's own page
   * renders counted as the cost of the defence. Every comparison built on it was
   * wrong, including "1,217 times as much" and "the same worker cost as a plain
   * 404". TRL-A1.
   */
  slotMsBy: Record<SlotKind, number> = { probe: 0, visitor: 0 }
  peakQueue = 0
  granted = 0
  queuedWaitMs = 0
  /**
   * Slots taken and not yet given back, by the moment they were taken.
   *
   * This exists because the first version counted a slot only when it was
   * released, and the defence that holds a slot for twelve seconds is never
   * released inside a ten second run. It reported 0.195 slot seconds for the
   * delay against 0.972 for a plain 404, which reads as the delay being four
   * times cheaper than answering: the exact opposite of what was happening, and
   * the only number on the page that could have produced the wrong conclusion.
   * `settle` closes the open ones at the end of a run so a held slot is counted
   * as held.
   */
  open = new Map<number, { since: number; kind: SlotKind }>()
  private ticket = 0

  constructor(size: number) {
    this.size = size
    this.free = size
  }

  async take(kind: SlotKind): Promise<() => void> {
    const asked = performance.now()
    if (this.free === 0) {
      this.peakQueue = Math.max(this.peakQueue, this.waiting.length + 1)
      await new Promise<void>((resolve) => this.waiting.push(resolve))
    }
    this.free--
    this.granted++
    const got = performance.now()
    this.queuedWaitMs += got - asked
    const id = this.ticket++
    this.open.set(id, { since: got, kind })
    let released = false
    return () => {
      if (released) return
      released = true
      const held = this.open.get(id)
      if (held !== undefined) {
        const spent = performance.now() - held.since
        this.slotMs += spent
        this.slotMsBy[held.kind] += spent
        this.open.delete(id)
      }
      this.free++
      const next = this.waiting.shift()
      if (next) next()
    }
  }

  /** Count every slot still held, as held, against whoever is holding it. */
  settle(): { stillHeld: number } {
    const now = performance.now()
    let stillHeld = 0
    for (const [id, held] of this.open) {
      const spent = now - held.since
      this.slotMs += spent
      this.slotMsBy[held.kind] += spent
      this.open.delete(id)
      stillHeld++
    }
    return { stillHeld }
  }
}
