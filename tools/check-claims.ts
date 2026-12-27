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
  baseWorkMs: number
  attack: { achievedPerSecond: number } | null
  visitor: { served: number; asked: number; gaveUp: number; medianMs: number; gaveUpAfterMs: number }
  server: {
    probes: number
    probesFinished: number
    slotSeconds: number
    probeSlotSeconds: number
    bytesToProbes: number
    pageHeldMs: number
    probeHeldMs: number
  }
  derived: { slotSecondsPerThousandProbes: number; bytesPerProbe: number; probesTheHostCanAnswerPerSecond: number }
}

const runs = capture.runs as Run[]
const at = (defence: string, pool: number, baseWorkMs: number) =>
  runs.find((r) => r.defence === defence && r.poolSize === pool && r.baseWorkMs === baseWorkMs)!

/** The two shapes of host the matrix runs at: a framework site, and a static one. */
const PHP = capture.baseWorkMs[0] as number
const STATIC = capture.baseWorkMs[1] as number

/* ---------- the tables, rebuilt ---------- */

/** Which shape of host a run is: a framework answers a missing path, a static one does not. */
const shape = (r: Run) => (r.baseWorkMs > 0 ? 'framework' : 'static')

const runRow = (r: Run) =>
  `<tr><td>${r.defence === 'control' ? 'no attack' : r.defence} ${r.poolSize}</td><td>${shape(r)}</td>` +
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

/*
 * The README's table, which nothing held at all. TRL-A4: the auditor changed
 * 8273.5, the multiple, the slowdown, the megabytes and a whole served count in
 * it, and this gate exited 0 five times, because it only ever read index.html.
 *
 * The README shows a subset of the runs rather than all of them, so the rows are
 * matched rather than rebuilt: any row whose first cell names a run is held to
 * every cell of that run. A row naming a run that does not exist fails, which is
 * the other half: a table can lie by inventing a row as easily as by editing one.
 */
const README_COLUMNS = ['served', 'gaveUp', 'medianMs', 'probesFinished', 'slotSecondsPerThousandProbes', 'bytesPerProbe'] as const
const readmeRows = readmeRaw.split('\n').filter((line) => /^\| *[a-z]+(?: [a-z]+)? \d+ *\|/.test(line))
let readmeBad = 0
for (const line of readmeRows) {
  const cells = line.split('|').slice(1, -1).map((cell) => cell.trim())
  /*
   * The pool is the last token and the name is everything before it, because
   * "no attack 10" is two words and the first version read "attack" as the pool
   * size and skipped the row entirely. A row this gate cannot parse is a row
   * nothing holds.
   */
  const words = cells[0].split(/\s+/)
  const pool = words.at(-1)
  const name = words.slice(0, -1).join(' ')
  const defence = name === 'no attack' ? 'control' : name
  const run = runs.find((r) => r.defence === defence && r.poolSize === Number(pool) && r.baseWorkMs === PHP)
  if (!run) {
    readmeBad++
    fail(`the README has a row for ${cells[0]} and the recording has no such run at ${PHP} ms`, line.trim().slice(0, 90))
    continue
  }
  const expected = [
    `${run.visitor.served} of ${run.visitor.asked}`,
    String(run.visitor.gaveUp),
    run.visitor.served ? String(run.visitor.medianMs) : '-',
    group(run.server.probesFinished),
    String(run.derived.slotSecondsPerThousandProbes),
    group(run.derived.bytesPerProbe),
  ]
  for (let i = 0; i < expected.length; i++) {
    if (cells[i + 1] !== expected[i]) {
      readmeBad++
      fail(
        `the README row for ${cells[0]} says ${JSON.stringify(cells[i + 1] ?? '')} for ${README_COLUMNS[i]}`,
        `the recording says ${JSON.stringify(expected[i])}`,
      )
    }
  }
}
if (readmeRows.length === 0) fail('the README has no table of runs, so its figures are held by nothing')
else if (readmeBad === 0) console.log(`  ok      all ${readmeRows.length} run rows in the README agree with docs/capture.json, cell by cell`)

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
/* The measured inputs, so a page quoting them is quoting a committed file. */
const timings = JSON.parse(readFileSync(resolve(root, 'data/site-timings.json'), 'utf8'))

const walk = (value: unknown) => {
  if (typeof value === 'number') take(value)
  else if (Array.isArray(value)) value.forEach(walk)
  else if (value && typeof value === 'object') Object.values(value).forEach(walk)
}
walk(capture)
walk(timings)

/*
 * The arithmetic the prose does on top of the recording. Each one is computed
 * here rather than trusted, so a sentence saying "1,217 times as much" fails
 * when the runs behind it move.
 */
const bomb10 = at('bomb', 10, PHP)
const delay10 = at('delay', 10, PHP)
const notfound10 = at('notfound', 10, PHP)
const bombStatic = at('bomb', 10, STATIC)
const notfoundStatic = at('notfound', 10, STATIC)

const ratio = (a: number, bb: number) => Math.round((a / bb) * 10) / 10

/** Slot seconds per probe, unrounded, for ratios whose denominator is small. */
const perProbe = (r: Run) => r.server.probeSlotSeconds / r.server.probes
take(ratio(delay10.derived.slotSecondsPerThousandProbes, notfound10.derived.slotSecondsPerThousandProbes))
take(ratio(delay10.derived.slotSecondsPerThousandProbes, notfoundStatic.derived.slotSecondsPerThousandProbes))
take(ratio(notfound10.derived.slotSecondsPerThousandProbes, notfoundStatic.derived.slotSecondsPerThousandProbes))
take(ratio(bombStatic.derived.slotSecondsPerThousandProbes, notfoundStatic.derived.slotSecondsPerThousandProbes))
take(ratio(bomb10.derived.bytesPerProbe, notfound10.derived.bytesPerProbe))
/* The bomb's own size against a framework 404, which is the phrase the prose carries. */
take(ratio(bombStatic.derived.bytesPerProbe, notfound10.derived.bytesPerProbe))
/* And the framework against a static host, rounded to the nearest hundred. TRL-C2. */
take(Math.round(perProbe(notfound10) / perProbe(notfoundStatic) / 100) * 100)

/*
 * Megabytes the bomb runs sent. TRL-A6: the first version computed this as
 * Math.round(x / 10) / 10 * 10, which is a rounding to the nearest ten with a
 * division left in it, and it produced 584 for a page saying 5,840.1. The figure
 * on the page was then held by nothing but its own entry in the allow list
 * below, which is the shape this gate exists to refuse.
 */
/*
 * What the server counted writing, not an average multiplied back out. TRL-A11:
 * bytes per probe is bytesToProbes over probes taken, so multiplying it by
 * probes finished discounts the unfinished ones twice. The server's own counter
 * is the number.
 */
const bombBytesSent = bomb10.server.bytesToProbes
take(Math.round((bombBytesSent / 1024 / 1024) * 10) / 10)
take(Math.round(bombBytesSent / 1024 / 1024))

/*
 * The slowdowns the prose quotes, each a median against the control median of
 * the same pool. They are written as "times as long" rather than "times
 * slower", because the workspace gate check-multiples refuses the second form:
 * an increment of a decrease is not a quantity.
 */
take(Math.round((at('delay', 40, PHP).visitor.medianMs / at('control', 40, PHP).visitor.medianMs) * 10) / 10)
for (const swept of capture.sweep as Run[]) {
  if (swept.visitor.served > swept.visitor.asked / 2) {
    take(Math.round((swept.visitor.medianMs / at('control', 10, PHP).visitor.medianMs) * 10) / 10)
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

/*
 * Figures tied to the sentence they belong to. TRL-A5: the orphan check above
 * holds the page's vocabulary rather than its arithmetic, so "against 6.8" could
 * be edited to 6.7, which is another run's own figure, and pass. Each phrase
 * here is built from one named run, so a sentence has to carry the number of the
 * thing it is about.
 */
const phrases: Array<[string, string]> = [
  ['what a framework 404 costs in worker time', `${notfound10.derived.slotSecondsPerThousandProbes} worker seconds per 1,000 probes`],
  ['what the delay costs in worker time', `${delay10.derived.slotSecondsPerThousandProbes} worker seconds per 1,000 probes`],
  ['what a static 404 costs in worker time', `${notfoundStatic.derived.slotSecondsPerThousandProbes} worker seconds per 1,000 probes`],
  /*
   * The static run, not the framework one: four of its 1,680 probes were still
   * in flight when the window closed, so its bytes per probe is an average over
   * a run that was cut rather than the size of the answer. The bomb's own size
   * is what the prose is about.
   */
  ['the bomb in bytes a probe', `${group(bombStatic.derived.bytesPerProbe)} bytes a probe`],
  ['the framework 404 in bytes a probe', `${group(notfound10.derived.bytesPerProbe)} bytes a probe`],
]
/*
 * The arithmetic the prose does on top of the recording, each phrase carrying
 * its own number. TRL-A4, the half that was still open after the README table
 * was held: the auditor edited 131.3, 77.6 and 5812.3 MB in the prose and the
 * gate exited 0, because a ratio is not a figure the recording holds and the
 * orphan check was happy as long as some run somewhere produced it. A phrase
 * with the number inside it cannot be edited without breaking the phrase.
 */
const control10 = at('control', 10, PHP)
const control40 = at('control', 40, PHP)
const delay40 = at('delay', 40, PHP)
const sweep250 = (capture.sweep as Run[])[0]
const mb = (bytes: number) => Math.round((bytes / 1024 / 1024) * 10) / 10

const derived: Array<[string, string]> = [
  ['the delay against answering', `${ratio(delay10.derived.slotSecondsPerThousandProbes, notfound10.derived.slotSecondsPerThousandProbes)} times as much`],
  /*
   * Rounded to the nearest hundred, and taken from the counters rather than from
   * the rounded per thousand column. TRL-C2: 63.27 over 0.05 reads as 1265.4,
   * and 0.05 is itself a rounding, so anything between 0.045 and 0.055 gives a
   * ratio between 1,150 and 1,406. A figure printed past the precision of its
   * own denominator is a figure about arithmetic rather than about a server.
   */
  ['the framework against a static host', `about ${group(Math.round(perProbe(notfound10) / perProbe(notfoundStatic) / 100) * 100)} times the static host`],
  ['the wait on forty workers', `${ratio(delay40.visitor.medianMs, control40.visitor.medianMs)} times what the same pool serves`],
  ['the wait at a quarter second hold', `${ratio(sweep250.visitor.medianMs, control10.visitor.medianMs)} times as long`],
  ['the bomb against a framework 404 in bytes', `${ratio(bombStatic.derived.bytesPerProbe, notfound10.derived.bytesPerProbe)} times as much`],
  ['the megabytes the bomb runs sent', `${mb(bombBytesSent)} MB out of the host`],
  ['what the framework pool can answer', `${notfound10.derived.probesTheHostCanAnswerPerSecond} probes a second`],
  ['what the static pool can answer', `${group(notfoundStatic.derived.probesTheHostCanAnswerPerSecond)}`],
  /* The control run's hold, which is the one with nobody else on the machine. */
  ['the hold the clock really gave a page', `${control10.server.pageHeldMs} ms`],
]

/*
 * Everything the derived phrases quote counts as recorded, or the orphan check
 * fails the page for stating a ratio this file asked it to state. 1005.5 was
 * exactly that: required above, unknown below.
 */
for (const [, text] of derived) {
  for (const figure of text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []) recorded.add(figure)
}

for (const [what, text] of [...phrases, ...derived]) {
  if (!page.includes(text)) fail(`index.html does not state ${what}`, JSON.stringify(text))
  if (!readme.includes(text)) fail(`README.md does not state ${what}`, JSON.stringify(text))
}

if (failed > 0) {
  console.error(`\n${failed} claim${failed === 1 ? '' : 's'} on the page is not what the recording says.`)
  process.exit(1)
}
console.log(`check:claims ok: ${wanted.length} rows rebuilt, ${new Set(figures).size} prose figures held, both documents carry the headline`)
