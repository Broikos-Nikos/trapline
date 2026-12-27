/**
 * The built page, in a browser, against the file it is a picture of.
 *
 *   npm run check:page        (after npm run build; npm run verify drives it)
 *
 * What a reader gets is the built page, not the source, and the three defects
 * this workspace keeps finding in its own pages are only visible there:
 *
 *   a headline the script fills in, so a reader without JavaScript gets nothing
 *   a table whose rows are not the rows of the file behind it
 *   a request leaving for somebody else, under a page that promises it does not
 *
 * So this gate reads the DOM with JavaScript on, then loads the same page with
 * JavaScript off and asserts the headline and the two figures are still there,
 * which is the half that caught three empty h1 elements across this workspace.
 */

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { serve, useShared } from './serve.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const capture = JSON.parse(readFileSync(resolve(root, 'docs/capture.json'), 'utf8')) as {
  runs: Array<{ defence: string; poolSize: number; visitor: { served: number; asked: number } }>
  poolSizes: number[]
}

let failed = 0
const fail = (what: string, detail?: string) => {
  failed++
  console.error(`FAIL  ${what}`)
  if (detail) console.error(`      ${detail}`)
}

const server = process.env.TRAPLINE_URL ? await useShared(process.env.TRAPLINE_URL) : await serve()
const browser = await chromium.launch()

try {
  const page = await browser.newPage()
  const offOrigin: string[] = []
  const origin = new URL(server.url).origin
  page.on('request', (request) => {
    if (!request.url().startsWith(origin) && !request.url().startsWith('data:')) offOrigin.push(request.url())
  })
  await page.goto(server.url, { waitUntil: 'networkidle' })

  const h1 = (await page.locator('h1').first().innerText()).trim()
  if (h1.length < 10) fail('the page has no headline', JSON.stringify(h1))

  /*
   * One row per run, and the rows say which run they are. A table with the right
   * number of rows and the wrong rows in them passes a count and fails a reader.
   */
  const rows = await page.locator('#runs table tbody tr').count()
  if (rows !== capture.runs.length) {
    fail(`the table has ${rows} rows and docs/capture.json holds ${capture.runs.length} runs`)
  }

  const firstCells = await page.locator('#runs table tbody tr td:first-child').allInnerTexts()
  for (const run of capture.runs) {
    const wanted = `${run.defence === 'control' ? 'no attack' : run.defence} ${run.poolSize}`
    if (!firstCells.some((cell) => cell.replace(/\s+/g, ' ').includes(wanted))) {
      fail(`no row for ${wanted}`, `rows: ${firstCells.map((c) => c.replace(/\s+/g, ' ')).join(' | ').slice(0, 160)}`)
    }
  }

  /* The repository link, which the workspace gate holds in markup and this one holds as a target. */
  const repo = page.locator('footer a[href*="github.com"]').first()
  if ((await repo.count()) === 0) fail('the footer has no link to the repository')
  else {
    const box = await repo.boundingBox()
    if (!box || box.height < 24) fail(`the repository link is ${box ? Math.round(box.height * 100) / 100 : 0} px tall, under the 24 of WCAG 2.5.8 AA`)
  }

  if (offOrigin.length > 0) {
    fail(`${offOrigin.length} request${offOrigin.length === 1 ? '' : 's'} left for somebody else`, offOrigin.join(', ').slice(0, 200))
  }

  /*
   * And again with JavaScript off. The figures a reader meets first are written
   * into the HTML, not filled in by the script, which is the rule three projects
   * here broke at once.
   */
  const plain = await browser.newContext({ javaScriptEnabled: false })
  const bare = await plain.newPage()
  await bare.goto(server.url, { waitUntil: 'domcontentloaded' })
  const bareH1 = (await bare.locator('h1').first().innerText()).trim()
  if (bareH1 !== h1) fail('the headline is not the same without JavaScript', `${JSON.stringify(bareH1)} against ${JSON.stringify(h1)}`)
  const figures = await bare.locator('.card .figure').allInnerTexts()
  if (figures.length < 2) fail(`only ${figures.length} of the headline figures are in the HTML`)
  for (const figure of figures) {
    if (!/\d/.test(figure)) fail(`a headline figure is empty without JavaScript: ${JSON.stringify(figure)}`)
  }
  await plain.close()
} finally {
  await browser.close()
  server.stop()
}

if (failed > 0) {
  console.error(`\n${failed} thing${failed === 1 ? '' : 's'} on the built page disagree with the recording.`)
  process.exit(1)
}
console.log('check:page ok: headline and figures present without JavaScript, one row per run, repository link over 24 px, nothing leaves the origin')
