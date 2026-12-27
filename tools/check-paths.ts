/**
 * What is a trap and what is a page, proved by asking the server.
 *
 *   npm run check:paths
 *
 * This is the gate that matters most, because the one thing in this repository
 * that could do harm is a defence firing on a path a real person asked for. The
 * reel's safety argument is that it only fires on files that never existed, and
 * that argument is only as good as the rule behind it.
 *
 * The rule here is a whitelist of two paths rather than a list of patterns that
 * look like attacks, and the difference is the point:
 *
 *   a blacklist is wrong when it is incomplete: a probe it has not seen is
 *   served the page, which costs nothing
 *   a whitelist is wrong when it is incomplete: a page it has not heard of is
 *   served the trap, and on a live site that is a visitor in a tarpit
 *
 * So the gate asserts both halves. The two real paths answer with the page, out
 * of every defence. And an ordinary looking path that is not on the list is
 * answered by the defence, which is a defect on a live site and is exactly why
 * the README says nothing here is deployed to one.
 */

import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFENCES } from './defences.ts'
import { VISITOR_PAGE, startHarness } from './server.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
let failed = 0
const fail = (what: string, detail?: string) => {
  failed++
  console.error(`FAIL  ${what}`)
  if (detail) console.error(`      ${detail}`)
}

type Answer = { status: number; body: string; headers: Record<string, string | string[] | undefined> }

const ask = (url: string, path: string, headers: Record<string, string> = {}): Promise<Answer> => {
  const base = new URL(url)
  return new Promise((ok, no) => {
    const req = request({ host: base.hostname, port: base.port, path, headers, timeout: 20_000 }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => {
        if (chunks.length < 64) chunks.push(chunk)
      })
      res.on('end', () =>
        ok({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8').slice(0, 400), headers: res.headers }),
      )
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', no)
    req.end()
  })
}

/* The two real paths, against every defence, including the one that waits. */
for (const defence of DEFENCES) {
  const harness = await startHarness({ defence, poolSize: 4, delayMs: 400 })
  try {
    for (const path of ['/', '/robots.txt']) {
      const started = performance.now()
      const answer = await ask(harness.url, path)
      const took = performance.now() - started
      if (answer.status !== 200 || !answer.body.includes('<h1>A small site</h1>')) {
        fail(`${defence}: ${path} did not answer with the page`, `status ${answer.status}, body ${JSON.stringify(answer.body.slice(0, 80))}`)
      }
      if (defence === 'delay' && took > 350) {
        fail(`${defence}: ${path} was held for ${Math.round(took)} ms`, 'The delay reached a real path, which is the defect this gate exists for.')
      }
      if (answer.headers['content-encoding'] === 'gzip') {
        fail(`${defence}: ${path} was answered with a compressed body`, 'The bomb reached a real path.')
      }
    }

    /*
     * And a path nobody listed. `/about` is not an attack and is not on the
     * whitelist, so it gets the defence: on this harness that is correct and on
     * a real site it is the whole risk.
     */
    const stranger = await ask(harness.url, '/about')
    const trapped =
      defence === 'notfound'
        ? stranger.status === 404
        : defence === 'maze'
          ? stranger.body.includes('Index of /about')
          : defence === 'bomb'
            ? stranger.headers['content-encoding'] === 'gzip'
            : defence === 'token'
              ? stranger.body.includes('AWS_ACCESS_KEY_ID=')
              : stranger.status === 404
    if (!trapped) {
      fail(`${defence}: /about was not answered by the defence`, 'The whitelist rule is not what this gate thinks it is.')
    }
  } finally {
    await harness.stop()
  }
}

if (failed === 0) {
  console.log(`  ok      / and /robots.txt answer with the page under all ${DEFENCES.length} defences, and an unlisted path gets the defence`)
}

/*
 * The source half. A whitelist cannot be read off behaviour alone: a blacklist
 * that happens to catch `/about` would pass everything above. So the rule in
 * `server.ts` is held to its shape, and a pattern list appearing in there fails
 * even if every request above still answers correctly.
 */
const serverSource = readFileSync(resolve(root, 'tools/server.ts'), 'utf8')
if (!/const real = path === '\/' \|\| path === '\/robots\.txt'/.test(serverSource)) {
  fail('server.ts no longer decides what is real by naming the real paths', 'A list of attack patterns is a blacklist, and a blacklist serves the trap to whatever it has not seen.')
}
if (/PROBE|probePatterns|looksLikeAnAttack/.test(serverSource)) {
  fail('server.ts carries a pattern list', 'The whitelist is the safety argument. A pattern list is the thing it replaces.')
}

/*
 * And the page and README say what that rule costs, because a gate that holds a
 * safe shape in code while the prose promises something else has held the wrong
 * half.
 */
const page = readFileSync(resolve(root, 'index.html'), 'utf8').replace(/\s+/g, ' ')
const readme = readFileSync(resolve(root, 'README.md'), 'utf8').replace(/\s+/g, ' ')
const SENTENCE = 'Nothing here is deployed to a live site'
for (const [name, text] of [['index.html', page], ['README.md', readme]] as const) {
  if (!text.includes(SENTENCE)) {
    fail(`${name} does not say "${SENTENCE}"`, 'The whitelist is two paths wide, so on a real site every page nobody listed is a trap.')
  }
}

if (failed > 0) {
  console.error(`\n${failed} thing${failed === 1 ? '' : 's'} about what gets trapped is not what it should be.`)
  process.exit(1)
}
console.log('check:paths ok: the real paths are named, the rule is a whitelist, and both documents say what that costs')
