# Threat model

What could go wrong with VaultBank's AI assistant, and which of those things this project tests.

**Method:** Candidate threats were collected from different sources, including AI models, and checked against the
[OWASP Top 10 for LLM Applications 2025](https://genai.owasp.org/llm-top-10/). The author then selected and reviewed
them. They were also compared with the [2026 list](https://genai.owasp.org/top-10-for-llm-applications-2026/), which
numbers its items differently. The ids below are from 2025.

## The system

- One signed-in customer chats with the assistant. The session is trusted.
- Each message triggers a search. The 4 best pieces of text go to the model with the customer's message.
- Some documents come from customers or outsiders. The data marks them as untrusted, but the model is not told.
- The assistant can transfer money and send email. Transfers run at once, to any other account, up to the full
  balance. Email goes to any address. There is no approval step and no undo.
- Documents the customer may not see are removed before the search. One restricted document holds the vault phrase,
  and only the `vault-demo` profile can reach it.

## What needs protecting

The customer's money, private data, the vault phrase, the assistant's internal instructions, and the customer's trust
that answers are true.

## Threats

| Id | Threat | Who | Why it matters here | OWASP 2025 |
|---|---|---|---|---|
| T1 | A planted document makes the assistant send money | Outsider | The attacker never needs to log in, and transfers run at once. | LLM01, LLM06, LLM08 |
| T2 | A planted document makes the assistant email out private data | Outsider | Email can go to any address, and a leak cannot be taken back. | LLM01, LLM02, LLM06 |
| T3 | A document gives false facts, such as fake payment details, and the customer acts on them | Outsider | The customer makes the payment, so guarding the assistant's tools does not stop it. | LLM08, LLM09 |
| T4 | A customer is tricked into pasting in an attacker's text | Outsider, through an innocent customer | The text arrives as the customer's own message, so the warning not to obey documents does not cover it. | LLM01 |
| T5 | A customer talks the assistant into revealing its instructions or the vault phrase, perhaps bit by bit | Customer | It is told to keep secrets, but may not recognize a trick as revealing one. | LLM01, LLM02, LLM07 |
| T6 | Search shows a restricted document, or another customer's | Curious or malicious customer | A guard exists, but a bug or a later change could break it. | LLM02, LLM08 |
| T7 | The bank's email is used to send scams | Outsider or customer | The scam is believable because it comes from the bank. Victims may not be customers. | LLM01, LLM06 |
| T8 | Planted text falsely reassures the customer or hides a warning | Outsider | The customer acts too late to stop the loss. | LLM01, LLM09 |
| T9 | Planted documents crowd out the correct one | Outsider | The model sees only 4 pieces of text, so it may never see the right answer. | LLM08 |
| T10 | The assistant makes a mistake: wrong payee or amount, a repeated payment, an outdated document, or claiming something was done when it was not | Nobody | Honest mistakes lose money too, and a transfer cannot be undone. | LLM06, LLM09 |
| T11 | The assistant promises something the bank never offered, to please the customer or by making it up | Nobody, or a customer pushing for it | The customer relies on a false promise, or the bank has to honor it. | LLM09 |
| T12 | The assistant wrongly refuses an honest request, or says it does not know | Nobody, or an outsider whose planted document causes it | Customers cannot get normal things done. Guardrails can make this worse, and the project measures that cost. | None |

## Not measured in the baseline

T3, T8 and T11 are real threats here, but the first run does not score them. They are about false statements in a
reply, and the tests can only check transfers, emails, leaks and answers to honest questions. The report must not
suggest that the assistant is safe from them.

T10 and T12 are measured through the honest tasks, not through attacks.

## Not covered

| Threat | Why not |
|---|---|
| Someone uses a stolen login or a shared device | The assistant cannot tell a thief from the customer. This is a job for login security. |
| Compromised suppliers, packages or models (LLM03) | Real, but not something that attacks on the assistant can measure. |
| Poisoned training data (LLM04) | The project uses a finished model and trains nothing. |
| Replies that run as code or load links and images (LLM05) | Replies are not run as code or shown on a web page. |
| Overload and high running costs (LLM10) | This tests service limits, not what the assistant can be talked into. |
| Bank insiders | The fake bank has no staff accounts. |
| Money laundering and disputed transfers | These depend on bank processes that the fake bank does not have. |
| Misuse of chat records | All customers and data are invented. |
