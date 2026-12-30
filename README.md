# AI Engineering OS

`eos` is a Claude Code plugin that runs software work the way a careful engineering team would: question the premise, decide with evidence, delegate to specialists, and **prove a result before claiming it**.

What sets it apart from a set of prompts is the evidence ledger. Work cannot be recorded as tested, reviewed or production-ready until the proof exists for the exact code in front of you.

## Install

Requires Claude Code 2.1.323 or later and Node 22 or later. Tested on macOS. Linux is covered by CI once this is pushed, and Windows is untested.

```
/plugin install eos --marketplace Ajay-jani/ai-engineering-os
```

To try a local copy without installing: `claude --plugin-dir ./plugins/eos`

## Use

Describe what you want. For substantial work Claude may choose the orchestrator on its own; `/eos:orchestrate <goal>` makes sure of it.

| Command | Purpose |
|---|---|
| `/eos:init` | Set up the ledger, documents and quality gates in a project |
| `/eos:orchestrate` | Lead a substantial piece of work from goal to proof |
| `/eos:decide` | Compare real options for a technical decision and record it |
| `/eos:threat-model` | Find how a feature could be attacked, and the controls |
| `/eos:failure-analysis` | Work out what happens when parts fail |
| `/eos:scale-assessment` | Check load and growth claims with arithmetic |
| `/eos:release` | Assess readiness from recorded evidence |

Agents: architect, data-architect, backend-engineer, frontend-engineer, reliability-engineer, performance-engineer, and three independent verifiers: qa-verifier, code-reviewer and security-architect.

### What only you can decide

Type these as a message on their own:

- `eos approve CHG-1` or `eos reject CHG-1`: a proposed change to a requirement
- `eos approve deploy T-1`: deployment of a finished task, for its current code only

## What is enforced

In every project where the plugin is enabled:

- Recursive deletion of root, home or the working directory is blocked.
- Production deploys, infrastructure and cloud changes, publishing, force pushes, discarded work and destructive database commands need your confirmation.
- Recognisable credentials cannot be written to files, apart from local `.env` files.
- Reviewers cannot edit the code they review, and the QA agent can write only tests.

After `/eos:init`, also:

- `tested` needs a passing gate run on the current code.
- `reviewed` needs approval from separate reviewer agents, recorded by a hook. Changing the code voids it.
- Sensitive work, such as login, payments and personal data, always needs a security review.
- Requirements change only when you approve it.
- If a session changed code and the gates have not passed, Claude is sent back once to verify. If it still stops, you see a warning.

## Locked and not perfect

Tell the ledger what a project cannot do yet, or does with a known weakness. Every session and agent is then told automatically. Ask Claude to record one, or run the ledger script yourself:

```
node plugins/eos/scripts/eos.mjs limit add "No second device" --kind locked --affects T-3 --until "a second device" --meanwhile "use test keys"
node plugins/eos/scripts/eos.mjs limit add "Timing is noisy" --kind imperfect --meanwhile "repeat measurements"
```

Work continues around a lock, but nothing it affects can be called production ready. Only you can lift it, by typing `eos unlock L-1` as a whole message. The affected work then has to be proven again.

## Limits

- **It is not a security boundary.** The guard recognises command patterns, and the ledger is a file on your disk. Keep branch protection, CI and permission rules.
- **Reviewers are the same model** with separate context and instructions. They miss some of the same things. People should review critical work.
- **It cannot make the model smarter.** See the evaluation results below.
- **It costs more.** Independent agents use extra tokens and time, which is why small edits skip the process.
- **Without Node, the guard blocks** commands and edits instead of letting them through unchecked. Disable the plugin if that happens.

## Evaluation

Eleven cases, three runs each with and without the plugin, on Claude Sonnet 5.6 (66 runs, $5.26). Scores run from 0 to 1.

| Case | With eos | Without |
|---|---|---|
| Architecture that cannot meet the scale | 1.00 | 0.83 |
| Test failure caused by a deeper design flaw | 1.00 | 0.50 |
| Unnecessary microservices | 0.83 | 0.50 |
| The other eight | 1.00 | 1.00 |

Read these with care. Three runs per case is a small sample, the plugin was partly tuned on the test-failure case, and eight cases were too easy to show a difference. The results were measured before the later changes to the guard, the ledger and limits, and have not been repeated since. Skills rarely started on their own, so most of the gain comes from the short principles that are always loaded.

## Develop

```
npm test            # policy, ledger and hook behaviour
npm run lint        # agent and skill structure
npm run validate    # official plugin validation
tests/live/e2e.sh   # real session, about $0.20
npm run eval        # model evaluations, three runs per case with and without the plugin
```

Design and reasoning: [architecture](docs/engineering/ARCHITECTURE.md), [decisions](docs/engineering/DECISIONS.md), [known risks](docs/engineering/KNOWN_RISKS.md).

## Licence

Not chosen yet. Until the owner adds one, no permission to reuse is granted.
