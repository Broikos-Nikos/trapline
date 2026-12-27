/**
 * The card a link to this page unfurls into.
 *
 *   npm run card
 *
 * It draws the two figures the page leads with, read out of the recording, and
 * writes `docs/card.json` saying what it drew. That pairing is a rule in this
 * workspace: a picture of a number and the number are one artefact or they are
 * two claims, and a card made once by hand goes stale silently because nobody
 * opens it again after the first paste into a message.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const capture = JSON.parse(readFileSync(resolve(root, 'src/generated/runs.json'), 'utf8'))
const at = (defence: string, pool: number) =>
  capture.runs.find((r: { defence: string; poolSize: number }) => r.defence === defence && r.poolSize === pool)
const notfound = at('notfound', 10)
const delay = at('delay', 10)

const drew = {
  when: new Date().toISOString(),
  width: 1200,
  height: 630,
  served: `${notfound.visitor.served} of ${notfound.visitor.asked}`,
  trapped: `${delay.visitor.served} of ${delay.visitor.asked}`,
  gaveUp: delay.visitor.gaveUp,
  perSecond: capture.attackPerSecond,
  from: 'src/generated/runs.json',
}

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  body { width: ${drew.width}px; height: ${drew.height}px; background: #080604; color: #fff;
    font-family: ui-sans-serif, system-ui, 'Segoe UI', Roboto, Arial, sans-serif; padding: 64px 72px;
    display: flex; flex-direction: column; justify-content: space-between; }
  .kicker { font-family: ui-monospace, Consolas, monospace; color: #ff6a00; letter-spacing: 0.12em;
    text-transform: uppercase; font-size: 24px; }
  h1 { font-size: 64px; line-height: 1.04; letter-spacing: -0.02em; max-width: 20ch; }
  .pair { display: flex; gap: 32px; }
  .box { flex: 1; border: 1px solid #2a2320; border-radius: 14px; background: #141010; padding: 24px 28px; }
  .label { color: #8a7f76; font-size: 20px; letter-spacing: 0.06em; text-transform: uppercase; }
  .figure { font-family: ui-monospace, Consolas, monospace; font-size: 68px; line-height: 1.1; display: block; margin-top: 8px; }
  .fine .figure { color: #8fd19e; }
  .cost .figure { color: #ff6a00; }
  .note { color: #9a8f88; font-size: 22px; margin-top: 6px; }
</style></head><body>
  <p class="kicker">trapline</p>
  <h1>The trap works. The site is what it breaks.</h1>
  <div class="pair">
    <div class="box fine"><p class="label">404, under ${drew.perSecond} probes a second</p>
      <span class="figure">${drew.served}</span><p class="note">visitors served</p></div>
    <div class="box cost"><p class="label">A twelve second delay</p>
      <span class="figure">${drew.trapped}</span><p class="note">visitors served, ${drew.gaveUp} gave up</p></div>
  </div>
</body></html>`

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: drew.width, height: drew.height }, deviceScaleFactor: 1 })
  await page.setContent(html, { waitUntil: 'load' })
  mkdirSync(resolve(root, 'public'), { recursive: true })
  await page.screenshot({ path: resolve(root, 'public/card.png') })
} finally {
  await browser.close()
}

mkdirSync(resolve(root, 'docs'), { recursive: true })
writeFileSync(resolve(root, 'docs/card.json'), JSON.stringify(drew, null, 2) + '\n')
console.log(`wrote public/card.png and docs/card.json: ${drew.served} against ${drew.trapped}`)
