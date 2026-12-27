/**
 * Who actually unpacks a bomb.
 *
 * The trap only works on a client that decompresses what it was sent, and the
 * clients that scan the internet mostly do not. This asks five of them for the
 * same bomb, once each, and records what arrived and how long it took:
 *
 *   node http       no Accept-Encoding, no decoding: the wire bytes
 *   node fetch      sends Accept-Encoding and decodes: the full gigabyte
 *   curl            no flags, which is what a shell scanner is
 *   curl --compressed   asks for gzip and decodes it
 *   python urllib   no decoding, which is what most one-file scanners are
 *
 * The defence here answers with `content-encoding: gzip` whether or not the
 * client asked, which is what a bomb does and is also, strictly, a protocol
 * violation. That is the whole mechanism: a client that did not ask for gzip
 * gets bytes it will not decode, and the trap costs it nothing.
 */

import { execFile } from 'node:child_process'
import { rmSync, statSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { startHarness } from './server.ts'

const run = promisify(execFile)

export type ClientResult = {
  client: string
  bytesSeen: number
  seconds: number
  decompressed: boolean
  note: string
}

const seconds = (from: number) => Math.round((performance.now() - from) / 10) / 100

/** What the socket carried, measured by the client that decodes nothing. */
let wireBytes = 0

async function nodeHttp(url: string, path: string): Promise<ClientResult> {
  const base = new URL(url)
  const started = performance.now()
  const bytes = await new Promise<number>((ok, no) => {
    const req = request({ host: base.hostname, port: base.port, path, method: 'GET' }, (res) => {
      let n = 0
      res.on('data', (chunk: Buffer) => {
        n += chunk.length
      })
      res.on('end', () => ok(n))
    })
    req.on('error', no)
    req.end()
  })
  return {
    client: 'node http',
    bytesSeen: bytes,
    seconds: seconds(started),
    decompressed: false,
    note: 'sends no Accept-Encoding and decodes nothing, so what it counted is the wire itself',
  }
}

async function nodeFetch(url: string, path: string): Promise<ClientResult> {
  const started = performance.now()
  const res = await fetch(`${url}${path}`)
  let n = 0
  const reader = res.body?.getReader()
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      n += value.byteLength
    }
  }
  return {
    client: 'node fetch',
    bytesSeen: n,
    seconds: seconds(started),
    decompressed: n > wireBytes,
    note: 'sends Accept-Encoding: gzip, deflate and unpacks the response before the caller sees it',
  }
}

/**
 * curl, measured by what lands on disk rather than by what it reports.
 *
 * TRL-A7. The first version passed `--compressed` and then recorded
 * `decompressed: compressed`, which is the flag being asserted back, and beside
 * it printed curl's own `size_download`, which is the compressed size either
 * way. So the row said "unpacked it: yes" next to a number proving nothing. The
 * body is written to a file now and the file is measured: a client that
 * unpacked a gigabyte has a gigabyte on disk.
 */
async function curlClient(url: string, path: string, compressed: boolean): Promise<ClientResult> {
  const out = resolve(tmpdir(), `trapline-curl-${compressed ? 'z' : 'raw'}-${process.pid}.bin`)
  const args = ['-s', '-o', out, '-w', '%{size_download} %{time_total}']
  if (compressed) args.push('--compressed')
  args.push(`${url}${path}`)
  const started = performance.now()
  try {
    const { stdout } = await run('curl', args, { maxBuffer: 1024 * 1024 })
    const [reported, time] = stdout.trim().split(/\s+/).map(Number)
    const onDisk = statSync(out).size
    return {
      client: compressed ? 'curl --compressed' : 'curl',
      bytesSeen: onDisk,
      seconds: Math.round(time * 100) / 100 || seconds(started),
      decompressed: onDisk > reported,
      note: compressed
        ? `asks for gzip and unpacks it: it reported ${reported.toLocaleString('en-US')} bytes downloaded and wrote ${onDisk.toLocaleString('en-US')} to disk`
        : `the default: no Accept-Encoding and no decoding, so the ${onDisk.toLocaleString('en-US')} bytes it saved are still compressed`,
    }
  } finally {
    rmSync(out, { force: true })
  }
}

async function pythonUrllib(url: string, path: string): Promise<ClientResult> {
  const code = [
    'import sys, time, urllib.request',
    'start = time.time()',
    'n = 0',
    'with urllib.request.urlopen(sys.argv[1]) as r:',
    '    while True:',
    '        chunk = r.read(1 << 20)',
    '        if not chunk:',
    '            break',
    '        n += len(chunk)',
    'print(n, round(time.time() - start, 2))',
  ].join('\n')
  const started = performance.now()
  try {
    const { stdout } = await run('python', ['-I', '-c', code, `${url}${path}`], { maxBuffer: 1024 * 1024 })
    const [size, time] = stdout.trim().split(/\s+/).map(Number)
    return {
      client: 'python urllib',
      bytesSeen: size,
      seconds: time || seconds(started),
      /* Measured, not assumed: what it counted against what the wire carried. */
      decompressed: size > wireBytes,
      note: `the standard library default: no Accept-Encoding and no decoding, so it counted the ${size.toLocaleString('en-US')} bytes on the wire`,
    }
  } catch (error) {
    return {
      client: 'python urllib',
      bytesSeen: -1,
      seconds: seconds(started),
      decompressed: false,
      note: `not measured on this machine: ${(error as Error).message.split('\n')[0]}`,
    }
  }
}

/**
 * One bomb each, from a server with a pool wide enough that nobody queues.
 *
 * The wire size is taken first, by the client that decodes nothing, and every
 * other row is compared against it. "Unpacked it" is then a measurement: it
 * means this client counted more bytes than the socket carried.
 */
export async function measureClients(): Promise<ClientResult[]> {
  const harness = await startHarness({ defence: 'bomb', poolSize: 8, baseWorkMs: 0 })
  try {
    const path = '/backup.sql.gz'
    const raw = await nodeHttp(harness.url, path)
    wireBytes = raw.bytesSeen
    return [
      raw,
      await nodeFetch(harness.url, path),
      await curlClient(harness.url, path, false),
      await curlClient(harness.url, path, true),
      await pythonUrllib(harness.url, path),
    ]
  } finally {
    await harness.stop()
  }
}
