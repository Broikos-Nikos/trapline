/**
 * Turn a real access log into the anonymised trace this repository replays.
 *
 *   node tools/make-trace.ts <log.gz|log> [more...] --mine=<ip>,<ip> > data/trace.json
 *
 * The log itself is private and is not in this repository. What is in here is
 * its shape: which paths were asked for and how often, how many distinct sources
 * asked, the fastest burst one source managed, and the window the whole thing
 * covers. No address, no user agent and no timestamp of an individual request
 * survives the step, because none of those is needed to replay the load and all
 * of them identify somebody.
 *
 * The list of probe patterns is a copy of the one in the workspace tool that
 * produced the phase A table. Two copies of one list is normally a defect in
 * this workspace, and the reason it stands here is that the other copy reads a
 * log nobody outside this machine can open: a repository that has to be
 * buildable by a stranger cannot import it. The trace records the sha256 of the
 * list that produced it, so a trace made by a different list is visible rather
 * than silent.
 *
 * Read only. It opens the files named on the command line and nothing else.
 */

import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { createGunzip } from 'node:zlib'

const PROBE_SOURCE = [
  String.raw`\.env(\.|$|\/)`,
  String.raw`\.git(\/|$)`,
  String.raw`\/wp-(login|admin|content|includes|json)`,
  String.raw`\/(admin|administrator|phpmyadmin|pma|myadmin|adminer)(\/|$)`,
  String.raw`\/(backup|dump|db|database|sql)[^/]*\.(sql|zip|gz|tar|bak|7z|rar)$`,
  String.raw`\.(sql|bak|old|swp|save)$`,
  String.raw`\/(config|configuration|settings|appsettings|credentials|secrets?)[^/]*\.(json|ya?ml|php|ini|xml|txt)$`,
  String.raw`\/\.(aws|ssh|htpasswd|npmrc|dockercfg|vscode|idea)`,
  String.raw`\/(phpinfo|info|test|shell|cmd|eval|upload|xmlrpc)\.php$`,
  String.raw`\/(server-status|server-info|actuator|telescope|debug|_profiler)`,
  String.raw`\/(cgi-bin|boaform|hnap1|goform|dvr|webui|stalker_portal)`,
  String.raw`\/vendor\/(phpunit|composer)`,
  String.raw`\/(owa|autodiscover|ecp|exchange)\/`,
  String.raw`\/(remote|rmt|vpn|fortigate|citrix)\/`,
  String.raw`\/\.well-known\/(?:env|\.env|git|aws|credentials|secrets?|backup|admin|pki-validation\/[a-z]*\.php)`,
  String.raw`%2e%2e|\.\.\/`,
]
const PROBE = PROBE_SOURCE.map((p) => new RegExp(p, 'i'))

/*
 * What the wp- pattern catches and should not. TRL-A9.
 *
 * This site ran WordPress before it was rewritten, so a request for a stylesheet,
 * a script or an image under `wp-content` is a request for the shape of a file
 * this site really served. The auditor found them in the trace being replayed as
 * attacks, twice: first 41 under `uploads`, then 13 more under `plugins` and
 * `themes`. A settings backup, a readme or a PHP file under the same
 * directories is still a probe, because those were never served to anybody.
 *
 * Some of the 13 are certainly not asset requests: nothing here ever ran a
 * theme called `zella`, so a request for its stylesheet is somebody asking which
 * theme is installed. They are excluded anyway and counted in the open, because
 * the log cannot tell the two apart and a trace that quietly keeps the
 * ambiguous ones is a trace that flatters the thing being measured.
 *
 * It is also the safety argument's own risk, arriving in the real log rather than
 * in a thought experiment: a trap that fires on anything not on a whitelist fires
 * on a site's own history.
 */
const WAS_SERVED = /\/wp-content\/(?:uploads|plugins|themes)\/.+\.(?:jpe?g|png|gif|webp|svg|avif|mp4|webm|mov|pdf|woff2?|ttf|css|js|ico|docx?|xlsx?)$/i
const LIST_HASH = createHash('sha256').update(PROBE_SOURCE.join('\n')).digest('hex').slice(0, 16)

const LINE = /^(\S+) \S+ \S+ \[([^\]]+)\] "(\S+) ([^"]*?) \S*" (\d{3}) (\S+) "([^"]*)" "([^"]*)"/

const MONTHS: Record<string, number> = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
}

function parseWhen(s: string): number | null {
  const m = /^(\d{2})\/(\w{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})/.exec(s)
  if (!m) return null
  return Date.UTC(+m[3], MONTHS[m[2]], +m[1], +m[4], +m[5], +m[6])
}

const files = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const mine = new Set(
  (process.argv.find((a) => a.startsWith('--mine=')) ?? '').replace('--mine=', '').split(',').filter(Boolean),
)
if (files.length === 0) {
  console.error('usage: node tools/make-trace.ts <log.gz|log> [more...] [--mine=<ip>,<ip>]')
  process.exit(1)
}

const counts = new Map<string, number>()
const matchedBy = new Map<string, string>()
const sources = new Set<string>()
const perSecond = new Map<string, number>()
let first = Infinity
let last = -Infinity
let lines = 0
let probes = 0
let bytes = 0
let servedByTheOldSite = 0

for (const file of files) {
  if (!existsSync(file)) {
    console.error(`no such file: ${file}`)
    process.exit(1)
  }
  const stream = file.endsWith('.gz') ? createReadStream(file).pipe(createGunzip()) : createReadStream(file)
  for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
    lines++
    const m = LINE.exec(line)
    if (!m) continue
    const [, ip, when, , path, , size] = m
    if (mine.has(ip)) continue
    if (WAS_SERVED.test(path)) {
      servedByTheOldSite++
      continue
    }
    if (!PROBE.some((p) => p.test(path))) continue
    const at = parseWhen(when)
    if (at === null) continue
    probes++
    bytes += Number.isNaN(Number(size)) ? 0 : Number(size)
    first = Math.min(first, at)
    last = Math.max(last, at)
    sources.add(ip)
    /*
     * The path is truncated and its query dropped. A query string on a probe is
     * the attacker's payload, and this file is published.
     */
    const clean = path.split('?')[0].slice(0, 80)
    counts.set(clean, (counts.get(clean) ?? 0) + 1)
    /*
     * Which pattern caught it, and what the pattern actually matched inside the
     * path. A truncated path can no longer be read to see why it is here, and a
     * trace nobody can audit is a trace that gets believed: the first run put
     * 318 requests at the top of this file under a path reading `/(X(A))/:...`,
     * and the reason was 300 characters further along it.
     */
    const which = PROBE.findIndex((pattern) => pattern.test(path))
    const hit = PROBE[which].exec(path)
    matchedBy.set(clean, `${which}: ${(hit ? hit[0] : '').slice(0, 40)}`)
    const key = `${ip} ${at}`
    perSecond.set(key, (perSecond.get(key) ?? 0) + 1)
  }
}

const paths = [...counts.entries()]
  .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  .map(([path, count]) => ({ path, count, matched: matchedBy.get(path) ?? '' }))

const burst = [...perSecond.values()].reduce((a, b) => Math.max(a, b), 0)
const days = (last - first) / 86_400_000

console.log(
  JSON.stringify(
    {
      note:
        'Anonymised from one site\'s access log. Paths and counts only: no address, no agent, no per request timestamp. ' +
        'Requests under wp-content/uploads for a media file are excluded: this site ran WordPress and those files existed.',
      listHash: LIST_HASH,
      linesRead: lines,
      probes,
      servedByTheOldSite,
      bytes,
      distinctSources: sources.size,
      fastestBurstPerSecond: burst,
      windowDays: Math.round(days * 10) / 10,
      probesPerDay: Math.round(probes / days),
      paths,
    },
    null,
    2,
  ),
)
