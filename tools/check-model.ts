/**
 * A modelled number says it is modelled, in the place a reader meets it.
 *
 *   npm run check:model
 *
 * The defender's cost here comes out of a worker pool that this repository
 * implements rather than one it rents. That is the honest way to get the
 * arithmetic, and it is also one rewrite away from a page that reads as a
 * measurement of a real host: drop the word "model", keep the table, and
 * nothing in the code changes while every number becomes a claim about shared
 * hosting that nobody here has measured.
 *
 * This workspace has shipped that defect more than once under other names: a
 * disk size called "bytes over the wire", a modelled interval printed as a
 * measured one, an adjective standing in for a number. So the model is held in
 * three places at once, because the three drift separately:
 *
 *   tools/defences.ts   where the pool is implemented
 *   index.html          where a reader meets the table
 *   README.md           where a reader meets it first
 *
 * And the two inputs that are not from this machine's imagination carry their
 * provenance with them: the page cost, measured off the real site, and the
 * attack rate, taken from the real log.
 */

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FRONT_CONTROLLER_MS } from './defences.ts'
import { VISITOR_WORK_MS } from './server.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const flat = (name: string) => readFileSync(resolve(root, name), 'utf8').replace(/\s+/g, ' ')

const capture = JSON.parse(readFileSync(resolve(root, 'docs/capture.json'), 'utf8')) as {
  visitorWorkMs: number
  attackPerSecond: number
  poolSizes: number[]
  baseWorkMs: number[]
  runs: unknown[]
  timer: { shortestMs: number; pageRequestMs: number; pageAchievedMs: number }
  notFoundBytes: number
  trace: { fastestBurstPerSecond: number; windowDays: number }
}

let failed = 0
const fail = (what: string, detail?: string) => {
  failed++
  console.error(`FAIL  ${what}`)
  if (detail) console.error(`      ${detail}`)
}

const MODEL_PHRASE = 'a model of a worker pool'
const NOT_MODELLED = 'What is not modelled'

const documents = [
  ['index.html', flat('index.html')],
  ['README.md', flat('README.md')],
  ['tools/defences.ts', flat('tools/defences.ts')],
] as const

for (const [name, text] of documents) {
  if (!text.includes(MODEL_PHRASE)) {
    fail(`${name} does not call the pool ${JSON.stringify(MODEL_PHRASE)}`, 'Every number in the defender column comes out of it.')
  }
}

for (const [name, text] of documents.slice(0, 2)) {
  if (!text.includes(NOT_MODELLED)) {
    fail(`${name} has no "${NOT_MODELLED}" section`, 'A model with no stated edges is read as a measurement.')
  }
  /*
   * Case insensitive on the edges, because they are the first words of bullets
   * and prose capitalises them. The first version was exact and failed on
   * "One attacker, politely", which is the gate arguing with English rather
   * than with the document.
   */
  for (const edge of ['CPU contention', 'loopback', 'one attacker']) {
    if (!text.toLowerCase().includes(edge.toLowerCase())) {
      fail(`${name} does not name ${edge} among what is not modelled`)
    }
  }
}

/*
 * The headline has to carry it too. TRL-A8: the h1, the standfirst and both
 * cards said neither "model" nor a pool size, and this gate was satisfied by the
 * phrase appearing anywhere in the file, which in practice meant in the limits
 * section at the bottom. A reader who sees two figures and leaves has been told
 * a measurement.
 */
const headOfPage = flat('index.html').split('</section>')[0]
const headOfReadme = flat('README.md').slice(0, 1200)
for (const [name, text] of [['index.html', headOfPage], ['README.md', headOfReadme]] as const) {
  if (!/\bmodel\b/.test(text)) {
    fail(`${name} does not use the word model above its first two figures`)
  }
  if (!capture.poolSizes.some((size) => new RegExp(`\\b${size}\\b`).test(text))) {
    fail(`${name} states its headline figures without naming the pool they came from`, `pool sizes: ${capture.poolSizes.join(', ')}`)
  }
}

/*
 * The two constants against the file that measured them. A constant with a
 * comment citing a measurement is a comment, and this workspace has shipped
 * several of those: the page said 55.1 ms from a shell session beside a tool
 * reporting 57.2 for the same thing.
 */
const timings = JSON.parse(readFileSync(resolve(root, 'data/site-timings.json'), 'utf8')) as {
  page: { serverMs: number }
  missing: { serverMs: number }
}
if (Math.round(timings.page.serverMs) !== VISITOR_WORK_MS) {
  fail(`data/site-timings.json measured the page at ${timings.page.serverMs} ms and server.ts uses ${VISITOR_WORK_MS} ms`)
}
if (Math.round(timings.missing.serverMs) !== FRONT_CONTROLLER_MS) {
  fail(
    `data/site-timings.json measured a missing path at ${timings.missing.serverMs} ms and defences.ts uses ${FRONT_CONTROLLER_MS} ms`,
  )
}
for (const [name, text] of documents.slice(0, 2)) {
  for (const figure of [timings.page.serverMs, timings.missing.serverMs]) {
    if (!text.includes(`${figure} ms`)) fail(`${name} does not state the measured ${figure} ms`)
  }
}

/*
 * The clock the recording was taken on, and whether the page admits to it.
 *
 * TRL-A10. Windows ticks its timer every 15.6 ms, so a 56 ms sleep holds a
 * worker for 64: the harness cannot hold anything for the figure it is
 * modelling, and the first version of this page printed the figure it asked for
 * as though it were the one it got. Every run now records what it really held,
 * and this refuses three things:
 *
 *   a recording whose holds are not what the runs asked for, unexplained
 *   a page that does not state the hold the clock actually gave
 *   a control visitor median far above that hold, which would mean the pool was
 *     queueing even with nobody attacking and the comparison is not clean
 */
const control = (capture.runs as Array<{ defence: string; baseWorkMs: number; poolSize: number; visitor: { medianMs: number }; server: { pageHeldMs: number } }>).find(
  (r) => r.defence === 'control' && r.baseWorkMs === capture.baseWorkMs[0] && r.poolSize === capture.poolSizes[0],
)
if (!control) {
  fail('the recording has no control run at the first pool size, so nothing says what the clock did')
} else {
  const held = control.server.pageHeldMs
  if (held < VISITOR_WORK_MS) {
    fail(`the recording holds a page for ${held} ms, under the ${VISITOR_WORK_MS} ms it asks for`, 'A hold shorter than the request is a broken clock, not a fast one.')
  }
  for (const [name, text] of documents.slice(0, 2)) {
    if (!text.includes(`${held} ms`)) {
      fail(`${name} does not state the ${held} ms a page is really held for on this clock`, `It asks for ${VISITOR_WORK_MS} ms and the timer rounds up to its next tick.`)
    }
  }
  if (control.visitor.medianMs > held + 15) {
    fail(
      `the control visitor median is ${control.visitor.medianMs} ms against a ${held} ms hold`,
      'With nobody attacking, a visitor should wait for the hold and nothing else. More than that is queueing, and the comparison is not clean.',
    )
  }
}
if (capture.timer.shortestMs > 5) {
  console.log(`  note    this machine's timer ticks at ${capture.timer.shortestMs} ms, so holds are rounded up to it`)
}

/* The two inputs that are not inventions, and where they came from. */
if (capture.visitorWorkMs !== VISITOR_WORK_MS) {
  fail(`docs/capture.json records a page cost of ${capture.visitorWorkMs} ms and server.ts uses ${VISITOR_WORK_MS} ms`)
}
for (const [name, text] of documents.slice(0, 2)) {
  if (!text.includes(`${VISITOR_WORK_MS} ms`)) {
    fail(`${name} does not state the ${VISITOR_WORK_MS} ms a page costs a worker`, 'It is the input the whole table scales with.')
  }
  if (!/time to first byte|TTFB/i.test(text)) {
    fail(`${name} states the page cost without saying it was measured off the real site`)
  }
  if (!text.includes(`${capture.trace.fastestBurstPerSecond} requests in one second`)) {
    fail(`${name} does not state the attack rate as the ${capture.trace.fastestBurstPerSecond} requests in one second the log holds`)
  }
}

if (capture.attackPerSecond !== capture.trace.fastestBurstPerSecond) {
  fail('the run used a rate that is not the one the trace measured', `${capture.attackPerSecond} against ${capture.trace.fastestBurstPerSecond}`)
}

if (failed > 0) {
  console.error(`\n${failed} place${failed === 1 ? '' : 's'} where a modelled number is not presented as one.`)
  process.exit(1)
}
console.log('check:model ok: the pool is called a model in all three places, the edges are named, and both measured inputs carry their provenance')
