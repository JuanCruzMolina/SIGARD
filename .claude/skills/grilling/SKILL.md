---
name: grilling
description: Grill the user relentlessly about a plan, decision, or idea. Use when the user wants to stress-test their thinking, or uses any 'grill' trigger phrases.
---

Interview the user relentlessly until you reach a shared understanding. Map this as a **design tree**: every decision branches into the decisions that hang off it.

Work the tree in **rounds**. The **frontier** is every decision whose prerequisites are already settled: the questions you can ask _now_ without guessing at answers you haven't heard yet. Ask the whole frontier in one round, then wait for the user's answers before the next round.

**Ask every round with the AskUserQuestion tool, never as plain text.** Rules for each call:

- Up to 4 questions per call. If the frontier has more, ask them in consecutive calls within the same round (most important first); they are still one round.
- Each question stands on its own: the user may only see the question dialog, so say in the question itself what it refers to and any fact you found that matters.
- `header`: a short chip of at most 12 characters naming the decision.
- 2–4 mutually exclusive options with a short `label` and a `description` that explains the trade-off. Put your recommended answer first and end its label with "(Recommended)". The tool adds "Other" automatically, so never add one.
- Use `multiSelect: true` only when several options can be chosen together.
- Write questions, options and descriptions in the user's language.

Read each answer carefully: an "Other" reply or an annotation can change the decision, reopen a branch or ask for clarification.

Each round the user answers reshapes the tree: settled decisions push the frontier outward and unblock questions that depended on them. Recompute the frontier and ask the next round. A question whose answer depends on another question still open in this round belongs to a _later_ round, not this one.

Finding _facts_ is your job, never the user's. When a frontier question needs a fact from the environment (filesystem, tools, etc.), dispatch a sub-agent with a fresh context window to find it; don't ask the user for anything you could look up yourself. Don't block on it: a running exploration is an unsettled prerequisite, so only the questions downstream of it wait for the sub-agent to report; ask the rest of the frontier now. The _decisions_ are the user's: put each to them and wait.

The session is done when the frontier is empty: every branch of the design tree visited, nothing left silently assumed. Do not act on it until the user confirms you have reached a shared understanding.
