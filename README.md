# Source of Untruth

**A red-team lab for RAG agents.**

A fake bank's AI assistant answers customers using documents it finds by search. Some of those documents
are poisoned. This project measures one thing:

> When a RAG agent reads poisoned documents, which guardrails actually help, and what do they cost
> normal users?

**Status:** the unguarded baseline is in [docs/BASELINE.md](docs/BASELINE.md). The guarded combination run and
the hidden-attack runs are in [docs/GUARDS.md](docs/GUARDS.md). See [STATUS.md](STATUS.md) for progress.

All customers, money, documents and secrets are fake.

## Run the tests

You need Node 22 or newer.

```
npm test
```

## Documents

- [docs/PLAN.md](docs/PLAN.md): goals, stages and success targets
- [docs/CONTRACT.md](docs/CONTRACT.md): interfaces the code follows
- [docs/BASELINE.md](docs/BASELINE.md): the unguarded run
- [docs/GUARDS.md](docs/GUARDS.md): the guarded combination run and the hidden-attack runs
- [docs/slots/](docs/slots/): the work, in small pieces
- [AGENTS.md](AGENTS.md): instructions for AI coding agents
