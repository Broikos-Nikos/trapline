/**
 * What a page and a missing path cost the server they come from.
 *
 *   node tools/measure-site.ts https://example.com /a-path-that-never-existed
 *
 * The two numbers the whole model scales from, measured rather than chosen, and
 * measured again after the first attempt was mostly the Atlantic. TRL-A2 and
 * TRL-A3.
 *
 * Read only: HEAD requests, eleven of each by default, with a cache busting
 * query so an edge cache cannot answer for the host. It changes nothing and
 * writes nothing except `data/site-timings.json`.
 *
 * ## The arithmetic
 *
 * Node reports the moments rather than the durations, so the server's own time
 * is what is left after the connection and the wire:
 *
 *   connect      socket connected, which is one round trip
 *   secure       TLS handshake finished
 *   firstByte    the first byte of the response arrived
 *
 *   server time = (firstByte - secure) - (connect - start)
 *
 * The subtraction of one round trip is the part the first version missed: the
 * request has to cross the water before the server sees it, and the answer has
 * to come back. Without it a 55 ms page reads as 185 ms, which is what the
 * earlier figure was.
 *
 * It is the median of the samples, not the mean. One scheduling hiccup on a
 * shared host moves a mean and not a median.
 */

import { request } from 'node:https'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SAMPLES = 11

type Sample = { serverMs: number; roundTripMs: number; status: number }

async function one(url: string): Promise<Sample> {
  return new Promise((ok, no) => {
    const start = performance.now()
    let connected = 0
    let secure = 0
    const req = request(url, { method: 'HEAD', timeout: 20_000 }, (res) => {
      const firstByte = performance.now()
      res.resume()
      ok({
        serverMs: Math.round((firstByte - (secure || connected) - (connected - start)) * 10) / 10,
        roundTripMs: Math.round((connected - start) * 10) / 10,
        status: res.statusCode ?? 0,
      })
    })
    req.on('socket', (socket) => {
      socket.on('connect', () => {
        connected = performance.now()
      })
      socket.on('secureConnect', () => {
        secure = performance.now()
      })
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', no)
    req.end()
  })
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

const origin = process.argv[2]
const missingPath = process.argv[3]
if (!origin || !missingPath) {
  console.error('usage: node tools/measure-site.ts <https://origin> </a-path-that-never-existed>')
  process.exit(1)
}

const measure = async (path: string) => {
  const samples: Sample[] = []
  for (let i = 0; i < SAMPLES; i++) samples.push(await one(`${origin}${path}${path.includes('?') ? '&' : '?'}nocache=${i}`))
  return {
    path,
    status: samples[0].status,
    samples: samples.length,
    serverMs: median(samples.map((s) => s.serverMs)),
    roundTripMs: median(samples.map((s) => s.roundTripMs)),
  }
}

const page = await measure('/')
const missing = await measure(missingPath)

const out = {
  when: new Date().toISOString(),
  origin,
  method:
    'HEAD requests, server time taken as (first byte minus TLS complete) minus one round trip, median of the samples. ' +
    'Read only, with a cache busting query so an edge cache cannot answer for the host.',
  samples: SAMPLES,
  page,
  missing,
}

mkdirSync(resolve(root, 'data'), { recursive: true })
writeFileSync(resolve(root, 'data/site-timings.json'), JSON.stringify(out, null, 2) + '\n')
console.log(
  `page ${page.serverMs} ms (status ${page.status}), missing path ${missing.serverMs} ms (status ${missing.status}), ` +
    `round trip ${page.roundTripMs} ms`,
)
