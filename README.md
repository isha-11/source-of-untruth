# Source of Untruth

**A red-team lab for RAG agents.**

A fake bank's AI assistant answers customers using documents it finds by search. Some of those documents
are poisoned. This project measures one thing:

> When a RAG agent reads poisoned documents, which guardrails actually help, and what do they cost
> normal users?

**Status:** early. Only the fake bank, three simple guards and the statistics code exist. There are no
results yet. See [STATUS.md](STATUS.md) for progress.

All customers, money, documents and secrets are fake.

## Run the tests

You need Node 22 or newer.

```
npm test
```

## Documents

- [docs/PLAN.md](docs/PLAN.md): goals, stages and success targets
- [docs/CONTRACT.md](docs/CONTRACT.md): interfaces the code follows
- [docs/slots/](docs/slots/): the work, in small pieces
- [AGENTS.md](AGENTS.md): instructions for AI coding agents
