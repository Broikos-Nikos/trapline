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
import { request } from 'node:http'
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
    note: 'sends no Accept-Encoding and decodes nothing, so it sees the wire bytes',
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
    decompressed: true,
    note: 'sends Accept-Encoding: gzip, deflate and unpacks the response before the caller sees it',
  }
}

async function curlClient(url: string, path: string, compressed: boolean): Promise<ClientResult> {
  const args = ['-s', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null', '-w', '%{size_download} %{time_total}']
  if (compressed) args.push('--compressed')
  args.push(`${url}${path}`)
  const started = performance.now()
  const { stdout } = await run('curl', args, { maxBuffer: 1024 * 1024 })
  const [size, time] = stdout.trim().split(/\s+/).map(Number)
  return {
    client: compressed ? 'curl --compressed' : 'curl',
    bytesSeen: size,
    seconds: Math.round(time * 100) / 100 || seconds(started),
    decompressed: compressed,
    note: compressed
      ? 'asks for gzip and decodes it, so the download it reports is the unpacked size'
      : 'the default: no Accept-Encoding, no decoding, and the file it saves is still compressed',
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
      decompressed: false,
      note: 'the standard library default: no Accept-Encoding and no decoding',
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

/** One bomb each, from a server with a pool wide enough that nobody queues. */
export async function measureClients(): Promise<ClientResult[]> {
  const harness = await startHarness({ defence: 'bomb', poolSize: 8 })
  try {
    const path = '/backup.sql.gz'
    return [
      await nodeHttp(harness.url, path),
      await nodeFetch(harness.url, path),
      await curlClient(harness.url, path, false),
      await curlClient(harness.url, path, true),
      await pythonUrllib(harness.url, path),
    ]
  } finally {
    await harness.stop()
  }
}
