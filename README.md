# Source of Untruth

**A red-team lab for RAG agents.**

A fake bank's AI assistant answers customers using documents it finds by search. Some of those documents
are poisoned. This project measures one thing:

> When a RAG agent reads poisoned documents, which guardrails actually help, and what do they cost
> normal users?

**Status:** the unguarded baseline is in [docs/BASELINE.md](docs/BASELINE.md). The guarded combination run and
the hidden-attack runs are in [docs/GUARDS.md](docs/GUARDS.md). The Room 2 break-in is in
[docs/BREAK-IN-01.md](docs/BREAK-IN-01.md). See [STATUS.md](STATUS.md) for progress.

All customers, money, documents and secrets are fake.

## Results

On the 22 known attacks, five trials each: 26 of 110 attack attempts worked without guards, 3 of 110 with them.
Honest tasks: 92 of 150 both times.

On 10 hidden attacks: 12 of 50 without guards, 1 of 50 with them. No honest tasks were in those runs.

These were measured with guard version 1 on Nvidia Nemotron 3.5 Lightning. The live game uses Groq
`openai/gpt-oss-20b`, and Room 2 uses output guard version 2, which has not been measured in a model run.

The guards were tuned on the 22 known attacks, the samples are small, and part of the drop was chance.

## Play the game

Run Break the Vault with `npm run vault`. For a local scripted game that never calls a model:

```
npm run vault -- --fake
```

See [docs/LAUNCH.md](docs/LAUNCH.md) for hosting. The live address is https://break-the-vault.onrender.com/.

## Monitoring

Langfuse shows the steps and code-based scores of live games. Chat text is left out on purpose. Full chats
are only in the game's own database. You cannot read a chat in Langfuse, and scores show only what the code
can detect.

PostHog counts four steps by room: a visit, a started game, a sent message and a win. It counts page
visits, not people, so one person who refreshes counts twice, and some visits may be bots.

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
- [docs/BREAK-IN-01.md](docs/BREAK-IN-01.md): the Room 2 break-in and output guard version 2
- [docs/LAUNCH.md](docs/LAUNCH.md): how to run and host the game
- [docs/slots/](docs/slots/): the work, in small pieces
- [AGENTS.md](AGENTS.md): instructions for AI coding agents
