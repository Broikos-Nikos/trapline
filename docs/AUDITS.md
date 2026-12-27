# The audits

Commit messages in this repository cite identifiers like `TRL-A1`. This is what they refer to.

The audit was run by a separate agent against this repository with no write access to it, on the day the
repository was built and before anything was published. It produced a findings file with a file and line for
each one; the fixes were separate work afterwards, and two of them changed what the project says rather than
how it says it.

**9 findings, 9 closed, 0 open**, from one pass, as of 2026-12-27.

## `TRL`, the first audit pass

9 findings, 9 closed.

| id | severity | status | finding |
|---|---|---|---|
| `TRL-A1` | high | fixed, tick 276 | The defender column was the visitor, not the defence. Slot time was kept as one total, so the cost of a defence included the page renders happening beside it. The control run with no attacker at all spent 11.247 slot seconds in a fifteen second window and the plain 404 under 1,680 probes spent 11.36: the difference is what answering cost, and the published figure was the sum. Every ratio built on it was wrong by three orders of magnitude, and it hid that the bomb holds a worker 7.8 times as long as answering does. The pool counts probe slots and visitor slots separately now, and the page shows the probe column. |
| `TRL-A2` | high | fixed, tick 276 | A missing path on this host runs the same front controller as the page, so the 404 baseline is not free. The harness answered a probe with nine bytes and no work, which is what one PHP file answers with: the auditor found the rewrite rule that sends everything unknown to the same front controller as the page. The matrix runs at two shapes now, a framework site at 56 ms a probe and a static host at 0, and the 404 body is the 3,639 bytes a probe the trace itself records. It produced the finding the first version could not see: an answered probe costs 63.14 worker seconds per 1,000 probes on a framework and 0.06 on a static host, a factor of 1052.3. |
| `TRL-A3` | medium | fixed, tick 276 | The 185 ms page cost was mostly the Atlantic: time to first byte with only the TCP connect taken off leaves the TLS handshake and a request round trip inside the number. `tools/measure-site.ts` takes it properly into `data/site-timings.json`, eleven HEAD requests each, 57.2 ms for the page and 55.6 ms for a path that has never been served, and `check:model` holds both constants to that file. The "210 ms locally" beside the old figure was a different entry point of the same site and is dropped rather than corrected. |
| `TRL-A4` | medium | fixed, tick 276 | `check:claims` never read the README, so every figure in its table was unheld. The auditor edited five of them, including a whole served count, and the gate exited 0 each time. Any README row whose first cell names a run is now held to that run cell by cell, and a row naming a run the recording does not have fails as well. |
| `TRL-A5` | low | fixed, tick 276 | Prose figures were held by vocabulary rather than by the claim they sit in: the orphan check asks whether a figure is one the recording produces anywhere, so "against 6.8" could be edited to 6.7, which is another run's own figure, and pass. Five phrases are built from named runs now and required in both documents. |
| `TRL-A6` | low | fixed, tick 276 | The megabytes the bomb sent were computed with a stray division, giving 584 for a page that said 5,840.1, so the figure on the page was held only by its own entry in the gate's allow list. The arithmetic is fixed and the entry is gone. |
| `TRL-A7` | low | fixed, tick 276 | The client survey asserted decompression rather than measuring it: `curl --compressed` recorded the compressed size, which curl reports either way, beside a column that read the flag back as the answer. The body is written to a file and the file is weighed now, and every row is compared against the wire size taken by the client that decodes nothing. |
| `TRL-A8` | low | fixed, tick 276 | The headline said neither model nor pool size, and `check:model` was satisfied by the word appearing anywhere in the file, which in practice meant in the limits section at the bottom. A reader who sees two figures and leaves has been told a measurement. Both documents now carry the word and a pool size above their first two figures, and the gate reads that region rather than the whole file. |
| `TRL-A9` | low | fixed, tick 276 | The trace replayed the old site's own upload files as attacks. This site ran WordPress before it was rewritten, so 41 requests under `wp-content/uploads` for media files were requests for things that existed. They are excluded and counted separately, while a settings backup or a PHP file under the same directory is still a probe. It is also the safety argument's own risk arriving in the real log: a trap on anything not on a whitelist fires on a site's own history. |

## One note on the two highs

Both were about the measurement rather than the code around it, and both made the project's own claim look
better than it was: the defence that this repository exists to criticise was being compared against a baseline
that had been credited with the visitor's work and charged nothing for its own. The published version is the
one that survived that, and the page says so where the numbers are.
