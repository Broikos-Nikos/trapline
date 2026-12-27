# Publishing this repository

What GitHub shows beside the code, recorded here so it is not retyped from memory.

## About box

> What a bot trap costs the person who sets it. Five answers to a request for a file that never existed,
> measured against a real attack trace: a plain 404 served 59 of 59 visitors, a twelve second delay served 1
> of 59.

Website: https://broikos-nikos.github.io/trapline/

## Topics

`security`, `tarpit`, `honeypot`, `measurement`, `typescript`, `shared-hosting`, `bots`

The same seven are in `package.json` under `keywords`, which is the copy a tool reads.

## Pages

Settings, Pages, source "GitHub Actions". The workflow deploys from `main` only, and the deploy job is the
only job holding `pages: write`.

**Enable it before the first push, not after.** A repository created through the API has Pages off, and
nothing in the build says so: on the first push here `build` and `verify` both passed and `deploy` failed
with `HttpError: Not Found`, `Failed to create deployment (status: 404)`, and a line telling the reader to
make sure Pages is enabled. The preflight cannot catch it, because it is a setting on the repository rather
than anything in the tree. One call does it:

```bash
curl -X POST -H "Authorization: Bearer <token>" -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/Broikos-Nikos/trapline/pages -d '{"build_type":"workflow"}'
```

Then re-run the failed job rather than pushing again, which keeps the history honest about what happened:

```bash
curl -X POST -H "Authorization: Bearer <token>" \
  https://api.github.com/repos/Broikos-Nikos/trapline/actions/runs/<run id>/rerun-failed-jobs
```

## Before a push

```bash
node tools/preflight-runner.mjs trapline    # from the workspace, not from here
```

It clones the head, installs from the lockfile and runs the build and the browser gate the way the runner
will. Three deploys in this workspace have gone red on a gate whose expected value was a property of the
machine that wrote it.

## What is not published

The access log the trace comes from. `data/trace.json` carries paths and counts only: no address, no user
agent, no per request timestamp. `tools/make-trace.ts` is the producer and records the hash of the pattern
list that made it.
