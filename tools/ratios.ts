/**
 * What a gzip bomb can actually compress, by what is inside it.
 *
 * The reel's claim is one megabyte on the wire for one gigabyte unpacked, which
 * is 1,024 to 1. That is reachable, but only with a payload that is the same
 * byte over and over, and a file of 1,073,741,824 zero bytes is not a plausible
 * database dump: an attacker who looks at the first line knows. A file of
 * repeated SQL inserts is plausible and compresses an order of magnitude worse.
 *
 * So the ratio is a choice between looking real and being cheap, and this
 * measures the three corners of it on the same 64 MB, at gzip level 9:
 *
 *   zeros       the theoretical corner, and obviously fake
 *   sql         a repeated INSERT, which is what the bomb in this repository is
 *   random      the floor: incompressible, so the wire cost is the whole file
 *
 * 64 MB rather than the full gigabyte because the ratio is what is being
 * measured and it is flat in the size for repetitive input: the bomb itself is
 * built and measured at the full gigabyte in `defences.ts`, and both numbers are
 * on the page.
 */

import { randomFillSync } from 'node:crypto'
import { createGzip } from 'node:zlib'

const SAMPLE_BYTES = 64 * 1024 * 1024

export type Ratio = { payload: string; rawBytes: number; gzipBytes: number; ratio: number; seconds: number }

async function gzipBytes(fill: (buffer: Buffer) => void): Promise<{ bytes: number; seconds: number }> {
  const chunk = Buffer.alloc(1024 * 1024)
  fill(chunk)
  const zip = createGzip({ level: 9 })
  let total = 0
  zip.on('data', (part: Buffer) => {
    total += part.length
  })
  const done = new Promise<void>((ok, no) => {
    zip.on('end', ok)
    zip.on('error', no)
  })
  const started = performance.now()
  for (let written = 0; written < SAMPLE_BYTES; written += chunk.length) {
    /*
     * Random is refilled every chunk. Writing one random megabyte a thousand
     * times is a repetitive file made of random bytes, which compresses like a
     * repetitive file: the first version of this measured 1,000 to 1 for
     * "random" and the number was the repetition, not the randomness.
     */
    fill(chunk)
    if (!zip.write(chunk)) await new Promise<void>((ok) => zip.once('drain', () => ok()))
  }
  zip.end()
  zip.resume()
  await done
  return { bytes: total, seconds: Math.round((performance.now() - started) / 10) / 100 }
}

export async function compressionRatios(): Promise<Ratio[]> {
  const line = Buffer.from("INSERT INTO orders (id, email, total) VALUES (1, 'a@example.com', 19.90);\n")
  const fills: Array<[string, (buffer: Buffer) => void]> = [
    ['zeros', (buffer) => buffer.fill(0)],
    [
      'sql',
      (buffer) => {
        for (let i = 0; i * line.length < buffer.length; i++) line.copy(buffer, i * line.length)
      },
    ],
    ['random', (buffer) => randomFillSync(buffer)],
  ]
  const out: Ratio[] = []
  for (const [payload, fill] of fills) {
    const { bytes, seconds } = await gzipBytes(fill)
    out.push({
      payload,
      rawBytes: SAMPLE_BYTES,
      gzipBytes: bytes,
      ratio: Math.round((SAMPLE_BYTES / bytes) * 10) / 10,
      seconds,
    })
  }
  return out
}
