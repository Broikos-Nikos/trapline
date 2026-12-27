# trapline

**A plain 404 served 59 of 59 visitors. The twelve second delay served 1 of 59, and 58 of them waited ten
seconds and left.**

Live page: https://broikos-nikos.github.io/trapline/

Five answers a server can give a request for a file that never existed, each one measured against a real
attack trace while somebody tries to read the page. The attacker's side of a bot trap is the part that gets
published. This measures the other side.

```bash
npm install
npm run build      # typecheck, six gates, then the bundle
npm run verify     # the built page in a browser
npm run measure    # re-record docs/capture.json, about six minutes on a quiet machine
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

| defence and pool | visitors served | gave up | median ms, of those served | probes finished | worker seconds per 1,000 probes | bytes per probe |
|---|---|---|---|---|---|---|
| notfound 10 | 59 of 59 | 0 | 190.4 | 1,680 | 6.8 | 9 |
| delay 10 | 1 of 59 | 58 | 198.3 | 20 | 8273.5 | 6 |
| maze 10 | 59 of 59 | 0 | 187.9 | 1,679 | 6.7 | 700 |
| bomb 10 | 60 of 60 | 0 | 193.4 | 1,680 | 7.2 | 3,645,110 |
| token 10 | 59 of 59 | 0 | 189.5 | 1,680 | 6.8 | 199 |
| delay 40 | 41 of 60 | 19 | 5122.8 | 79 | 9519.4 | 7 |

The full twelve runs, the delay sweep, the client table and the compression table are on the page and in
`docs/capture.json`.

## What the numbers say

**The delay works, on both of you.** It took the attacker from 111.9 requests a second to **0.7 requests a
second**, which is what it is for. It also cost 8,273.5 worker seconds per thousand probes against 6.8 for a
404, 1,217 times as much, and 58 of 59 visitors gave up waiting. Widening the pool from ten workers to forty
moved the visitor from 1 of 59 to 41 of 60 and the median wait to 5,122.8 ms: four times the hosting buys a
page that takes 27.1 times as long as the same page with nobody attacking it.

**There is no free hold.** The same defence swept on the ten worker pool: 250 ms takes the page from 190.4 ms
to 1,545 ms, one second takes it to 6,134.6 ms, and somewhere between one and three seconds the site stops
answering at all, with 58 of 60 visitors gone at three seconds. A quarter of a second is not a tarpit and it
already costs 8.1 times the wait, and a one second hold 32.2 times.

**The maze and the fake keys are nearly free.** 700 bytes a probe and 199 bytes a probe, at the same worker
cost as a plain 404, with every visitor served at the usual 190 ms. If anything here is worth deploying it is
these two, and the honeytoken only once there is somewhere for an alert to arrive.

**The bomb is paid for by the host.** 3,645,110 bytes a probe, 405,012 times a 404, and 1,680 of them in
fifteen seconds is 5,840.1 MB out of the host: eight minutes of a 100 Mbit uplink. The ratio the video claims
needs a payload of repeated zero bytes, measured at 1028.5 to 1; a plausible SQL dump gives 294.3 to 1. And
three of the five clients tested sent no Accept-Encoding and decoded nothing, so for them the trap was 3.48 MB
and a fraction of a second.

**The hostile traffic was never the expensive part.** The trace is 5,251 probes over 20.3 days, 259 a day,
19,429,941 bytes in total, under a megabyte a day. The declared crawlers on the same site over the same window
cost 1.3 GB, seventy times as much.

## What is not modelled

- **The pool is a model**, not a measurement of any real server.
- **CPU contention between workers.** A slot is occupied, not busy. On a real host workers compete for cores,
  which makes this worse rather than better.
- **The network.** Everything runs over loopback, so the attacker pays no latency and the bomb moves at
  memory speed. A real uplink is the first thing the bomb saturates.
- **One attacker, politely.** One client, 64 connections, one machine. A real swarm makes the delay's
  arithmetic worse and nothing else better.
- **The page cost, 185 ms.** Measured rather than chosen: five requests to the real site gave a median time to
  first byte of 250 ms with 65 ms of it in the TCP connect, and eleven requests to the same site served
  locally gave a median of 210 ms.
- **The honeytoken has nowhere to report.** Attribution is the point of one, and it is the half this
  repository does not have.

## Safety

**Nothing here is deployed to a live site.** The rule that separates a page from a trap is a whitelist two
paths wide, `/` and `/robots.txt`: everything else is answered by the defence. That is correct in a harness
and would put every page nobody listed into a tarpit on a real site, which is the first thing to fix before
any of this touches a host. `check:paths` holds both halves, the behaviour and the shape of the rule.

Nothing was sent to the site the video is about. Its claims are cited as claims.

## How it is put together

```
tools/defences.ts    the five answers and the pool
tools/server.ts      one server, the whitelist, and the counters
tools/load.ts        the attacker and the visitor, both on node:http
tools/measure.ts     the matrix, the sweep, and docs/capture.json
tools/make-trace.ts  a private access log turned into data/trace.json
tools/clients.ts     one bomb, five clients, who unpacks it
tools/ratios.ts      what gzip achieves, by payload
```

No runtime dependencies, and no dependency anywhere does the work: the harness, both clients and all five
defences are `node:http`, `node:zlib` and `node:crypto`. A project about what a defence costs should not
install a cost to measure it. `deps-cap.json` holds the installed tree and may only fall.

The trace is anonymised before it is committed: paths and counts, no address, no user agent, no per request
timestamp. The log itself stays private, which is also why `make-trace.ts` carries its own copy of the probe
patterns and records their hash in the trace.

## Licence

MIT. The trace in `data/trace.json` is derived from one site's own access log and carries nothing
identifying.
