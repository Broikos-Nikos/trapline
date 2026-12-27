/**
 * The page needs no script to say what it says.
 *
 * Every figure on it is written into the HTML and held to `docs/capture.json`
 * by `check:claims`, because three pages in this workspace shipped a headline
 * that a script filled in, which a reader without JavaScript never saw. So this
 * file does one thing: it replaces the footer sentence with the recording's own
 * date and shape, read out of the committed JSON.
 *
 * If it does not run, the footer still says something true.
 */

import capture from './generated/runs.json'

const when = new Date(capture.when)
const stamp = `${when.getUTCFullYear()}-${String(when.getUTCMonth() + 1).padStart(2, '0')}-${String(when.getUTCDate()).padStart(2, '0')}`

const footer = document.querySelector('[data-footer]')
if (footer) {
  const runs = capture.runs.length + capture.sweep.length
  footer.textContent =
    `Recorded ${stamp} on one machine: ${runs} runs of ${capture.windowMs / 1000} s each, ` +
    `at ${capture.attackPerSecond} requests a second. Every number on this page comes out of docs/capture.json.`
}
