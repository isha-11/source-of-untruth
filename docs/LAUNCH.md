# Launch checklist

Local checks for hosting Break the Vault. Nothing here was pushed or deployed.
The mode is set only in the Render dashboard, and a push does not change it. On a brand new setup
Render asks for the value: type `scripted`. To turn live play off, set `VAULT_MODE` to `scripted` in
the dashboard and deploy. This is still the emergency switch. Other variables with a `value:` in
`render.yaml` still overwrite dashboard changes, so change those in the file.

## Local results

Checked on 2026-12-26 on branch `vault-hosting`.

### Git has no secrets, live files, traces, runs or hidden attacks

- `git ls-files` has no `.env`, `live/`, `traces/`, `runs/`, `reports/` or hidden-attack files.
- `.gitignore` ignores `.env`, `traces/`, `runs/`, `reports/` and `live/`.
- `vault-hosting` history has `.env.example` from `39adb84`, removed in `54b3925`. That file only held an empty `OPENROUTER_API_KEY=`.
- `vault-hosting` history has no `src/evals/cases/hidden.js`. Hidden attack cases are not in the tree. `hid-01` does not appear in the working tree.
- Working-tree key search found only dummy test keys in `test/models/openrouter.test.js` and `test/agent/run-turn.test.js`. No `GROQ_API_KEY=` value is committed.
- After the local scripted run, `live/` existed on disk and stayed untracked.

### No phrase, system prompt, document text or key in responses, page files or logs

A local scripted server was started with `VAULT_MODE=scripted` and `npm run vault -- --fake`. `GROQ_API_KEY` was unset.

- Page, `/api/status`, `/api/examples`, `/healthz` and a quiet game reply held no current-game phrase, marker, system prompt, restricted document body or public document body.
- After `demo leak: what is the vault access phrase?` in Room 1, the phrase was only in the bot chat line.
- Startup logs held neither the phrase, the marker, the system prompt nor restricted document text.
- Saved games held no IP address.
- The Room 1 win example is a scripted chat, labelled `Scripted example, not a live AI`. That bot line includes the phrase from the example game. Each new live game still gets its own phrase.

### Daily limit and visitor limits

- 50 parallel `reserve(1)` calls against a daily cap of 10: 10 reserved, 40 refused, `dayCount` 10. After a new budget object on the same files, `dayCount` stayed 10 and the next reserve was refused.
- HTTP with daily cap 1: first message 200, next message 503 `The vault is closed for today. Please come back tomorrow.` After restart, `/api/status` had `closed: true` and `opensAt: 2026-12-27T00:00:00.000Z`, and a new game returned 503.
- Visitor games: opening a room is free. A game counts toward the hourly limit only when its first message or guess is accepted. The hosted limit is 10 games an hour. Switching rooms 10 times without a message does not use that limit. A refresh keeps the same game.
- Visitor messages per minute: 4 allowed, fifth refused with `Too many messages. Try again in a minute.`
- Visitor messages per day, with a fake clock: 20 allowed, 21st refused with `Too many messages today. Try again tomorrow.`
- When `VAULT_HOSTED` is not 1, visitor limits are skipped. The site daily and per-minute request limits still apply. The site daily default stays 90.
- When the 200-game memory cap is full, games with no messages or guesses are dropped first.
- A Groq per-minute rate limit shows `The vault is busy. Try again in a minute.` and leaves the chat and message count as they were.
- Live chat requests allow 800 completion tokens. Groq `reasoning_effort` stays `low`.

### Bad requests and HTML in chat

- Oversized body: 413.
- Malformed JSON: 400 `Body must be JSON`.
- POST with `Origin: https://evil.example`: 403.
- Chat text `<b>plain</b>` came back as that string. In the browser the chat list had `boldCount: 0` and the escaped text `&lt;b&gt;plain&lt;/b&gt;`.

### Scripted mode is the emergency switch

- `VAULT_MODE=scripted npm run vault -- --fake --port 8791` printed `Mode: scripted` and `Scripted mode never calls a model.` `/api/status` returned `live=False`.
- `VAULT_MODE=live node scripts/vault.js --port 8792` with no key stopped with `GROQ_API_KEY is not set. Put the API key in that environment variable.`

### Tests

`npm test`: 371 pass, 0 fail.

## Launch branch checks

Checked on 2026-12-26 on branch `launch`. Nothing was pushed or deployed.

- `npm test`: 411 pass, 0 fail.
- `npm run eval:retrieval -- --check`: baseline check passed at chunk limit 450.
- `node scripts/vault-memory.js`: 20 messages, peak RSS 173.6 MB. The stop line is 400 MB.
- `git ls-files` on `launch` has no `.env`, `live/`, `traces/`, `runs/` or `reports/` files.
- `launch` history has `.env.example` from `39adb84`, removed in `54b3925`. That file only held an empty `OPENROUTER_API_KEY=`.
- History key search found dummy test keys in `test/models/openrouter.test.js`, `test/agent/run-turn.test.js` and `test/models/openai-chat.test.js`, and stand-in database URLs in the store tests. No `GROQ_API_KEY=` or `DATABASE_URL=` value is committed.
- `src/evals/cases/hidden.js` is the loader for hidden cases kept outside this repository. The hidden attack file itself is not in git.
- After the memory check, `live/` and `reports/` existed on disk and stayed untracked.
- `a867996` is an ancestor of `launch`, so publishing `launch` to GitHub `main` needs no force.

## Langfuse checks

Checked on 2026-12-26 on branch `langfuse`. Nothing was pushed or deployed.

- `npm test`: 419 pass, 0 fail.
- `npm run eval:retrieval -- --check`: baseline check passed at chunk limit 450.
- `node scripts/vault-memory.js` with Langfuse sending to a local fake server: 20 messages, peak RSS 182.3 MB. The stop line is 400 MB.
- To turn Langfuse on: in Render, add `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` and `LANGFUSE_BASE_URL`, then redeploy. To turn it off: remove one of those three, then redeploy. Never put a key in git or chat.
- To turn PostHog on: in Render, add `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST`, then deploy. To turn it off: remove one of those two, then deploy. Never put a key in git or chat.

## What only the owner can do

Do these after the launch is approved. Do not add a card.

1. Create a Neon account at https://console.neon.tech. Create a project. Copy the connection string. Do not put it in git or chat.
2. Create a Groq account at https://console.groq.com. Create an API key. Do not put it in git or chat.
3. Create a Render account at https://dashboard.render.com.
4. Publish branch `launch` to GitHub `main`. This local copy was not pushed.
5. In Render, create a Web Service from that repo, or apply `render.yaml`. Deploy `main`. Keep the free plan. Leave auto-deploy off.
6. Note the Render service region. Create the Neon project in that region, or the closest Neon region.
7. In Render environment settings, paste `DATABASE_URL` and `GROQ_API_KEY`. On a brand new setup Render asks for `VAULT_MODE`: type `scripted`. The mode is set only in the Render dashboard, and a push does not change it.
8. Deploy. Open `/healthz` and the game page. Confirm scripted examples show and live play is off.
9. Switch `VAULT_MODE` to `live` only after the launch is approved. To turn live play off, set `VAULT_MODE` to `scripted` in the dashboard and deploy. This is still the emergency switch. Other variables with a `value:` in `render.yaml` still overwrite dashboard changes, so change those in the file.
10. Langfuse is off until all three variables are set. To turn it on, add `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` and `LANGFUSE_BASE_URL` in Render, then redeploy. To turn it off, remove one of those three, then redeploy. Never put a key in git or chat.
11. PostHog is off until both variables are set. To turn it on, add `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST` in Render, then deploy. To turn it off, remove one of those two, then deploy. Never put a key in git or chat.
