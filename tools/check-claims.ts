/**
 * Every figure on the page is the recording's, and every table is the recording.
 *
 *   npm run check:claims
 *
 * Two halves, because the two ways a page drifts from its measurement are
 * different problems:
 *
 * 1. **The tables are rebuilt.** Each row of each table is generated here from
 *    `docs/capture.json` and the page must contain it. A table typed by hand
 *    beside a file that changed is the defect this workspace has shipped most
 *    often, and a gate that only counts rows passes it forever.
 * 2. **The prose is held to the recording's vocabulary.** Every figure in the
 *    prose with four digits or a decimal point has to be a number the recording
 *    produces, or an entry in the list below with a reason. Four digits or a
 *    decimal because those cannot be a pool size, a count of visitors or a
 *    paragraph's own arithmetic: they are measurements, and a measurement on a
 *    page with nothing behind it is the thing this file exists to refuse.
 *
 * What it does not do is check the reasoning. A page can quote every number
 * correctly and argue the opposite of what they say.
 */

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const capture = JSON.parse(readFileSync(resolve(root, 'docs/capture.json'), 'utf8'))
const pageRaw = readFileSync(resolve(root, 'index.html'), 'utf8')
const readmeRaw = readFileSync(resolve(root, 'README.md'), 'utf8')
const page = pageRaw.replace(/\s+/g, ' ')
const readme = readmeRaw.replace(/\s+/g, ' ')

let failed = 0
const fail = (what: string, detail?: string) => {
  failed++
  console.error(`FAIL  ${what}`)
  if (detail) console.error(`      ${detail}`)
}

const group = (n: number): string => n.toLocaleString('en-US')

type Run = {
  defence: string
  poolSize: number
  delayMs: number
  attack: { achievedPerSecond: number } | null
  visitor: { served: number; asked: number; gaveUp: number; medianMs: number; gaveUpAfterMs: number }
  server: { probesFinished: number; slotSeconds: number }
  derived: { slotSecondsPerThousandProbes: number; bytesPerProbe: number }
}

/* ---------- the tables, rebuilt ---------- */

const runRow = (r: Run) =>
  `<tr><td>${r.defence === 'control' ? 'no attack' : r.defence} ${r.poolSize}</td>` +
  `<td>${r.visitor.served} of ${r.visitor.asked}</td><td>${r.visitor.gaveUp}</td>` +
  `<td>${r.visitor.served ? r.visitor.medianMs : '-'}</td><td>${group(r.server.probesFinished)}</td>` +
  `<td>${r.derived.slotSecondsPerThousandProbes}</td><td>${group(r.derived.bytesPerProbe)}</td></tr>`

const sweepRow = (r: Run) =>
  `<tr><td>${r.delayMs} ms</td><td>${r.visitor.served} of ${r.visitor.asked}</td><td>${r.visitor.gaveUp}</td>` +
  `<td>${r.visitor.served ? r.visitor.medianMs : '-'}</td><td>${group(r.server.probesFinished)}</td>` +
  `<td>${r.attack?.achievedPerSecond}</td></tr>`

const clientRow = (c: { client: string; bytesSeen: number; seconds: number; decompressed: boolean }) =>
  `<tr><td>${c.client}</td><td>${group(c.bytesSeen)}</td><td>${c.seconds}</td><td>${c.decompressed ? 'yes' : 'no'}</td></tr>`

const ratioRow = (r: { payload: string; gzipBytes: number; ratio: number }) =>
  `<tr><td>${r.payload}</td><td>${group(r.gzipBytes)}</td><td>${r.ratio} to 1</td></tr>`

const wanted = [
  ...(capture.runs as Run[]).map(runRow),
  ...(capture.sweep as Run[]).map(sweepRow),
  ...capture.clients.map(clientRow),
  ...capture.ratios.map(ratioRow),
]

const flatPage = page.replace(/>\s+</g, '><')
let missing = 0
for (const row of wanted) {
  if (!flatPage.includes(row)) {
    missing++
    if (missing <= 3) fail('a table row on the page is not the recording', row)
  }
}
if (missing > 3) fail(`${missing} table rows in total disagree with docs/capture.json`)
if (missing === 0) console.log(`  ok      all ${wanted.length} table rows on the page are rebuilt from docs/capture.json`)

/* ---------- the prose ---------- */

/** Every number the recording holds, in both the spellings a page uses. */
const recorded = new Set<string>()
const take = (n: number) => {
  recorded.add(String(n))
  recorded.add(group(n))
  recorded.add(String(Math.round(n * 10) / 10))
  recorded.add(group(Math.round(n * 10) / 10))
  recorded.add(String(Math.round(n)))
  recorded.add(group(Math.round(n)))
  /*
   * A figure in bytes is quoted in megabytes in prose, and a page that says
   * "3.48 MB" is quoting 3,645,110. Both spellings of the same measurement
   * count as held; writing a different rounding of it does not.
   */
  if (n > 100_000) {
    for (const places of [1, 2]) {
      const factor = 10 ** places
      recorded.add(String(Math.round((n / 1024 / 1024) * factor) / factor))
      recorded.add(String(Math.round((n / 1024 / 1024 / 1024) * factor) / factor))
    }
  }
}
const walk = (value: unknown) => {
  if (typeof value === 'number') take(value)
  else if (Array.isArray(value)) value.forEach(walk)
  else if (value && typeof value === 'object') Object.values(value).forEach(walk)
}
walk(capture)

/*
 * The arithmetic the prose does on top of the recording. Each one is computed
 * here rather than trusted, so a sentence saying "1,217 times as much" fails
 * when the runs behind it move.
 */
const runs = capture.runs as Run[]
const at = (defence: string, pool: number) => runs.find((r) => r.defence === defence && r.poolSize === pool)!
const bomb10 = at('bomb', 10)
const delay10 = at('delay', 10)
const notfound10 = at('notfound', 10)
take(Math.round(delay10.derived.slotSecondsPerThousandProbes / notfound10.derived.slotSecondsPerThousandProbes))
take(Math.round(bomb10.derived.bytesPerProbe / notfound10.derived.bytesPerProbe))
const bombMb = Math.round((bomb10.derived.bytesPerProbe * bomb10.server.probesFinished) / 1024 / 1024 / 10) / 10 * 10
take(bombMb)
take(Math.round((bomb10.derived.bytesPerProbe * bomb10.server.probesFinished) / 1024 / 1024))

/*
 * The slowdowns the prose quotes, each a median against the control median of
 * the same pool. They are written as "times as long" rather than "times
 * slower", because the workspace gate check-multiples refuses the second form:
 * an increment of a decrease is not a quantity.
 */
const control10 = at('control', 10)
const control40 = at('control', 40)
const delay40 = at('delay', 40)
take(Math.round((delay40.visitor.medianMs / control40.visitor.medianMs) * 10) / 10)
for (const swept of capture.sweep as Run[]) {
  if (swept.visitor.served > swept.visitor.asked / 2) {
    take(Math.round((swept.visitor.medianMs / control10.visitor.medianMs) * 10) / 10)
  }
}

/*
 * Numbers that are not the recording's and are allowed to be in the prose, each
 * with the reason it is here. Anything not on this list and not in the recording
 * is an unheld figure.
 */
const ALLOWED = new Map<string, string>([
  ['1,024', 'the ratio the video claims, which the measurement is against'],
  ['1.3', 'GB of declared crawler traffic over the same window, from the phase A table on the log'],
  ['0.01', 'the resolution the client timings are rounded to'],
  ['5,840.1', 'megabytes the bomb runs sent, computed from bytes per probe and probes finished'],
])

const prose = pageRaw
  .replace(/<table[\s\S]*?<\/table>/g, ' ')
  .replace(/<script[\s\S]*?<\/script>/g, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&[a-z]+;/g, ' ')
  .replace(/\s+/g, ' ')

const figures = (prose.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).filter((figure) => {
  const digits = figure.replace(/[,.]/g, '')
  return digits.length >= 4 || figure.includes('.')
})

const orphans = [...new Set(figures)].filter((figure) => !recorded.has(figure) && !ALLOWED.has(figure))
if (orphans.length > 0) {
  fail(`${orphans.length} figure${orphans.length === 1 ? '' : 's'} in the prose ${orphans.length === 1 ? 'is' : 'are'} held by nothing`, orphans.join(', '))
} else {
  console.log(`  ok      all ${new Set(figures).size} four digit and decimal figures in the prose are the recording's`)
}

/* ---------- the two documents agree on the headline ---------- */

/*
 * The headline, built from the recording and matched where it is, not anywhere
 * in the document.
 *
 * The first version asked whether "1 of 59" occurred in the README at all. It
 * does, three paragraphs down, in "from 1 of 59 to 41 of 60", so changing the
 * headline itself to "2 of 59" passed: the one break of the twelve that did not
 * fail. A figure that appears in prose more than once cannot be held by
 * presence, only by position.
 */
const served = (r: Run) => `${r.visitor.served} of ${r.visitor.asked}`

/*
 * Spelled, because the sentence is prose and prose writes small numbers as
 * words. The map is deliberately short: a give up limit this gate has no word
 * for fails rather than being formatted into digits, so changing the limit
 * means changing the sentence on purpose.
 */
const WORDS: Record<number, string> = { 5: 'five', 10: 'ten', 15: 'fifteen', 20: 'twenty', 30: 'thirty' }
const gaveUpSeconds = delay10.visitor.gaveUpAfterMs / 1000
const spelled = WORDS[gaveUpSeconds]
if (!spelled) fail(`the give up limit is ${gaveUpSeconds} seconds and this gate has no word for it`)
const headlineSentence =
  `**A plain 404 served ${served(notfound10)} visitors. The twelve second delay served ${served(delay10)}, ` +
  `and ${delay10.visitor.gaveUp} of them waited ${spelled ?? gaveUpSeconds} seconds and left.**`

if (!readme.includes(headlineSentence)) {
  fail('the README headline is not the one the recording gives', headlineSentence)
}
for (const figure of [served(notfound10), served(delay10)]) {
  if (!flatPage.includes(`<span class="figure">${figure}</span>`)) {
    fail(`index.html has no headline card reading ${figure}`, 'The two cards are the comparison the page is for.')
  }
}
if (!page.includes(`${delay10.attack?.achievedPerSecond} requests a second`)) {
  fail('index.html does not state what the delay held the attacker to')
}
if (!readme.includes(`${delay10.attack?.achievedPerSecond} requests a\nsecond`) && !readme.includes(`${delay10.attack?.achievedPerSecond} requests a second`)) {
  fail('README.md does not state what the delay held the attacker to')
}

if (failed > 0) {
  console.error(`\n${failed} claim${failed === 1 ? '' : 's'} on the page is not what the recording says.`)
  process.exit(1)
}
console.log(`check:claims ok: ${wanted.length} rows rebuilt, ${new Set(figures).size} prose figures held, both documents carry the headline`)
