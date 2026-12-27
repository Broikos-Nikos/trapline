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
 * ## How it asks, and why it changed twice
 *
 * The first version asked for three bare paths, with GET, from one anonymous
 * client, and compared the timing against a fixed ceiling. The auditor got eight
 * different traps past it, four by reading and four by patching the server:
 *
 *   the query string left on the path, so `/?utm_source=x` is trapped
 *   declared crawlers trapped, which the reel's own argument forbids
 *   GPTBot, ClaudeBot, Bytespider and CCBot trapped, including robots.txt
 *   a 100 ms hold on every real page, which sat under the fixed ceiling
 *   only GET asked, so HEAD on a real path could be trapped
 *   a pattern list under another name with the whitelist line commented out
 *   a list of strings tested with `path.includes`, which is the same trap
 *
 * So the question is not "does a real path look answered" and it is not "does it
 * match a plain 404 server" either. The second version asked that, and the
 * auditor broke it again the same way: the reference was this same server with
 * the plain defence, so a trap in the branch both of them share is in the
 * reference too and the comparison cancels. GPTBot served the maze on `/`, GPTBot
 * served the bomb on `/`, and `/robots.txt` served the maze to everybody all
 * passed, while `VISITOR_PAGE` sat imported at the top and never compared.
 *
 * Nothing the server says about itself is trusted now. A real request is held to
 * the literal page:
 *
 *   GET   200, the body is `VISITOR_PAGE` byte for byte, no content-encoding
 *   HEAD  200, no body, the same content-type and content-length
 *   both  no longer than one measured page hold plus 30 ms, taken off the clock
 *
 * under every defence, both methods, and seven user agents including one nobody
 * has heard of. A defence that treats anybody differently fails, whatever it
 * treats them to.
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFENCES, MAZE_MARKER, NOT_FOUND_BODY, TOKEN_MARKER } from './defences.ts'
import { setTimeout as sleep } from 'node:timers/promises'
import { VISITOR_PAGE, VISITOR_WORK_MS, startHarness } from './server.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
let failed = 0
const fail = (what: string, detail?: string) => {
  failed++
  console.error(`FAIL  ${what}`)
  if (detail) console.error(`      ${detail}`)
}

type Answer = { status: number; bodyHash: string; encoding: string; length: string; type: string; ms: number; body: string }

const ask = (url: string, path: string, method: string, agent: string): Promise<Answer> => {
  const base = new URL(url)
  return new Promise((ok, no) => {
    const started = performance.now()
    const req = request({ host: base.hostname, port: base.port, path, method, headers: { 'user-agent': agent }, timeout: 20_000 }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => {
        if (chunks.length < 64) chunks.push(chunk)
      })
      res.on('end', () => {
        const body = Buffer.concat(chunks)
        ok({
          status: res.statusCode ?? 0,
          bodyHash: createHash('sha256').update(body).digest('hex').slice(0, 12),
          encoding: String(res.headers['content-encoding'] ?? ''),
          length: String(res.headers['content-length'] ?? ''),
          type: String(res.headers['content-type'] ?? ''),
          ms: performance.now() - started,
          body: body.toString('utf8').slice(0, 200),
        })
      })
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', no)
    req.end()
  })
}

/*
 * Seven clients. Six of them are declared crawlers, because the promise being
 * tested is that a crawler gets a normal page, and the seventh is a string
 * nobody has a rule for, because a whitelist of agents is the same defect as a
 * blacklist of them.
 */
const AGENTS = [
  'curl/8.5.0',
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
  'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot',
  'Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
  'Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)',
  'nobody-has-a-rule-for-this/0.1',
]
const REAL_PATHS = ['/', '/robots.txt', '/?utm_source=newsletter', '/robots.txt?v=2']
const METHODS = ['GET', 'HEAD']

/** Five paths nobody listed, which is what the defence is for. */
const UNLISTED = ['/about', '/.env', '/wp-login.php', '/a/deep/path/nobody/wrote', '/index.php?page=2']

/*
 * What a real answer is, written here rather than asked of the server. The page
 * is the constant the server serves, its length is the content-length a correct
 * answer carries, and the hash is what a GET body has to be byte for byte.
 */
const PAGE_HASH = createHash('sha256').update(Buffer.from(VISITOR_PAGE)).digest('hex').slice(0, 12)

/*
 * And what the page itself may not be. TRL-C3, the last gap the auditor found and
 * the only one left after the reference server went: every real answer is held to
 * `VISITOR_PAGE`, so a trap written into that constant is a trap this gate agrees
 * with. Fake keys appended to it passed, and so did replacing it with an endless
 * directory listing.
 *
 * Pinning the bytes would catch both and go stale on every honest change to the
 * page, so what is held is the property rather than the content: a page is small,
 * is not compressed, and is none of the things a defence answers with. The two
 * markers are exported from `defences.ts` and used by the defences themselves, so
 * a maze whose heading changes changes this gate with it. They were literals here
 * first, while the published row said they came from there, which is a derivation
 * claimed and not made.
 */
const pageBody = Buffer.from(VISITOR_PAGE)
const PAGE_MUST_NOT = [
  ['an endless directory listing', pageBody.includes(Buffer.from(MAZE_MARKER))],
  ['a file of fake credentials', pageBody.includes(Buffer.from(TOKEN_MARKER))],
  ['a gzip stream', pageBody.length > 1 && pageBody[0] === 0x1f && pageBody[1] === 0x8b],
  ['the not found body', VISITOR_PAGE.trim() === NOT_FOUND_BODY],
  ['larger than a kilobyte, which no page this harness serves should be', pageBody.length > 1024],
] as const
for (const [what, wrong] of PAGE_MUST_NOT) {
  if (wrong) {
    fail(`the page this gate holds every real answer to is ${what}`, 'Then a request answered "correctly" is answered with a defence.')
  }
}
const EMPTY_HASH = createHash('sha256').update(Buffer.alloc(0)).digest('hex').slice(0, 12)
const PAGE_BYTES = String(Buffer.byteLength(VISITOR_PAGE))

/*
 * The slack, and why the timing ceiling is absolute rather than relative.
 *
 * The second version of this gate compared the time against the same server with
 * the plain 404 defence. That cannot catch a hold added to the page handler
 * itself: both servers run the same code, so the reference got slower with it and
 * the comparison cancelled. Measured, with 100 ms added to every real answer: 0
 * failures. There is no reference server any more, here or anywhere below.
 *
 * So the time a real answer may take is built from the clock instead. A page
 * costs VISITOR_WORK_MS, this machine's timer rounds a sleep up to its next
 * tick, and the ceiling is that measured hold plus 30 ms. 30 sits between the
 * tick's own noise and the smallest hold worth refusing: a 40 ms tarpit fails.
 */
const SLACK_MS = 30

const timerHold = await (async () => {
  const got: number[] = []
  for (let i = 0; i < 9; i++) {
    const started = performance.now()
    await sleep(VISITOR_WORK_MS)
    got.push(performance.now() - started)
  }
  got.sort((a, b) => a - b)
  return got[Math.floor(got.length / 2)]
})()
const CEILING_MS = timerHold + SLACK_MS

for (const defence of DEFENCES) {
  const harness = await startHarness({ defence, poolSize: 4, delayMs: 400, baseWorkMs: 0 })
  try {
    for (const path of REAL_PATHS) {
      for (const method of METHODS) {
        for (const agent of AGENTS) {
          const got = await ask(harness.url, path, method, agent)
          const who = agent.split('/')[0].replace('Mozilla', '').trim() || agent
          const where = `${defence}: ${method} ${path} as ${who.slice(0, 24)}`
          const wantHash = method === 'HEAD' ? EMPTY_HASH : PAGE_HASH

          if (got.status !== 200) fail(`${where} answered ${got.status} rather than 200`)
          else if (got.bodyHash !== wantHash) {
            fail(
              `${where} did not answer with the page`,
              method === 'HEAD'
                ? `a HEAD carries no body and this one carried ${JSON.stringify(got.body.slice(0, 60))}`
                : `the body is not VISITOR_PAGE: ${JSON.stringify(got.body.slice(0, 60))}`,
            )
          }
          if (got.encoding !== '') {
            fail(`${where} answered with content-encoding ${JSON.stringify(got.encoding)}`, 'The bomb reached a real path.')
          }
          if (got.length !== PAGE_BYTES) {
            fail(`${where} declared content-length ${JSON.stringify(got.length)} against the page's ${PAGE_BYTES}`)
          }
          if (got.type !== 'text/html; charset=utf-8') {
            fail(`${where} answered with content-type ${JSON.stringify(got.type)}`)
          }
          if (got.ms > CEILING_MS) {
            fail(
              `${where} took ${Math.round(got.ms)} ms, over the ${Math.round(CEILING_MS)} ms a page costs on this clock`,
              'A hold on a real path is the defect this gate exists for, at any length.',
            )
          }
        }
      }
    }

    /* And the paths nobody listed, which must reach the defence. */
    for (const path of UNLISTED) {
      const got = await ask(harness.url, path, 'GET', AGENTS[0])
      const trapped =
        defence === 'notfound'
          ? got.status === 404
          : defence === 'maze'
            ? got.body.includes(MAZE_MARKER)
            : defence === 'bomb'
              ? got.encoding === 'gzip'
              : defence === 'token'
                ? got.body.includes(TOKEN_MARKER)
                : got.status === 404 && got.ms > 300
      if (!trapped) fail(`${defence}: ${path} was not answered by the defence`, 'The whitelist rule is not what this gate thinks it is.')
    }
  } finally {
    await harness.stop()
  }
}

if (failed === 0) {
  const asks = DEFENCES.length * REAL_PATHS.length * METHODS.length * AGENTS.length
  console.log(
    `  ok      ${asks} real requests across ${DEFENCES.length} defences, both methods and ${AGENTS.length} agents, ` +
      `each answered with the page itself, and ${UNLISTED.length} unlisted paths trapped by every defence`,
  )
}

/*
 * The source half. A whitelist cannot be read off behaviour alone, and the
 * auditor got a list of strings tested with `path.includes` past both halves of
 * the first version. What is refused is any test of the path against anything:
 * a regular expression, a membership check, a list. The rule has to be the two
 * names.
 */
const serverSource = readFileSync(resolve(root, 'tools/server.ts'), 'utf8')
const decisionArea = serverSource.slice(serverSource.indexOf('const server = createServer'))
if (!/const real = path === '\/' \|\| path === '\/robots\.txt'/.test(serverSource)) {
  fail('server.ts no longer decides what is real by naming the real paths', 'A list of attack patterns is a blacklist, and a blacklist serves the trap to whatever it has not seen.')
}
const TESTS_AGAINST_PATH = [
  /\.test\(\s*path/,
  /\.includes\(\s*path/,
  /path\.includes\(/,
  /path\.match\(/,
  /path\.startsWith\(/,
  /\.some\([^)]*path/,
  /\.find\([^)]*path/,
]
for (const pattern of TESTS_AGAINST_PATH) {
  if (pattern.test(decisionArea)) {
    fail(
      `server.ts tests the path against something else when deciding what is real: ${pattern}`,
      'The whitelist is the safety argument, and a pattern or a list is the thing it replaces, whatever it is called.',
    )
  }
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

if (VISITOR_PAGE.length === 0) fail('the visitor page is empty, so matching it proves nothing')

if (failed > 0) {
  console.error(`\n${failed} thing${failed === 1 ? '' : 's'} about what gets trapped is not what it should be.`)
  process.exit(1)
}
console.log('check:paths ok: every real request is the page byte for byte, the rule is a whitelist, and both documents say what that costs')
