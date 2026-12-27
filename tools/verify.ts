/**
 * Every gate that needs a browser, against one server.
 *
 *   npm run verify            (after npm run build)
 *
 * One `vite preview`, proved to serve `dist/index.html`, handed to each gate
 * through `TRAPLINE_URL`. A gate that starts its own server can report green
 * against a page it never started, which is what the sibling repositories here
 * were doing before `serve.ts` existed.
 */
import { spawn } from 'node:child_process'
import { browserReady } from './preflight.ts'
import { serve } from './serve.ts'

const GATES = ['check:page']

await browserReady()
const server = await serve()
let failed = 0
try {
  for (const gate of GATES) {
    const code = await new Promise<number | null>((done) => {
      spawn('npm', ['run', gate], { stdio: 'inherit', shell: true, env: { ...process.env, TRAPLINE_URL: server.url } }).on('exit', done)
    })
    if (code !== 0) failed++
  }
} finally {
  server.stop()
}
if (failed) { console.error(`${failed} of ${GATES.length} browser gates failed.`); process.exit(1) }
console.log(`${GATES.length} browser gate${GATES.length === 1 ? '' : 's'}, one server.`)
