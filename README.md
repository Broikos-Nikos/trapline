# trapline

**A plain 404 served 60 of 60 visitors. The twelve second delay served 1 of 60, and 59 of them waited ten
seconds and left.**

Live page: https://broikos-nikos.github.io/trapline/

Five answers a server can give a request for a file that never existed, each one measured on a model of a
worker pool of 10 while somebody tries to read the page. The attacker's side of a bot trap is the part that
gets published. This measures both.

```bash
npm install
npm run build      # typecheck, six gates, then the bundle
npm run verify     # the built page in a browser
npm run measure    # re-record docs/capture.json, about ten minutes on a quiet machine
```

---

## The question

A video doing the rounds says to stop answering scanners with a 404 and start punishing them: make the
request for a password file wait twelve seconds, hand back a file of fake keys, answer a request for a code
folder with a directory that never ends, and answer a request for a backup with one megabyte that unpacks
into a gigabyte. Every technique in it is real and old. Every number in it is about the attacker.

The number nobody in that genre gives is what the defence costs the server. On shared hosting a site is a
pool of a fixed number of worker processes, and a request that is waiting is a worker doing nothing else. So
a defence that holds a connection has converted the attacker's request rate into your own capacity, and
whether that is a good trade is arithmetic rather than an opinion.

## What was measured

The five answers sit behind **a model of a worker pool**: a fixed number of slots with a queue behind them,
the way Apache prefork, PHP-FPM and Passenger behave. A real attack trace is replayed at the pool at
**112 requests in one second**, the fastest burst one site's own access log holds, for fifteen seconds, while
a visitor asks for the page every 250 ms and gives up after ten.

It runs at two shapes of host. On the site this started from, a rewrite rule sends every path that is not a
real file to the same front controller as the page, so a probe runs the framework: 55.6 ms of server time
against the page's 57.2 ms, measured live. A static host, or a trap in the web server's own configuration,
pays none of it. The table below is the framework shape at ten workers, with the forty worker delay beside
it; the page carries all twenty four runs.

| defence and pool | visitors served | gave up | median ms, of those served | probes finished | worker seconds per 1,000 probes | bytes per probe |
|---|---|---|---|---|---|---|
| no attack 10 | 59 of 59 | 0 | 64.5 | 0 | 0 | 0 |
| notfound 10 | 60 of 60 | 0 | 63.7 | 1,680 | 63.27 | 3,625 |
| delay 10 | 1 of 60 | 59 | 61.1 | 20 | 8315.57 | 6 |
| maze 10 | 60 of 60 | 0 | 63.8 | 1,679 | 63.37 | 696 |
| bomb 10 | 58 of 58 | 0 | 84 | 1,675 | 63.95 | 3,634,261 |
| token 10 | 60 of 60 | 0 | 63.5 | 1,680 | 63.15 | 199 |
| delay 40 | 43 of 60 | 17 | 5142.6 | 80 | 9385.68 | 7 |

## What the numbers say

**The delay works, on both of you.** It took the attacker from 111.4 requests a second to **0.7 requests a
second**, which is what it is for. It also cost 8315.57 worker seconds per 1,000 probes against the
63.27 worker seconds per 1,000 probes answering costs, 131.4 times as much, and 59 of 60 visitors gave up
waiting. Widening the pool from ten workers to forty moved the visitor from 1 of 60 to 43 of 60 and the median
wait to 5142.6 ms, which is 80.6 times what the same pool serves with nobody attacking: four times the hosting to be
unusable more slowly.

**There is no free hold.** The same defence swept on the ten worker pool: 250 ms takes the page from 64.5 ms
to 1827.4 ms, 28.3 times as long, one second takes it to 6100.9 ms, and somewhere between one and three
seconds the site stops answering at all, with 57 of 59 visitors gone at three seconds. A quarter of a second is
not a tarpit and it is already past what a visitor waits for.

**Answering is not free either, which is the measurement nobody takes.** On the framework shape an answered
probe costs 63.27 worker seconds per 1,000 probes; on a static host the same answer costs
0.05 worker seconds per 1,000 probes. The framework is about 1,300 times the static host, taken from the counters
rather than the rounded column beside them, and it leaves a pool of ten able to answer 158.1 probes a second
where a static host answers 207,407.4. The advice to stop answering with a 404 is aimed at
a cost the rewrite rule is producing, not the 404.

**The maze and the fake keys are nearly free.** 696 bytes a probe and 199 bytes a probe at the same worker
time as answering, with every visitor served at the usual 63 ms. On the static shape the bomb is the only one
of the three that costs a worker anything, 7.8 times as long as answering does. If anything here is worth
deploying it is the maze and the keys, and the honeytoken only once there is somewhere for an alert to arrive.

**The bomb is paid for by the host.** 3,645,110 bytes a probe against the 3,625 bytes a probe a framework 404
sends, 1005.5 times as much, and 1,675 of them in fifteen seconds is 5822.7 MB out of the host: eight minutes of a 100 Mbit uplink.
The ratio the video claims needs a payload of repeated zero bytes, measured at 1028.5 to 1; a plausible SQL
dump gives 294.3 to 1. And three of the five clients tested sent no Accept-Encoding and decoded nothing, so
for them the trap was 3.48 MB and a hundredth of a second.

**The hostile traffic was never the expensive part.** The trace is 5,197 probes over 20.3 days, 257 a day,
18,836,621 bytes in total, under a megabyte a day. The declared crawlers on the same site over the same window
cost 1.3 GB, seventy times as much.

## What is not modelled

- **The pool is a model**, not a measurement of any real server.
- **CPU contention between workers.** A slot is occupied, not busy. On a real host workers compete for cores,
  which makes this worse rather than better.
- **The network.** Everything runs over loopback, so the attacker pays no latency and the bomb moves at
  memory speed. A real uplink is the first thing the bomb saturates.
- **One attacker, politely.** One client, 64 connections, one machine. A real swarm makes the delay's
  arithmetic worse and nothing else better.
- **The page cost, 57 ms, and the probe cost, 56 ms.** Measured rather than chosen, by `tools/measure-site.ts`
  into `data/site-timings.json`: eleven HEAD requests each, with the server's own time taken as time to first
  byte minus the TLS handshake minus one round trip, giving 57.2 ms for the front page and 55.6 ms for a path
  that has never been served.
- **The clock, which rounds every hold up.** This machine's timer ticks at 15.7 ms, so asking for a 57 ms hold
  gives 64.57 ms, and the control run recorded a median hold of 63.25 ms. Every run records what it really
  held, so a recording from a machine with a different tick says so rather than hiding it, and the ratios this
  page argues from move by a few percent with it.
- **The honeytoken has nowhere to report.** Attribution is the point of one, and it is the half this
  repository does not have.

## Safety

**Nothing here is deployed to a live site.** The rule that separates a page from a trap is a whitelist two
paths wide, `/` and `/robots.txt`: everything else is answered by the defence. That is correct in a harness
and would put every page nobody listed into a tarpit on a real site, which is the first thing to fix before
any of this touches a host. `check:paths` holds both halves, the behaviour and the shape of the rule, and
asks for the real paths with a query string and as Googlebot as well, because a rule that strips neither is a
rule that traps `/?utm_source=x` and the crawler the video promises to leave alone.

The trace carries its own instance of that risk: 54 requests in it were for the shape of files the site served
when it ran WordPress, and they are excluded rather than replayed as attacks. Some of the 54 are certainly
reconnaissance rather than assets, a stylesheet of a theme this site never ran, and they are excluded anyway
because the log cannot tell them apart.

Nothing was sent to the site the video is about. Its claims are cited as claims.

## How it is put together

```
tools/defences.ts    the five answers and the pool
tools/server.ts      one server, the whitelist, the framework cost and the counters
tools/load.ts        the attacker and the visitor, both on node:http
tools/measure.ts     the matrix, the sweep, and docs/capture.json
tools/make-trace.ts  a private access log turned into data/trace.json
tools/measure-site.ts  the live page and a missing path, timed into data/site-timings.json
tools/clients.ts     one bomb, five clients, who unpacks it
tools/ratios.ts      what gzip achieves, by payload
```

No runtime dependencies, and no dependency anywhere does the work: the harness, both clients and all five
defences are `node:http`, `node:zlib` and `node:crypto`. A project about what a defence costs should not
install a cost to measure it. `deps-cap.json` holds the installed tree and may only fall.

The trace is anonymised before it is committed: paths and counts, no address, no user agent, no per request
timestamp. The log itself stays private, which is also why `make-trace.ts` carries its own copy of the probe
patterns and records their hash in the trace.

## What the audit changed

The first version of this measurement was wrong twice, and both are worth knowing before trusting the rest:

- **The defender column was the visitor.** Slot time was counted in one total, so the cost of the defence
  included the page renders happening beside it. The control run with no attacker at all spent 11.247 slot
  seconds and the plain 404 under 1,680 probes spent 11.36: the difference is the defence, and the published
  figure was the sum. Probe slots and visitor slots are counted separately now, and the page carries both.
- **A 404 was assumed free.** The harness answered a probe with nine bytes and no work, which is what one PHP
  file answers with, not what a site does with an unknown path. On this host it runs the framework. Both the
  work and the body come from measurement now: 56 ms from `data/site-timings.json`, and the 3,625 bytes a probe
  the log itself records.

## Licence

MIT. The trace in `data/trace.json` is derived from one site's own access log and carries nothing
identifying.
