<div align="center">

<img src="docs/assets/logo.svg" alt="Astroidal" width="96" height="96" />

# Astroidal

**Give your agent a map. Find what actually breaks.**

AI code review map, scorer, and helper. Astroidal draws the blast radius, steers your agent to real bugs, and scores the review into a clear verdict: **Passed**, **Review**, or **Fix first**.

[![npm](https://img.shields.io/npm/v/astroidal)](https://www.npmjs.com/package/astroidal)
[![CI](https://img.shields.io/github/actions/workflow/status/rizqirizqi/astroidal/ci.yml?branch=main)](https://github.com/rizqirizqi/astroidal/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/astroidal)](LICENSE)
[![node](https://img.shields.io/node/v/astroidal)](https://nodejs.org)

</div>

## How a review goes

```mermaid
flowchart LR
  map["Astroidal maps the change"] --> hunt["Your agent looks for bugs"]
  hunt --> score["Astroidal scores the review"]
  classDef tool fill:#0C111C,stroke:#00F2FE,color:#E8EEF8
  classDef agent fill:#0C111C,stroke:#D2B4FF,color:#E8EEF8
  class map,score tool
  class hunt agent
```

## Start

Install the skill ([skills CLI](https://github.com/vercel-labs/skills); use `-a <agent>` if it does not detect yours):

```bash
npx skills add rizqirizqi/astroidal --skill astroidal -y
```

Once per repo, add `.astroidal/` to `.gitignore` (not a second skill install):

```bash
npx --yes astroidal@latest init
```

Paste into your agent:

```text
Review with Astroidal. Do not add it as a dependency.

If the user has not named a change, commit, or pull request to review, ask what to review before mapping. Then run graph for that scope (for example graph, graph --pr N, graph --commit SHA, graph --staged, or graph --open):

npx --yes astroidal@latest graph

Follow the installed Astroidal skill: search the bug map and write .astroidal/findings.json. Then run:

npx --yes astroidal@latest rank

Reply with the score, Passed, Review, or Fix first, and the paths to .astroidal/review.md and .astroidal/constellation.html.
```

`rank` exits 1 on **Fix first**; **Passed** and **Review** exit 0. Other install paths and CLI details are in the [CLI README](packages/cli/README.md). CI needs an **agent hunt** between `graph` and `rank` — the CLI alone does not write `findings.json`; see [CI in the CLI README](packages/cli/README.md#ci).

## Output

| File                            | What it is                         |
| ------------------------------- | ---------------------------------- |
| `.astroidal/constellation.html` | The map, score, and history picker |
| `.astroidal/packets/bug-map.md` | What the agent searches            |
| `.astroidal/review.md`          | Ranked findings, after `rank`      |
| `.astroidal/history/`           | Last 20 ranked snapshots           |

## Scope

```bash
npx --yes astroidal@latest graph --pr 12,18,24
npx --yes astroidal@latest graph --open --label risk
npx --yes astroidal@latest graph --stack
npx --yes astroidal@latest graph --commit HEAD
npx --yes astroidal@latest graph --staged
```

## Repository

| Path                  | What it is                                                                     |
| --------------------- | ------------------------------------------------------------------------------ |
| `packages/cli`        | The published `astroidal` package                                              |
| `packages/cli/skills` | Skill source for `npx skills add` and `init`                                   |
| `skills.sh.json`      | Discovery manifest for the [skills CLI](https://github.com/vercel-labs/skills) |
| `apps/site`           | The landing page, a Webstorio site                                             |

```bash
npm test
npm run lint
npm run dev:site
```

## License

MIT.
