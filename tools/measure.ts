/**
 * The run. Five defences, two pool sizes, one trace, and a visitor trying to
 * read the page throughout.
 *
 *   node tools/measure.ts            # writes docs/capture.json and src/generated/runs.json
 *   node tools/measure.ts --window 4000   # shorter, for a smoke test, recorded as such
 *
 * Every number the page shows comes out of this file. Nothing here is a
 * constant somebody liked: the delay is the reel's twelve seconds, the rate is
 * the fastest burst the real log holds, the page cost is measured off the real
 * site, and the pool sizes are the two shapes of shared hosting plan this site
 * has been on.
 *
 * ## What is not measured, and why
 *
 * CPU. The server and both clients share one process, so a CPU figure here
 * measures the instrument as much as the defence. Slots and bytes are the
 * defender's cost in a worker pool and they are counted exactly; a CPU column
 * would be the one number on the page nobody could reproduce.
 */

import { writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFENCES, DEFENCE_TITLES, REEL_DELAY_MS, bomb } from './defences.ts'
import type { Defence } from './defences.ts'
import { VISITOR_WORK_MS, startHarness } from './server.ts'
import { attack, stats, visit } from './load.ts'
import { measureClients } from './clients.ts'
import { compressionRatios } from './ratios.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const trace = JSON.parse(readFileSync(resolve(root, 'data/trace.json'), 'utf8')) as {
  probes: number
  distinctSources: number
  fastestBurstPerSecond: number
  windowDays: number
  probesPerDay: number
  bytes: number
  paths: Array<{ path: string; count: number }>
}

const arg = (name: string, fallback: number): number => {
  const i = process.argv.indexOf(`--${name}`)
  return i === -1 ? fallback : Number(process.argv[i + 1])
}

/** The two plans: a small shared host, and a generous one. */
export const POOL_SIZES = [10, 40]
const WINDOW_MS = arg('window', 15_000)

/*
 * Four holds, including no hold at all. 15 s is longer than the reel's twelve so
 * the first wave of held requests finishes inside the window rather than being
 * abandoned at the end of it, which is what the earlier ten second window did.
 */
const DELAY_SWEEP_MS = [250, 1000, 3000, REEL_DELAY_MS]
const VISITOR_EVERY_MS = 250
const ATTACK_CONCURRENCY = 64

/*
 * The paths the attacker asks for, weighted the way the log weighs them: the
 * first 40 entries of the trace repeated in proportion, so wp-login.php is a
 * third of the load here as it is there. Weights are capped at 50 copies so one
 * path cannot be 90 percent of a short run.
 */
const paths: string[] = []
for (const { path, count } of trace.paths.slice(0, 40)) {
  for (let i = 0; i < Math.min(50, Math.max(1, Math.round(count / 40))); i++) paths.push(path)
}

type Run = {
  defence: Defence | 'control'
  title: string
  poolSize: number
  delayMs: number
  attack: Awaited<ReturnType<typeof attack>> | null
  visitor: ReturnType<typeof stats> & {
    asked: number
    served: number
    refused: number
    failed: number
    gaveUp: number
    firstFailureAtMs: number | null
    gaveUpAfterMs: number
  }
  server: {
    probes: number
    probesFinished: number
    stillHeldAtEnd: number
    bytesToProbes: number
    slotSeconds: number
    peakQueue: number
    queuedWaitSeconds: number
    tokensMinted: number
  }
  derived: {
    slotSecondsPerThousandProbes: number
    bytesPerProbe: number
    probesTheHostCanAnswerPerSecond: number
  }
}

async function run(defence: Defence | 'control', poolSize: number, delayOverrideMs?: number): Promise<Run> {
  const harness = await startHarness({
    defence: defence === 'control' ? 'notfound' : defence,
    poolSize,
    delayMs: delayOverrideMs ?? REEL_DELAY_MS,
  })
  const attacking =
    defence === 'control'
      ? Promise.resolve(null)
      : attack({
          url: harness.url,
          paths,
          perSecond: trace.fastestBurstPerSecond,
          windowMs: WINDOW_MS,
          concurrency: ATTACK_CONCURRENCY,
        })
  const visiting = visit({ url: harness.url, everyMs: VISITOR_EVERY_MS, windowMs: WINDOW_MS })
  const [attackResult, visitorResult] = await Promise.all([attacking, visiting])
  await harness.stop()
  const counts = harness.counts

  const slotSeconds = Math.round(counts.slotMs) / 1000
  const probes = counts.probes
  const perThousand = probes === 0 ? 0 : Math.round(((slotSeconds / probes) * 1000 + Number.EPSILON) * 10) / 10

  /*
   * What the defence lets the host answer: the pool divided by how long one
   * answer holds a slot. For the delay this is the arithmetic that matters,
   * and it is computed from the slot seconds actually spent rather than from
   * the delay setting, so a run that never finished a request says so.
   */
  const heldSecondsEach = probes === 0 ? 0 : slotSeconds / probes
  const canAnswer = heldSecondsEach === 0 ? Infinity : Math.round((poolSize / heldSecondsEach) * 10) / 10

  return {
    defence,
    title: defence === 'control' ? 'nobody attacking' : DEFENCE_TITLES[defence],
    poolSize,
    delayMs: defence === 'delay' ? (delayOverrideMs ?? REEL_DELAY_MS) : 0,
    attack: attackResult,
    visitor: {
      ...stats(visitorResult.ttfbMs),
      asked: visitorResult.asked,
      served: visitorResult.served,
      refused: visitorResult.refused,
      failed: visitorResult.failed,
      gaveUp: visitorResult.gaveUp,
      firstFailureAtMs: visitorResult.firstFailureAtMs,
      gaveUpAfterMs: visitorResult.gaveUpAfterMs,
    },
    server: {
      probes,
      probesFinished: counts.probesFinished,
      stillHeldAtEnd: counts.stillHeldAtEnd,
      bytesToProbes: counts.bytesToProbes,
      slotSeconds,
      peakQueue: counts.peakQueue,
      queuedWaitSeconds: Math.round(counts.queuedWaitMs) / 1000,
      tokensMinted: counts.tokensMinted,
    },
    derived: {
      slotSecondsPerThousandProbes: perThousand,
      bytesPerProbe: probes === 0 ? 0 : Math.round(counts.bytesToProbes / probes),
      probesTheHostCanAnswerPerSecond: canAnswer === Infinity ? -1 : canAnswer,
    },
  }
}

console.log('building the bomb once, so no run pays for it')
const built = await bomb()
console.log(`  ${(built.wire.length / 1024 / 1024).toFixed(2)} MB on the wire, ${(built.unpacked / 1024 / 1024 / 1024).toFixed(2)} GB unpacked`)

const runs: Run[] = []
for (const poolSize of POOL_SIZES) {
  runs.push(await run('control', poolSize))
  console.log(`control, pool ${poolSize}: visitor median ${runs.at(-1)!.visitor.medianMs} ms`)
  for (const defence of DEFENCES) {
    const r = await run(defence, poolSize)
    runs.push(r)
    console.log(
      `${defence.padEnd(9)} pool ${String(poolSize).padStart(2)}: ` +
        `visitor ${r.visitor.served}/${r.visitor.asked} served (${r.visitor.refused} refused, ${r.visitor.gaveUp} gave up), ` +
        `median ${r.visitor.medianMs} ms, probes taken ${r.server.probes}, finished ${r.server.probesFinished}, ` +
        `slot seconds ${r.server.slotSeconds}`,
    )
  }
}

/*
 * How long may a probe be held before the site stops answering?
 *
 * The matrix answers the reel's own setting and nothing else, and "twelve
 * seconds is too long" is not useful to anybody deciding what to do on Monday.
 * This is the same defence at four holds on the small pool, so the page can say
 * where the line is rather than only that the reel is past it.
 */
const sweep: Run[] = []
for (const delayMs of DELAY_SWEEP_MS) {
  const r = await run('delay', POOL_SIZES[0], delayMs)
  sweep.push(r)
  console.log(
    `delay ${String(delayMs).padStart(5)} ms pool ${POOL_SIZES[0]}: ` +
      `visitor ${r.visitor.served}/${r.visitor.asked} served (${r.visitor.refused} refused, ${r.visitor.gaveUp} gave up), ` +
      `median ${r.visitor.medianMs} ms, probes finished ${r.server.probesFinished}`,
  )
}

const clients = await measureClients()
const ratios = await compressionRatios()

const capture = {
  when: new Date().toISOString(),
  windowMs: WINDOW_MS,
  visitorEveryMs: VISITOR_EVERY_MS,
  visitorWorkMs: VISITOR_WORK_MS,
  attackConcurrency: ATTACK_CONCURRENCY,
  attackPerSecond: trace.fastestBurstPerSecond,
  poolSizes: POOL_SIZES,
  reelDelayMs: REEL_DELAY_MS,
  trace: {
    probes: trace.probes,
    distinctSources: trace.distinctSources,
    fastestBurstPerSecond: trace.fastestBurstPerSecond,
    windowDays: trace.windowDays,
    probesPerDay: trace.probesPerDay,
    bytes: trace.bytes,
    distinctPaths: trace.paths.length,
    pathsReplayed: paths.length,
  },
  bomb: { wireBytes: built.wire.length, unpackedBytes: built.unpacked, ratio: Math.round((built.unpacked / built.wire.length) * 10) / 10 },
  ratios,
  clients,
  runs,
  sweep,
  delaySweepMs: DELAY_SWEEP_MS,
}

mkdirSync(resolve(root, 'docs'), { recursive: true })
mkdirSync(resolve(root, 'src/generated'), { recursive: true })
writeFileSync(resolve(root, 'docs/capture.json'), JSON.stringify(capture, null, 2) + '\n')
writeFileSync(resolve(root, 'src/generated/runs.json'), JSON.stringify(capture, null, 2) + '\n')
console.log(`wrote docs/capture.json and src/generated/runs.json, ${runs.length} runs`)
