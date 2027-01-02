# astroidal

[![npm](https://img.shields.io/npm/v/astroidal)](https://www.npmjs.com/package/astroidal)
[![node](https://img.shields.io/node/v/astroidal)](https://nodejs.org)
[![license](https://img.shields.io/npm/l/astroidal)](https://github.com/rizqirizqi/astroidal/blob/main/LICENSE)

CLI for [Astroidal](https://astroidal.webstor.io) — map a change, hand an agent a bug map, score the review. Product overview and agent setup live in the [repository README](https://github.com/rizqirizqi/astroidal#readme).

Requires Node.js 20+.

## Run

```bash
npx --yes astroidal@latest <command>
```

Do not add Astroidal as a project dependency. `astroidal --help` lists every flag.

## Commands

### `init`

Install the Astroidal skill and ignore `.astroidal/`.

| Flag                                   | Effect                                          |
| -------------------------------------- | ----------------------------------------------- |
| `--agent cursor\|claude\|copilot\|all` | Also copy the skill into that agent's directory |
| `--global`                             | Install for every repository                    |
| `--force`                              | Replace a skill you edited                      |

Default skill path: `.agents/skills/astroidal/` (Codex). Agent copies go to `.cursor/skills`, `.claude/skills`, or `.github/skills`. A global Copilot copy is `~/.copilot/skills/astroidal/`. An unmodified global skill refreshes on `graph` or `rank` when Astroidal is newer. Prefer `npx --yes astroidal@latest` so runs are not stuck on an old global install; an outdated npm install also re-runs itself with `@latest`.

### `graph`

Build the change map and packets under `.astroidal/`.

| Scope          | Behavior                                                       |
| -------------- | -------------------------------------------------------------- |
| Dirty worktree | Uncommitted changes, including untracked files                 |
| Clean branch   | That branch against its default base                           |
| Batch          | One merged map; each PR also gets Passed, Review, or Fix first |

```bash
npx --yes astroidal@latest graph
npx --yes astroidal@latest graph --pr 12,18,24
npx --yes astroidal@latest graph --open --label risk
npx --yes astroidal@latest graph --stack
npx --yes astroidal@latest graph --commit HEAD
npx --yes astroidal@latest graph --staged
npx --yes astroidal@latest graph --unstaged
npx --yes astroidal@latest graph --author @me
npx --yes astroidal@latest graph --base main
npx --yes astroidal@latest graph --repo owner/name
```

Local branches use git. `gh` lists open GitHub PRs and fetches a remote diff. `glab` does the same for GitLab MRs. Host comes from the origin remote, or from the glab config for self-hosted GitLab.

### `history`

List ranked snapshots saved under `.astroidal/history/` (newest first, last 20 kept).

```bash
npx --yes astroidal@latest history
npx --yes astroidal@latest history --json
```

`--json` prints `.astroidal/history/index.json` for CI and tooling. Each snapshot folder has `graph.json` and `review.md`. `constellation.html` embeds the same list in a History picker (`file://` safe).

### `rank`

Score findings in `.astroidal/findings.json` against the map.

| Exit     | When                         |
| -------- | ---------------------------- |
| `0`      | Passed or Review             |
| `1`      | Fix first                    |
| non-zero | Missing map or findings file |

Keeps critical, high, and medium findings that quote a real line in the change or a direct neighbor. Appends one row to `.astroidal/log.jsonl` (head, verdict, score, cusps, history id). A later row records a cusp that matches an earlier one on the same path and symbol; `review.md` and the constellation mark it **Returned** and do not lower severity. Passed and Fix first ranks write a snapshot under `.astroidal/history/` (last 20); mid-loop Review ranks update `review.md` and the constellation only. `.astroidal/` is gitignored, so the log and history stay local to the clone. The score reason compares blast radius with the median blast of recent merge commits on the default branch.

### `comment`

Write one pull-request comment with the score, verdict, and cusp paths. Re-running updates that same comment. Does not approve, merge, or request reviewers.

```bash
npx --yes astroidal@latest comment
npx --yes astroidal@latest comment --pr 12
```

Pass `--pr` when the map has no pull request, or when it covers more than one. A batch lists one verdict per PR; **All** uses the median PR score and the worst PR verdict (impact on the map is still the merged batch).

## Output

| File                            | Contents                         |
| ------------------------------- | -------------------------------- |
| `.astroidal/constellation.html` | Map and score                    |
| `.astroidal/packets/bug-map.md` | Agent search packet              |
| `.astroidal/review.md`          | Ranked findings after `rank`     |
| `.astroidal/log.jsonl`          | Head, verdict, score, cusps      |
| `.astroidal/history/index.json` | Review snapshot manifest         |
| `.astroidal/history/<id>/`      | Ranked `graph.json`, `review.md` |
| `.astroidal/graph.json`         | Same map for tools               |

## CI

Astroidal on a runner is **two CLI steps plus one agent step**. Only `graph` and `rank` ship in the npm package. They do not call a model. If CI runs `graph` → `rank` with nothing in between, `rank` stops with a missing `findings.json`, or a hand-written empty file is not a real review (you get **Review** or a weak **Passed**, not a hunted map).

| Step      | Who runs it                                                                          | Output                                                                              |
| --------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| **Map**   | `npx --yes astroidal@latest graph` (add `--pr`, `--base`, etc.)                      | `.astroidal/packets/*`, `graph.json`, first-cut `constellation.html`                |
| **Hunt**  | Your AI agent running the [Astroidal skill](https://github.com/rizqirizqi/astroidal) | `.astroidal/findings.json` — findings, `checked`, `agentScores`, optional `mindmap` |
| **Score** | `npx --yes astroidal@latest rank`                                                    | `review.md`, scored constellation, history; exit `1` on **Fix first**               |

### Practical patterns

**1. Map-only CI (common first step)** — Always safe and deterministic. Upload the map so reviewers or a local agent can hunt without re-mapping.

```yaml
- run: npx --yes astroidal@latest init
- run: npx --yes astroidal@latest graph
- uses: actions/upload-artifact@v4
  with:
    name: astroidal-map
    path: |
      .astroidal/packets/
      .astroidal/graph.json
      .astroidal/constellation.html
```

**2. Review in the IDE, publish in CI** — Agent runs in Cursor / Claude Code / Copilot on a laptop (skill + same `graph` scope). Upload `findings.json` as a workflow artifact from that machine, or re-run hunt in a triggered job. Fits the product line: earn **Passed** locally before you treat the score as a merge gate.

**3. Full pipeline on GitHub Actions** — Add an explicit **agent job** between `graph` and `rank`. Wire whatever you already use for headless agents, for example:

- A **repository-hosted agent** (Claude Code, Codex, or your own runner) with the Astroidal skill installed (`npx --yes astroidal@latest init --agent claude` or `npx skills add rizqirizqi/astroidal --skill astroidal -y` in the job).
- A **vendor PR agent** (Cursor Cloud Agent, Copilot coding agent, etc.) when it can read the repo and write files — point it at `.astroidal/packets/bug-map.md` and the skill’s hunt instructions; it must emit `.astroidal/findings.json` in the shape `rank` expects.
- A **thin API script** only if you accept weaker reviews: feed `bug-map.md` + changed paths to a model and map the JSON response into `findings.json` (you still own quotes, `checked`, and `agentScores`).

There is no single blessed “Astroidal agent action” yet. Document the **contract** for the hunt step in your workflow README and plug in the runner your org already trusts.

```yaml
jobs:
  astroidal:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write # for `comment`
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "20"
      - run: npx --yes astroidal@latest init
      - run: npx --yes astroidal@latest graph
        # On pull_request: npx --yes astroidal@latest graph --pr ${{ github.event.pull_request.number }}

      - name: Hunt (agent)
        env:
          # Your agent’s API key or action inputs
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
        run: |
          # Replace with your agent CLI / Action. Required outcome:
          # - Read .astroidal/packets/ (start with bug-map.md)
          # - Follow the Astroidal skill review loop through findings.json
          # - Write .astroidal/findings.json under the repo root
          test -f .astroidal/findings.json || (echo "Agent must write .astroidal/findings.json" && exit 1)

      - run: npx --yes astroidal@latest rank
      - run: npx --yes astroidal@latest comment --pr ${{ github.event.pull_request.number }}
        if: github.event_name == 'pull_request'
      - uses: actions/upload-artifact@v4
        with:
          name: astroidal-review
          path: |
            .astroidal/constellation.html
            .astroidal/history/
            .astroidal/review.md
```

Use `rank`’s exit code as a merge gate only when the hunt step is real (full `checked` paths, honest `agentScores`, mindmap when you care about **Passed**). Post the score with `comment` when `gh` is available; link to the uploaded artifact or static hosting for the constellation.

**Do not** commit `.astroidal/findings.json` to git (it is gitignored by `init`). Pass it between jobs with `actions/upload-artifact` / `download-artifact`, or regenerate in the same job after the agent runs.

## License

MIT.
