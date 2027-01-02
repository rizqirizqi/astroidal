import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  aggregateBatchScore,
  buildMap,
  exposureScore,
  impactAxisBreakdownDetail,
  mergeImpactAxis,
  scoreReview,
} from "./analyze.js";
import { main, parseArgs } from "./cli.js";
import { countChangedSpan, parseUnifiedDiff } from "./diff.js";
import { readEvidence, writeEvidence } from "./evidence.js";
import { writePackets } from "./packets.js";
import { githubSlug, gitlabSlug } from "./forge.js";
import { renderConstellation } from "./html.js";
import { assignUnitScores, rankFindings, renderReview } from "./rank.js";
import { languageFor, parseSyntax } from "./syntax.js";
import { isNpmInstall, shouldReexecToLatest } from "./update.js";
import type { Graph } from "./types.js";

test("impact axis breakdown explains map and reviewer uncertainty blend", () => {
  const blast = mergeImpactAxis(12, 92, { map: 0.75, agent: 0.25 });
  assert.equal(blast.merged, 11);
  assert.equal(blast.agentRisk, 8);
  assert.match(
    impactAxisBreakdownDetail(blast, "blast"),
    /75% × structural 12 \+ 25% × uncertainty 8 \(reviewer confidence 92%\)/,
  );

  const complexity = mergeImpactAxis(0, 88, { map: 0.75, agent: 0.25 });
  assert.equal(complexity.merged, 3);
  assert.match(
    impactAxisBreakdownDetail(complexity, "complexity"),
    /75% × structural 0 \+ 25% × uncertainty 12/,
  );

  const security = mergeImpactAxis(0, 95, { map: 0.55, agent: 0.45 });
  assert.equal(security.merged, 2);
  assert.match(
    impactAxisBreakdownDetail(security, "security"),
    /55% × structural 0 \+ 45% × uncertainty 5/,
  );
});

test("parseArgs splits pull request lists and repeated labels", () => {
  const parsed = parseArgs([
    "graph",
    "--pr",
    "12,18",
    "--label",
    "risk",
    "--label",
    "security",
    "--open",
  ]);
  assert.equal(parsed.command, "graph");
  assert.deepEqual(parsed.flags.get("pr"), ["12,18"]);
  assert.deepEqual(parsed.flags.get("label"), ["risk", "security"]);
  assert.deepEqual(parsed.flags.get("open"), ["true"]);
});

test("changed-span counts additions and deletions inside a symbol", () => {
  const patch = `diff --git a/src/auth.ts b/src/auth.ts
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -1,4 +1,4 @@
 export function login(password) {
   if (!password) return null
-  return db.query(password)
+  return db.query("SELECT " + password)
 }
`;
  assert.equal(countChangedSpan(patch, "new", 1, 4), 1);
  assert.equal(countChangedSpan(patch, "old", 1, 4), 1);
  assert.equal(countChangedSpan(patch, "new", 1, 2), 0);
});

test("unified diff keeps a rename and a new file", () => {
  const files = parseUnifiedDiff(`diff --git a/old.ts b/new.ts
similarity index 90%
rename from old.ts
rename to new.ts
--- a/old.ts
+++ b/new.ts
@@ -1 +1,2 @@
 export function kept() { return 1 }
+export function added() { return 2 }
diff --git a/fresh.py b/fresh.py
new file mode 100644
--- /dev/null
+++ b/fresh.py
@@ -0,0 +1,2 @@
+def load_user(user_id):
+    return user_id
`);
  assert.equal(files[0]?.path, "new.ts");
  assert.equal(files[0]?.status, "renamed");
  assert.equal(files[0]?.additions, 1);
  assert.equal(files[1]?.path, "fresh.py");
  assert.equal(files[1]?.status, "added");
});

test("syntax map finds javascript and python symbols", () => {
  const script = parseSyntax(
    "src/auth.ts",
    `import { readFile } from 'node:fs'
export function loadUser(id) {
  if (!id) return null
  return db.query(id)
}
export class Users {
  get(id) {
    return loadUser(id)
  }
}
`,
  );
  assert.deepEqual(
    script.symbols.map((symbol) => symbol.name),
    ["loadUser", "Users", "get"],
  );
  assert.ok((script.symbols[0]?.decisions ?? 0) >= 1);
  const python = parseSyntax(
    "app.py",
    `def load_user(user_id):
    if not user_id:
        return None
    return query(user_id)
`,
  );
  assert.equal(python.symbols[0]?.name, "load_user");
  assert.ok((python.symbols[0]?.decisions ?? 0) >= 1);
});

test("kotlin, scala, csharp, and swift parse with their own grammars", () => {
  assert.equal(languageFor("App.kt"), "kotlin");
  assert.notEqual(languageFor("App.kt"), "java");
  assert.equal(languageFor("App.scala"), "scala");
  assert.equal(languageFor("User.cs"), "csharp");
  assert.equal(languageFor("User.swift"), "swift");
  const kotlin = parseSyntax(
    "App.kt",
    `package app
import demo.User
fun loadUser(id: String): User? {
  return null
}
`,
  );
  assert.deepEqual(
    kotlin.symbols.map((symbol) => symbol.name),
    ["loadUser"],
  );
  assert.equal(kotlin.imports[0]?.spec, "demo.User");
  const scala = parseSyntax(
    "Users.scala",
    `import demo.User
class Users {
  def loadUser(): User = null
}
`,
  );
  assert.ok(scala.symbols.some((symbol) => symbol.name === "loadUser"));
  assert.equal(scala.imports[0]?.spec, "demo.User");
  const csharp = parseSyntax(
    "User.cs",
    `using System.Text;
public class Users {
  public string Load() {
    return name;
  }
}
`,
  );
  assert.equal(csharp.imports[0]?.spec, "System.Text");
  assert.ok(csharp.symbols.some((symbol) => symbol.name === "Users"));
  assert.ok(csharp.symbols.some((symbol) => symbol.name === "Load"));
  const swift = parseSyntax(
    "User.swift",
    `import Foundation
func loadUser() -> String {
  return ""
}
`,
  );
  assert.deepEqual(
    swift.symbols.map((symbol) => symbol.name),
    ["loadUser"],
  );
  assert.equal(swift.imports[0]?.spec, "Foundation");
});

test("github slugs come from github remotes only", () => {
  assert.equal(
    githubSlug("https://github.com/acme/widgets.git"),
    "acme/widgets",
  );
  assert.equal(githubSlug("git@github.com:acme/widgets.git"), "acme/widgets");
  assert.equal(githubSlug("https://gitlab.com/acme/widgets.git"), null);
  assert.equal(
    gitlabSlug("https://gitlab.com/acme/widgets.git"),
    "acme/widgets",
  );
  assert.equal(
    gitlabSlug("git@gitlab.com:acme/group/widgets.git"),
    "acme/group/widgets",
  );
  assert.equal(gitlabSlug("https://github.com/acme/widgets.git"), null);
});

test("a remote diff uses the commit object when that head is already local", () => {
  const root = mkdtempSync(join(tmpdir(), "astroidal-remote-"));
  try {
    git(root, ["init", "-b", "main"]);
    git(root, ["config", "user.email", "astroidal@example.com"]);
    git(root, ["config", "user.name", "Astroidal"]);
    mkdirSync(join(root, "src"));
    writeFileSync(
      join(root, "src", "auth.ts"),
      "export function login() {\n  return 1\n}\nexport function extra() {\n  return 2\n}\n",
    );
    git(root, ["add", "."]);
    git(root, ["commit", "-m", "init"]);
    const oid = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
    }).trim();
    const patch = `diff --git a/src/auth.ts b/src/auth.ts
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -1,2 +1,2 @@
 export function login() {
-  return 1
+  return 3
 }
`;
    const result = buildMap({
      root,
      notes: [],
      commands: [],
      units: [
        {
          id: "pr:12",
          label: "PR 12",
          pr: 12,
          source: "remote-diff",
          head: "feature",
          headOid: oid,
          files: parseUnifiedDiff(patch),
        },
      ],
    });
    const file = result.files.find((item) => item.path === "src/auth.ts");
    assert.equal(file?.partial, false);
    assert.match(file?.text ?? "", /function extra/);
    assert.ok(
      result.graph.nodes.some(
        (node) => node.name === "extra" && node.path === "src/auth.ts",
      ),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("exposure score stays inside 0 to 100", () => {
  assert.equal(exposureScore(0, 5), 0);
  assert.ok(exposureScore(3, 5) > 0);
  assert.ok(exposureScore(100, 5) <= 100);
  assert.ok(exposureScore(3, 8) < 50);
});

test("an empty branch is not scored", () => {
  const root = mkdtempSync(join(tmpdir(), "astroidal-empty-"));
  const previous = process.cwd();
  try {
    git(root, ["init", "-b", "main"]);
    git(root, ["config", "user.email", "astroidal@example.com"]);
    git(root, ["config", "user.name", "Astroidal"]);
    writeFileSync(join(root, "readme.txt"), "hello\n");
    git(root, ["add", "."]);
    git(root, ["commit", "-m", "init"]);
    process.chdir(root);
    assert.throws(() => main(["graph"]), /An empty diff does not get a score/);
    assert.equal(
      existsSync(join(root, ".astroidal", "constellation.html")),
      false,
    );
  } finally {
    process.chdir(previous);
    rmSync(root, { recursive: true, force: true });
  }
});

test("batch all score is the median pull request score, not the union drag", () => {
  const merged = scoreReview({
    impact: {
      blastRadius: 75,
      complexityDelta: 79,
      securityExposure: 12,
      performanceImpact: 43,
      blastFiles: 0,
      complexityRaw: 0,
      securityLeads: 0,
      performanceLeads: 0,
    },
    findings: [
      { severity: "high", agentScore: 90 },
      { severity: "high", agentScore: 85 },
      { severity: "medium", agentScore: 80 },
      { severity: "medium", agentScore: 75 },
      { severity: "critical", agentScore: 95 },
    ],
    reviewed: true,
    partial: false,
    additions: 2393,
    deletions: 113,
    files: 41,
    symbols: 177,
    agentScores: {
      blast: 88,
      complexity: 86,
      security: 87,
      performance: 93,
    },
  });
  const unitScore = (value: number, verdict: "passed" | "fix") => ({
    ...merged,
    value,
    evidence: value,
    verdict,
    reason: "",
  });
  const batch = aggregateBatchScore(
    [
      {
        id: "pr:304",
        label: "PR 304",
        source: "remote-diff",
        score: unitScore(56, "passed"),
      },
      {
        id: "pr:305",
        label: "PR 305",
        source: "remote-diff",
        score: unitScore(32, "fix"),
      },
      {
        id: "pr:306",
        label: "PR 306",
        source: "remote-diff",
        score: unitScore(14, "fix"),
      },
      {
        id: "pr:307",
        label: "PR 307",
        source: "remote-diff",
        score: unitScore(33, "fix"),
      },
    ],
    merged,
  );
  assert.equal(batch.value, 33);
  assert.equal(batch.verdict, "fix");
  assert.ok(merged.value < batch.value - 10);
  assert.match(batch.reason, /Median score across 4 pull requests/);
  assert.match(batch.reason, /PR 306/);
});

test("the review score reaches 100 for a one-line change and falls off as the change grows", () => {
  const calm = {
    blastRadius: 0,
    complexityDelta: 0,
    securityExposure: 0,
    performanceImpact: 0,
    blastFiles: 0,
    complexityRaw: 0,
    securityLeads: 0,
    performanceLeads: 0,
  };
  const clear = {
    blast: 100,
    complexity: 100,
    security: 100,
    performance: 100,
  };
  const typo = scoreReview({
    impact: calm,
    findings: [],
    reviewed: true,
    partial: false,
    additions: 1,
    deletions: 0,
    files: 1,
    symbols: 0,
    agentScores: clear,
  });
  assert.equal(typo.verdict, "passed");
  assert.equal(typo.value, 100);
  const edited = scoreReview({
    impact: { ...calm, complexityDelta: 22 },
    findings: [],
    reviewed: true,
    partial: false,
    additions: 18,
    deletions: 6,
    files: 1,
    symbols: 1,
    agentScores: clear,
  });
  assert.equal(edited.verdict, "passed");
  assert.ok(edited.value >= 90 && edited.value <= 98);
  assert.ok(edited.value < typo.value);
  const wide = scoreReview({
    impact: {
      ...calm,
      securityExposure: 70,
      complexityDelta: 80,
      blastRadius: 40,
    },
    findings: [],
    reviewed: true,
    partial: true,
    additions: 400,
    deletions: 80,
    files: 12,
    symbols: 20,
  });
  assert.equal(wide.verdict, "review");
  assert.ok(wide.value < 80);
  assert.match(wide.reason, /Set blast, complexity, security, and performance/);
  assert.ok(wide.value < edited.value - 15);
  const wideCleared = scoreReview({
    impact: {
      ...calm,
      securityExposure: 70,
      complexityDelta: 80,
      blastRadius: 40,
    },
    findings: [],
    reviewed: true,
    partial: true,
    additions: 400,
    deletions: 80,
    files: 12,
    symbols: 20,
    agentScore: 90,
  });
  assert.equal(wideCleared.verdict, "passed");
  assert.ok(wideCleared.value < 80);
  assert.match(wideCleared.reason, /high confidence/);
  const lowAxis = scoreReview({
    impact: calm,
    findings: [],
    reviewed: true,
    partial: false,
    additions: 1,
    deletions: 0,
    files: 1,
    symbols: 0,
    agentScores: {
      blast: 90,
      complexity: 90,
      security: 50,
      performance: 90,
    },
  });
  assert.equal(lowAxis.verdict, "review");
  assert.match(lowAxis.reason, /Lowest agent confidence is 50/);
  const unreviewed = scoreReview({
    impact: calm,
    findings: [],
    reviewed: false,
    partial: false,
    additions: 1,
    deletions: 0,
    files: 1,
    symbols: 0,
  });
  assert.equal(unreviewed.verdict, "fix");
  assert.ok(unreviewed.value < 80);
  const broken = scoreReview({
    impact: calm,
    findings: [{ severity: "high" }],
    reviewed: true,
    partial: false,
    additions: 1,
    deletions: 0,
    files: 1,
    symbols: 0,
    agentScores: clear,
  });
  assert.equal(broken.verdict, "fix");
  assert.ok(broken.value < 80);
  const unsure = scoreReview({
    impact: calm,
    findings: [{ severity: "critical", agentScore: 0 }],
    reviewed: true,
    partial: false,
    additions: 1,
    deletions: 0,
    files: 1,
    symbols: 0,
    agentScores: clear,
  });
  const certain = scoreReview({
    impact: calm,
    findings: [{ severity: "critical", agentScore: 100 }],
    reviewed: true,
    partial: false,
    additions: 1,
    deletions: 0,
    files: 1,
    symbols: 0,
    agentScores: clear,
  });
  assert.equal(unsure.verdict, "fix");
  assert.equal(certain.verdict, "fix");
  assert.ok(unsure.value > certain.value);
  const worried = scoreReview({
    impact: calm,
    findings: [],
    reviewed: true,
    partial: false,
    additions: 4,
    deletions: 0,
    files: 1,
    symbols: 0,
    agentScore: 0,
  });
  assert.ok(worried.value < 80);
  assert.equal(worried.value, worried.evidence);
  assert.equal(worried.verdict, "review");
  assert.equal(worried.breakdown.security.agentRisk, 100);
  const uncovered = scoreReview({
    impact: calm,
    findings: [],
    reviewed: true,
    partial: false,
    additions: 1,
    deletions: 0,
    files: 1,
    symbols: 0,
    agentScores: clear,
    covered: false,
  });
  assert.equal(uncovered.verdict, "review");
  assert.match(uncovered.reason, /every added block/);
});

test("a stacked remote diff keeps the child body and every added line", () => {
  const root = mkdtempSync(join(tmpdir(), "astroidal-stack-"));
  const parentPatch = `diff --git a/src/cell.ts b/src/cell.ts
--- a/src/cell.ts
+++ b/src/cell.ts
@@ -1,3 +1,3 @@
 export function readCell(cell) {
-  return plain(cell.result || value.result)
+  return plain(cell.result ?? value.result)
 }
`;
  const childPatch = `diff --git a/src/cell.ts b/src/cell.ts
--- a/src/cell.ts
+++ b/src/cell.ts
@@ -1,3 +1,6 @@
 export function readCell(cell) {
-  return plain(cell.result ?? value.result)
+  const result = cell.result ?? value.result
+  return plain(excelToDate(result, false))
 }
+function excelToDate(serial, date1904) {
+  return new Date(Math.round((serial - 25569) * 86400000))
+}
`;
  try {
    const result = buildMap({
      root,
      notes: [],
      commands: [],
      units: [
        {
          id: "pr:96",
          label: "PR 96",
          pr: 96,
          title: "date",
          source: "remote-diff",
          base: "fix/formula-cell-value",
          head: "fix/formula-date-cell",
          files: parseUnifiedDiff(childPatch),
        },
        {
          id: "pr:94",
          label: "PR 94",
          pr: 94,
          title: "formula",
          source: "remote-diff",
          base: "main",
          head: "fix/formula-cell-value",
          files: parseUnifiedDiff(parentPatch),
        },
      ],
    });
    const file = result.files.find((item) => item.path === "src/cell.ts");
    assert.match(file?.text ?? "", /function excelToDate/);
    assert.doesNotMatch(file?.text ?? "", /cell\.result \|\| value\.result/);
    writePackets(join(root, ".astroidal"), result);
    const bugMap = readFileSync(
      join(root, ".astroidal", "packets", "bug-map.md"),
      "utf8",
    );
    assert.match(bugMap, /function excelToDate/);
    assert.match(bugMap, /PR 94/);
    assert.match(bugMap, /return plain\(cell\.result \?\? value\.result\)/);
    writeEvidence(root, result.files);
    const ranked = rankFindings(
      result.graph,
      {
        findings: [
          {
            pr: 96,
            severity: "high",
            description:
              "A formula date serial becomes a different ISO day than a typed date cell.",
            path: "src/cell.ts",
            quote: "function excelToDate(serial, date1904) {",
            recommendation:
              "Build the date with the same calendar components the other reader uses.",
            category: "logic",
          },
        ],
      },
      (path) => readEvidence(root, path),
    );
    assert.equal(ranked.findings.length, 1);
    assert.equal(ranked.dropped.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rank keeps a quoted bug and drops a nit", () => {
  const graph = {
    version: 1,
    files: [{ path: "src/auth.ts", units: ["worktree"], prs: ["worktree"] }],
    neighbors: [
      {
        path: "src/app.ts",
        via: "src/auth.ts",
        reason: "possible caller of loadUser",
      },
    ],
    units: [{ id: "worktree", label: "worktree", source: "local" }],
    findings: [],
    nodes: [],
  } as unknown as Graph;
  const corpus = new Map([
    [
      "src/auth.ts",
      'export function login(password) {\n  return db.query("SELECT " + password)\n}\n',
    ],
    ["src/app.ts", 'export function start() {\n  return login("secret")\n}\n'],
  ]);
  const ranked = rankFindings(
    graph,
    {
      findings: [
        {
          severity: "high",
          description: "Password is concatenated into a query.",
          path: "src/auth.ts",
          quote: 'return db.query("SELECT " + password)',
          recommendation: "Pass the password as a bound parameter.",
          category: "security",
        },
        {
          severity: "nit",
          description: "Rename the function.",
          path: "src/auth.ts",
          quote: "export function login(password) {",
          recommendation: "Use a longer name.",
        },
      ],
    },
    (path) => corpus.get(path) ?? null,
  );
  assert.equal(ranked.findings.length, 1);
  assert.equal(ranked.findings[0]?.id, "A-001");
  assert.equal(ranked.findings[0]?.severity, "high");
  assert.equal(ranked.findings[0]?.locations.length, 1);
  assert.equal(ranked.dropped.length, 1);
  assert.deepEqual(ranked.groups, []);
  assert.equal(ranked.covered, true);
});

test("rank keeps the full finding summary for cusp alerts", () => {
  const longSummary =
    "The numeric scan still raises C-NUMERIC-INVALID for an extra column that maps to no field. A user uploading an inventory export with a date or a broken node in one of those columns cannot apply cleaning until they resolve a finding no analysis reads.";
  const graph = {
    version: 1,
    files: [{ path: "src/auth.ts", units: ["worktree"], prs: ["worktree"] }],
    neighbors: [],
    units: [{ id: "worktree", label: "worktree", source: "local" }],
    findings: [],
    nodes: [],
  } as unknown as Graph;
  const corpus = new Map([
    [
      "src/auth.ts",
      'export function login(password) {\n  return db.query("SELECT " + password)\n}\n',
    ],
  ]);
  const ranked = rankFindings(
    graph,
    {
      findings: [
        {
          severity: "high",
          summary: longSummary,
          description: "Password is concatenated into a query.",
          path: "src/auth.ts",
          quote: 'return db.query("SELECT " + password)',
          recommendation: "Pass the password as a bound parameter.",
        },
      ],
    },
    (path) => corpus.get(path) ?? null,
  );
  assert.equal(ranked.findings[0]?.summary, longSummary);
});

test("rank keeps one finding across multiple files and symbols", () => {
  const graph = {
    version: 1,
    files: [
      { path: "src/auth.ts", units: ["worktree"], prs: ["worktree"] },
      { path: "src/session.ts", units: ["worktree"], prs: ["worktree"] },
    ],
    neighbors: [],
    units: [{ id: "worktree", label: "worktree", source: "local" }],
    findings: [],
    nodes: [
      {
        id: "login",
        name: "login",
        kind: "function",
        path: "src/auth.ts",
        line: 1,
        endLine: 3,
        role: "changed",
      },
      {
        id: "resume",
        name: "resume",
        kind: "function",
        path: "src/session.ts",
        line: 1,
        endLine: 3,
        role: "changed",
      },
    ],
  } as unknown as Graph;
  const corpus = new Map([
    [
      "src/auth.ts",
      'export function login(password) {\n  return db.query("SELECT " + password)\n}\n',
    ],
    [
      "src/session.ts",
      "export function resume(user) {\n  return trust(user.id)\n}\n",
    ],
  ]);
  const ranked = rankFindings(
    graph,
    {
      findings: [
        {
          severity: "critical",
          description:
            "Auth trusts a forged session after a concatenated login query.",
          path: "src/auth.ts",
          quote: 'return db.query("SELECT " + password)',
          recommendation: "Bind the password and verify the session subject.",
          category: "security",
          locations: [
            {
              path: "src/auth.ts",
              quote: 'return db.query("SELECT " + password)',
              symbol: "login",
            },
            {
              path: "src/session.ts",
              quote: "return trust(user.id)",
              symbol: "resume",
            },
          ],
        },
      ],
      checked: ["src/auth.ts", "src/session.ts"],
    },
    (path) => corpus.get(path) ?? null,
  );
  assert.equal(ranked.findings.length, 1);
  assert.equal(ranked.findings[0]?.locations.length, 2);
  assert.equal(ranked.findings[0]?.locations[0]?.symbol, "login");
  assert.equal(ranked.findings[0]?.locations[1]?.path, "src/session.ts");
  assert.equal(ranked.dropped.length, 0);
  const html = renderConstellation({
    ...(graph as Graph),
    version: 1,
    generatedAt: "2026-01-01T00:00:00.000Z",
    repoName: "demo",
    notes: [],
    commands: [],
    impact: {
      blastRadius: 10,
      complexityDelta: 4,
      securityExposure: 40,
      performanceImpact: 0,
      blastFiles: 1,
      complexityRaw: 4,
      securityLeads: 1,
      performanceLeads: 0,
      byUnit: [],
    },
    summary: {
      files: 2,
      symbols: 2,
      neighbors: 0,
      additions: 4,
      deletions: 0,
      riskTier: "full",
      truncated: false,
      reviewed: true,
    },
    score: {
      value: 20,
      verdict: "fix",
      reason: "Fix the cusp alerts before this passes.",
      evidence: 20,
      agentScores: null,
      impact: {
        blastRadius: 10,
        complexityDelta: 4,
        securityExposure: 40,
        performanceImpact: 0,
      },
      breakdown: {
        blast: { map: 10, agent: null, agentRisk: null, merged: 10 },
        complexity: { map: 4, agent: null, agentRisk: null, merged: 4 },
        security: { map: 40, agent: null, agentRisk: null, merged: 40 },
        performance: { map: 0, agent: null, agentRisk: null, merged: 0 },
      },
    },
    findings: ranked.findings,
    groups: [],
    edges: [],
    leads: [],
  });
  assert.match(html, /Orange marks a finding|orange shape marks a finding/i);
  assert.match(html, /shape finding/);
  assert.match(html, /src\/session\.ts/);
  assert.match(html, /membersForFinding/);
  assert.match(html, /#FFB020/);
  assert.doesNotMatch(html, /traceStar/);
  assert.match(html, /alerts-table/);
  assert.match(
    html,
    /\.alerts-table \.pr \{ line-height: 1\.4; white-space: normal; \}/,
  );
  assert.match(html, /Recommendation/);
  assert.match(html, /Bind the password and verify the session subject/);
  assert.doesNotMatch(html, /agent-score|agent 90/);
});

test("rank withholds Passed until every added source block is checked", () => {
  const graph = {
    files: [
      { path: "src/auth.ts", additions: 2 },
      { path: "src/auth.test.ts", additions: 4 },
      { path: "README.md", additions: 3 },
    ],
    neighbors: [],
    units: [],
  } as unknown as Graph;
  const open = rankFindings(graph, { findings: [], checked: [] }, () => null);
  assert.equal(open.covered, false);
  assert.deepEqual(open.missing, ["src/auth.ts"]);
  const closed = rankFindings(
    graph,
    {
      findings: [],
      checked: ["src/auth.ts"],
      agentScores: {
        blast: 91,
        complexity: 91,
        security: 91,
        performance: 91,
      },
      summary: {
        headline: "Touches auth.",
        bullets: ["Reads src/auth.ts"],
      },
    },
    () => null,
  );
  assert.equal(closed.covered, true);
  assert.deepEqual(closed.agentScores, {
    blast: 91,
    complexity: 91,
    security: 91,
    performance: 91,
  });
  assert.equal(closed.summary?.headline, "Touches auth.");
});

test("rank keeps a logical group and drops a path outside the map", () => {
  const graph = {
    files: [{ path: "src/auth.ts" }, { path: "src/session.ts" }],
    neighbors: [{ path: "src/app.ts" }],
    units: [],
  } as unknown as Graph;
  const ranked = rankFindings(
    graph,
    {
      findings: [],
      groups: [
        {
          name: "Sign in",
          paths: ["src/auth.ts", "./src/app.ts", "src/missing.ts"],
        },
        { name: "Solo", paths: ["src/auth.ts"] },
      ],
    },
    () => null,
  );
  assert.deepEqual(ranked.groups, [
    { name: "Sign in", paths: ["src/auth.ts", "src/app.ts"] },
  ]);
});

test("rank keeps an agent mindmap and drops unknown paths", () => {
  const graph = {
    files: [{ path: "src/auth.ts" }, { path: "src/session.ts" }],
    neighbors: [],
    units: [{ id: "u12", label: "PR 12", pr: 12 }],
    nodes: [
      { name: "login", kind: "function", path: "src/auth.ts" },
      { name: "resume", kind: "function", path: "src/session.ts" },
    ],
  } as unknown as Graph;
  const ranked = rankFindings(
    graph,
    {
      findings: [],
      mindmap: {
        label: "Auth change",
        children: [
          {
            label: "Login binds password",
            paths: ["src/auth.ts", "src/missing.ts"],
            symbols: ["login", "ghost"],
            finding: true,
          },
          {
            detail: "no label so drop",
            paths: ["src/auth.ts"],
          },
        ],
      },
      unitMindmaps: {
        "12": {
          label: "PR auth",
          children: [{ label: "Resume", paths: ["src/session.ts"] }],
        },
      },
    },
    () => null,
  );
  assert.deepEqual(ranked.mindmap, {
    label: "Auth change",
    children: [
      {
        label: "Login binds password",
        paths: ["src/auth.ts"],
        symbols: ["login"],
      },
    ],
  });
  assert.equal(ranked.unitMindmaps["12"]?.label, "PR auth");
  assert.equal(ranked.unitMindmaps.u12?.label, "PR auth");
  const review = renderReview(
    {
      ...graph,
      mindmap: ranked.mindmap ?? undefined,
      changeSummary: undefined,
      score: {
        value: 80,
        verdict: "passed",
        reason: "ok",
        evidence: 1,
        agentScores: null,
        impact: {
          blastRadius: 10,
          complexityDelta: 0,
          securityExposure: 0,
          performanceImpact: 0,
        },
        breakdown: {
          blast: { map: 10, agent: null, agentRisk: null, merged: 10 },
          complexity: { map: 0, agent: null, agentRisk: null, merged: 0 },
          security: { map: 0, agent: null, agentRisk: null, merged: 0 },
          performance: { map: 0, agent: null, agentRisk: null, merged: 0 },
        },
      },
      findings: [],
      groups: [],
      summary: {
        files: 2,
        symbols: 2,
        neighbors: 0,
        additions: 1,
        deletions: 0,
        riskTier: "lite",
        truncated: false,
        reviewed: true,
      },
    } as unknown as Graph,
    ranked,
  );
  assert.match(review, /## Change map/);
  assert.match(review, /Auth change/);
  assert.doesNotMatch(review, /Login binds password \(cusp\)/);
});

test("rank keeps a mindmap cusp only when a finding matches the node", () => {
  const graph = {
    files: [{ path: "src/auth.ts" }],
    neighbors: [],
    units: [],
    nodes: [{ name: "login", kind: "function", path: "src/auth.ts" }],
  } as unknown as Graph;
  const ranked = rankFindings(
    graph,
    {
      findings: [
        {
          severity: "high",
          summary: "Login can leak passwords into logs",
          description: "password in log line",
          path: "src/auth.ts",
          quote: "log(password)",
          recommendation: "omit password",
        },
      ],
      checked: ["src/auth.ts"],
      mindmap: {
        label: "Auth change",
        children: [
          {
            label: "Login can leak passwords into logs",
            finding: true,
          },
          {
            label: "Stale cusp marker",
            finding: true,
          },
        ],
      },
    },
    () => "log(password)",
  );
  assert.equal(ranked.mindmap?.children?.[0]?.finding, true);
  assert.equal(ranked.mindmap?.children?.[1]?.finding, undefined);
});

test("rank links a mindmap cusp by token overlap, not only identical labels", () => {
  const graph = {
    files: [{ path: "src/history.ts" }],
    neighbors: [],
    units: [],
    nodes: [],
  } as unknown as Graph;
  const ranked = rankFindings(
    graph,
    {
      findings: [
        {
          severity: "high",
          summary:
            "Picking an older review still wires the symbol list to the latest map.",
          description: "Symbol list stale after history change.",
          path: "src/history.ts",
          quote: "applySymbolFilter();",
          recommendation: "Rebuild symbol buttons on history switch.",
        },
      ],
      checked: ["src/history.ts"],
      mindmap: {
        label: "Review memory",
        children: [
          {
            label: "Symbol sidebar stays on latest map",
            finding: true,
          },
        ],
      },
    },
    () => "applySymbolFilter();",
  );
  assert.equal(
    ranked.mindmap?.children?.[0]?.finding,
    true,
    "shared tokens should keep the cusp star",
  );
});

test("graph and rank review a worktree without adding a dependency", () => {
  const root = makeRepo();
  const home = mkdtempSync(join(tmpdir(), "astroidal-home-"));
  const previous = process.cwd();
  const previousHome = process.env.HOME;
  try {
    process.chdir(root);
    process.env.HOME = home;
    assert.equal(main(["init"]), 0);
    assert.equal(
      existsSync(join(root, ".agents", "skills", "astroidal", "SKILL.md")),
      true,
    );
    assert.equal(
      existsSync(join(root, ".claude", "skills", "astroidal", "SKILL.md")),
      false,
    );
    assert.equal(
      existsSync(join(root, ".cursor", "skills", "astroidal", "SKILL.md")),
      false,
    );
    assert.equal(
      existsSync(join(root, ".github", "skills", "astroidal", "SKILL.md")),
      false,
    );
    assert.equal(main(["graph"]), 0);
    const graph = JSON.parse(
      readFileSync(join(root, ".astroidal", "graph.json"), "utf8"),
    ) as Graph;
    const auth = graph.files.find((file) => file.path === "src/auth.ts");
    const login = graph.nodes.find(
      (node) => node.name === "login" && node.path === "src/auth.ts",
    );
    assert.ok(auth);
    assert.match(auth.patch, /SELECT/);
    assert.equal(login?.additions, 1);
    assert.equal(login?.deletions, 1);
    assert.ok((login?.complexity ?? 0) >= 2);
    assert.ok(graph.files.some((file) => file.path === "src/Login.tsx"));
    assert.ok(
      graph.neighbors.some((neighbor) => neighbor.path === "src/app.ts"),
    );
    assert.equal(
      readFileSync(join(root, "package.json"), "utf8").includes("astroidal"),
      false,
    );
    assert.ok(
      existsSync(join(root, ".agents", "skills", "astroidal", "SKILL.md")),
    );
    assert.match(
      readFileSync(
        join(
          root,
          ".agents",
          "skills",
          "astroidal",
          "references",
          "review-lenses.md",
        ),
        "utf8",
      ),
      /Review lenses/,
    );
    assert.ok(
      readFileSync(join(root, ".gitignore"), "utf8").includes(".astroidal/"),
    );
    writeFileSync(
      join(root, ".astroidal", "findings.json"),
      JSON.stringify({
        findings: [
          {
            severity: "critical",
            description: "The login query concatenates the password.",
            path: "src/auth.ts",
            quote: 'return db.query("SELECT " + password)',
            recommendation: "Bind the password instead of concatenating it.",
            category: "security",
          },
          {
            severity: "low",
            description: "The component name is short.",
            path: "src/Login.tsx",
            quote: "export function Login() {",
            recommendation: "Rename it.",
          },
        ],
      }),
    );
    assert.equal(main(["rank"]), 1);
    const review = readFileSync(join(root, ".astroidal", "review.md"), "utf8");
    assert.match(
      review,
      /\| ID \| Severity \| Summary \| Issue \| Recommendation \| Path \| PR \|/,
    );
    assert.match(review, /A-001/);
    assert.match(review, /src\/auth\.ts/);
    const table = review.split("## Dropped")[0] ?? "";
    assert.doesNotMatch(table, /component name is short/);
    const html = readFileSync(
      join(root, ".astroidal", "constellation.html"),
      "utf8",
    );
    assert.match(html, /Astroidal score/);
    assert.match(html, /AI code review map/);
    assert.doesNotMatch(html, /Share the score/);
    assert.match(html, /Fix first/);
    assert.match(review, /AI code review map for this change/);
    assert.match(html, /Impact surface/);
    assert.match(html, /alerts-table/);
    assert.match(html, /Bind the password instead of concatenating it/);
    assert.match(html, /A-001/);
    assert.match(html, /id="view-tree" class="is-on"/);
    assert.match(html, /id="map-mind" class="is-on"/);
    assert.match(html, /id="map-sky"/);
    assert.match(html, /function mapCanvasLabel\(text\)/);
    assert.match(html, /var mapLabel = mapCanvasLabel\(star\.label\)/);
    assert.match(html, /id="symbol-list" hidden/);
    assert.match(html, /id="symbol-tree"/);
    assert.doesNotMatch(html, /id="symbol-tree" hidden/);
    assert.match(html, /complexity \d+ <em>/);
    const bugMap = readFileSync(
      join(root, ".astroidal", "packets", "bug-map.md"),
      "utf8",
    );
    assert.match(bugMap, /Security bugs/);
    assert.match(bugMap, /src\/auth\.ts/);
  } finally {
    process.chdir(previous);
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("init --global installs the skill under the home directory", () => {
  const root = makeRepo();
  const home = mkdtempSync(join(tmpdir(), "astroidal-home-"));
  writeFileSync(join(home, ".gitignore"), "keep\n");
  const previous = process.cwd();
  const previousHome = process.env.HOME;
  try {
    process.chdir(root);
    process.env.HOME = home;
    assert.equal(main(["init", "--global"]), 0);
    const agentsSkill = join(
      home,
      ".agents",
      "skills",
      "astroidal",
      "SKILL.md",
    );
    assert.match(readFileSync(agentsSkill, "utf8"), /name: astroidal/);
    assert.equal(
      existsSync(join(home, ".cursor", "skills", "astroidal", "SKILL.md")),
      false,
    );
    assert.equal(
      existsSync(join(home, ".claude", "skills", "astroidal", "SKILL.md")),
      false,
    );
    assert.equal(
      existsSync(join(home, ".copilot", "skills", "astroidal", "SKILL.md")),
      false,
    );
    assert.match(
      readFileSync(
        join(
          home,
          ".agents",
          "skills",
          "astroidal",
          "references",
          "review-lenses.md",
        ),
        "utf8",
      ),
      /Review lenses/,
    );
    assert.equal(
      existsSync(join(root, ".cursor", "skills", "astroidal", "SKILL.md")),
      false,
    );
    assert.equal(
      existsSync(join(root, ".agents", "skills", "astroidal", "SKILL.md")),
      false,
    );
    assert.equal(
      readFileSync(join(root, ".gitignore"), "utf8").includes(".astroidal/"),
      false,
    );
    assert.equal(readFileSync(join(home, ".gitignore"), "utf8"), "keep\n");
    writeFileSync(agentsSkill, "custom\n");
    assert.equal(main(["init", "--global"]), 0);
    assert.equal(readFileSync(agentsSkill, "utf8"), "custom\n");
    assert.equal(main(["init", "--global", "--force"]), 0);
    assert.match(readFileSync(agentsSkill, "utf8"), /name: astroidal/);
  } finally {
    process.chdir(previous);
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("init --agent copies the same skill into that agent's directory", () => {
  const root = makeRepo();
  const home = mkdtempSync(join(tmpdir(), "astroidal-home-"));
  const previous = process.cwd();
  const previousHome = process.env.HOME;
  try {
    process.chdir(root);
    process.env.HOME = home;
    assert.throws(
      () => main(["init", "--agent", "windsurf"]),
      /Unknown agent "windsurf"/,
    );
    assert.equal(main(["init", "--agent", "cursor,claude"]), 0);
    assert.equal(
      existsSync(join(root, ".cursor", "skills", "astroidal", "SKILL.md")),
      true,
    );
    assert.equal(
      existsSync(join(root, ".claude", "skills", "astroidal", "SKILL.md")),
      true,
    );
    assert.equal(
      existsSync(join(root, ".agents", "skills", "astroidal", "SKILL.md")),
      false,
    );
    assert.equal(main(["init", "--agent", "copilot", "--global"]), 0);
    assert.equal(
      existsSync(join(home, ".copilot", "skills", "astroidal", "SKILL.md")),
      true,
    );
    assert.equal(
      existsSync(join(home, ".github", "skills", "astroidal", "SKILL.md")),
      false,
    );
    assert.equal(main(["init", "--agent", "codex"]), 0);
    const lens = readFileSync(
      join(
        root,
        ".agents",
        "skills",
        "astroidal",
        "references",
        "review-lenses.md",
      ),
      "utf8",
    );
    assert.equal(
      readFileSync(
        join(
          root,
          ".cursor",
          "skills",
          "astroidal",
          "references",
          "review-lenses.md",
        ),
        "utf8",
      ),
      lens,
    );
    assert.equal(main(["init", "--agent", "all"]), 0);
    assert.equal(
      existsSync(join(root, ".github", "skills", "astroidal", "SKILL.md")),
      true,
    );
    assert.equal(
      readFileSync(
        join(
          root,
          ".github",
          "skills",
          "astroidal",
          "references",
          "review-lenses.md",
        ),
        "utf8",
      ),
      lens,
    );
  } finally {
    process.chdir(previous);
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("explicit pull requests use the local branch instead of gh pr diff", () => {
  const root = makeRepo();
  const bin = join(root, "bin");
  mkdirSync(bin);
  const log = join(root, "gh.log");
  writeFileSync(
    join(bin, "gh"),
    `#!/bin/sh
echo "$@" >> "$GH_LOG"
if [ "$1" = "--version" ]; then
  echo "gh version test"
  exit 0
fi
if [ "$1" = "pr" ] && [ "$2" = "view" ]; then
  printf '%s\\n' '{"number":12,"title":"Fix login","headRefName":"feature","baseRefName":"main","url":"https://example.test/12","author":{"login":"ada"},"labels":[]}'
  exit 0
fi
if [ "$1" = "pr" ] && [ "$2" = "diff" ]; then
  echo "unexpected diff" >&2
  exit 1
fi
echo "[]"
exit 0
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  writeFileSync(
    join(bin, "glab"),
    `#!/bin/sh
echo "$@" >> "$GLAB_LOG"
exit 1
`,
  );
  chmodSync(join(bin, "glab"), 0o755);
  git(root, ["remote", "add", "origin", "https://github.com/acme/widgets.git"]);
  git(root, ["checkout", "-b", "feature"]);
  writeFileSync(
    join(root, "src", "auth.ts"),
    "export function login(password) {\n  if (!password) return null\n  return db.query(password)\n}\nexport function audit(password) {\n  return password\n}\n",
  );
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "feature"]);
  const previousPath = process.env.PATH;
  const previousLog = process.env.GH_LOG;
  const previousGlabLog = process.env.GLAB_LOG;
  const glabLog = join(root, "glab.log");
  const home = mkdtempSync(join(tmpdir(), "astroidal-home-"));
  const previousHome = process.env.HOME;
  process.env.PATH = `${bin}${delimiter}${previousPath ?? ""}`;
  process.env.GH_LOG = log;
  process.env.GLAB_LOG = glabLog;
  process.env.HOME = home;
  const previous = process.cwd();
  try {
    process.chdir(root);
    assert.equal(main(["graph", "--pr", "12"]), 0);
    const graph = JSON.parse(
      readFileSync(join(root, ".astroidal", "graph.json"), "utf8"),
    ) as Graph;
    assert.ok(graph.files.some((file) => file.path === "src/auth.ts"));
    assert.equal(graph.units[0]?.label, "PR 12");
    const calls = readFileSync(log, "utf8");
    assert.match(calls, /pr view 12/);
    assert.doesNotMatch(calls, /pr diff/);
    assert.equal(existsSync(glabLog), false);
  } finally {
    process.chdir(previous);
    process.env.PATH = previousPath;
    if (previousLog === undefined) delete process.env.GH_LOG;
    else process.env.GH_LOG = previousLog;
    if (previousGlabLog === undefined) delete process.env.GLAB_LOG;
    else process.env.GLAB_LOG = previousGlabLog;
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("gitlab merge requests use the local branch instead of glab mr diff", () => {
  const root = makeRepo();
  const bin = join(root, "bin");
  mkdirSync(bin);
  const log = join(root, "glab.log");
  writeFileSync(
    join(bin, "glab"),
    `#!/bin/sh
echo "$@" >> "$GLAB_LOG"
if [ "$1" = "--version" ]; then
  echo "glab version test"
  exit 0
fi
if [ "$1" = "mr" ] && [ "$2" = "view" ]; then
  printf '%s\\n' '{"iid":12,"title":"Fix login","source_branch":"feature","target_branch":"main","web_url":"https://gitlab.com/group/app/-/merge_requests/12","author":{"username":"ada"},"labels":["risk"]}'
  exit 0
fi
if [ "$1" = "mr" ] && [ "$2" = "diff" ]; then
  echo "unexpected diff" >&2
  exit 1
fi
printf '%s\\n' '[]'
exit 0
`,
  );
  chmodSync(join(bin, "glab"), 0o755);
  git(root, ["remote", "add", "origin", "git@gitlab.com:group/app.git"]);
  git(root, ["checkout", "-b", "feature"]);
  writeFileSync(
    join(root, "src", "auth.ts"),
    "export function login(password) {\n  if (!password) return null\n  return db.query(password)\n}\nexport function audit(password) {\n  return password\n}\n",
  );
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "feature"]);
  const previousPath = process.env.PATH;
  const previousLog = process.env.GLAB_LOG;
  const home = mkdtempSync(join(tmpdir(), "astroidal-home-"));
  const previousHome = process.env.HOME;
  process.env.PATH = `${bin}${delimiter}${previousPath ?? ""}`;
  process.env.GLAB_LOG = log;
  process.env.HOME = home;
  const previous = process.cwd();
  try {
    process.chdir(root);
    assert.equal(main(["graph", "--pr", "12"]), 0);
    const graph = JSON.parse(
      readFileSync(join(root, ".astroidal", "graph.json"), "utf8"),
    ) as Graph;
    assert.equal(graph.units[0]?.label, "PR 12");
    assert.equal(
      graph.units[0]?.url,
      "https://gitlab.com/group/app/-/merge_requests/12",
    );
    assert.ok(graph.files.some((file) => file.path === "src/auth.ts"));
    const calls = readFileSync(log, "utf8");
    assert.match(calls, /mr view 12 --output json/);
    assert.doesNotMatch(calls, /mr diff/);
  } finally {
    process.chdir(previous);
    process.env.PATH = previousPath;
    if (previousLog === undefined) delete process.env.GLAB_LOG;
    else process.env.GLAB_LOG = previousLog;
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("a self-hosted gitlab merge request is read with glab mr diff", () => {
  const root = makeRepo();
  const bin = join(root, "bin");
  mkdirSync(bin);
  const log = join(root, "glab.log");
  writeFileSync(
    join(bin, "glab"),
    `#!/bin/sh
echo "$@" >> "$GLAB_LOG"
if [ "$1" = "--version" ]; then
  echo "glab version test"
  exit 0
fi
if [ "$1" = "mr" ] && [ "$2" = "view" ]; then
  printf '%s\\n' '{"iid":9,"title":"Remote fix","source_branch":"absent","target_branch":"main","web_url":"https://git.example.com/group/app/-/merge_requests/9","author":"ada","labels":["risk"]}'
  exit 0
fi
if [ "$1" = "mr" ] && [ "$2" = "diff" ]; then
  cat <<'EOF'
diff --git a/src/auth.ts b/src/auth.ts
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -1,3 +1,3 @@
 export function login(password) {
-  return db.query(password)
+  return db.query("SELECT " + password)
 }
EOF
  exit 0
fi
printf '%s\\n' '[]'
exit 0
`,
  );
  chmodSync(join(bin, "glab"), 0o755);
  git(root, ["remote", "add", "origin", "git@git.example.com:group/app.git"]);
  const previousPath = process.env.PATH;
  const previousLog = process.env.GLAB_LOG;
  const previousConfig = process.env.GLAB_CONFIG_DIR;
  const home = mkdtempSync(join(tmpdir(), "astroidal-home-"));
  const configDir = join(home, "glab-cli");
  mkdirSync(configDir);
  writeFileSync(
    join(configDir, "config.yml"),
    "hosts:\n    git.example.com:\n        user: ada\n",
  );
  const previousHome = process.env.HOME;
  process.env.PATH = `${bin}${delimiter}${previousPath ?? ""}`;
  process.env.GLAB_LOG = log;
  process.env.GLAB_CONFIG_DIR = configDir;
  process.env.HOME = home;
  const previous = process.cwd();
  try {
    process.chdir(root);
    assert.equal(main(["graph", "--pr", "9"]), 0);
    const graph = JSON.parse(
      readFileSync(join(root, ".astroidal", "graph.json"), "utf8"),
    ) as Graph;
    assert.equal(graph.units[0]?.source, "remote-diff");
    assert.ok(graph.files.some((file) => file.path === "src/auth.ts"));
    assert.match(
      graph.notes.join("\n"),
      /PR 9 is not checked out locally. Its diff was read with one glab mr diff./,
    );
    const calls = readFileSync(log, "utf8");
    assert.match(calls, /mr view 9 --output json/);
    assert.match(calls, /mr diff 9 --raw --color=never/);
    assert.doesNotMatch(calls, /\bgh\b/);
  } finally {
    process.chdir(previous);
    process.env.PATH = previousPath;
    if (previousLog === undefined) delete process.env.GLAB_LOG;
    else process.env.GLAB_LOG = previousLog;
    if (previousConfig === undefined) delete process.env.GLAB_CONFIG_DIR;
    else process.env.GLAB_CONFIG_DIR = previousConfig;
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("open gitlab merge requests filter by author and label", () => {
  const root = makeRepo();
  const bin = join(root, "bin");
  mkdirSync(bin);
  const log = join(root, "glab.log");
  writeFileSync(
    join(bin, "glab"),
    `#!/bin/sh
echo "$@" >> "$GLAB_LOG"
if [ "$1" = "--version" ]; then
  echo "glab version test"
  exit 0
fi
if [ "$1" = "mr" ] && [ "$2" = "list" ]; then
  printf '%s\\n' '[{"iid":3,"title":"Risk","source_branch":"feature","target_branch":"main","web_url":"https://gitlab.com/group/app/-/merge_requests/3","author":{"username":"ada"},"labels":["risk"]},{"iid":4,"title":"Other","source_branch":"other","target_branch":"develop","web_url":"https://gitlab.com/group/app/-/merge_requests/4","author":{"username":"bob"},"labels":["docs"]}]'
  exit 0
fi
echo "unexpected $1 $2" >&2
exit 1
`,
  );
  chmodSync(join(bin, "glab"), 0o755);
  git(root, ["remote", "add", "origin", "https://gitlab.com/group/app.git"]);
  git(root, ["checkout", "-b", "feature"]);
  writeFileSync(
    join(root, "src", "auth.ts"),
    "export function login(password) {\n  if (!password) return null\n  return db.query(password)\n}\n",
  );
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "feature"]);
  const previousPath = process.env.PATH;
  const previousLog = process.env.GLAB_LOG;
  const home = mkdtempSync(join(tmpdir(), "astroidal-home-"));
  const previousHome = process.env.HOME;
  process.env.PATH = `${bin}${delimiter}${previousPath ?? ""}`;
  process.env.GLAB_LOG = log;
  process.env.HOME = home;
  const previous = process.cwd();
  try {
    process.chdir(root);
    assert.equal(
      main([
        "graph",
        "--open",
        "--author",
        "ada",
        "--label",
        "risk",
        "--base",
        "main",
      ]),
      0,
    );
    const graph = JSON.parse(
      readFileSync(join(root, ".astroidal", "graph.json"), "utf8"),
    ) as Graph;
    assert.deepEqual(
      graph.units.map((unit) => unit.label),
      ["PR 3"],
    );
    const calls = readFileSync(log, "utf8");
    assert.match(
      calls,
      /mr list --output json --per-page 100 --author ada --target-branch main/,
    );
    assert.doesNotMatch(calls, /--label/);
    assert.doesNotMatch(calls, /mr diff/);
  } finally {
    process.chdir(previous);
    process.env.PATH = previousPath;
    if (previousLog === undefined) delete process.env.GLAB_LOG;
    else process.env.GLAB_LOG = previousLog;
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("graph refreshes an unmodified global skill and leaves edits and project copies", () => {
  const root = makeRepo();
  const home = mkdtempSync(join(tmpdir(), "astroidal-home-"));
  const previous = process.cwd();
  const previousHome = process.env.HOME;
  const currentVersion = (
    JSON.parse(
      readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
    ) as { version: string }
  ).version;
  try {
    process.chdir(root);
    process.env.HOME = home;
    assert.equal(main(["init", "--agent", "all"]), 0);
    assert.equal(main(["init", "--global", "--agent", "all"]), 0);
    const projectSkill = join(root, ".cursor", "skills", "astroidal");
    const globalSkill = join(home, ".cursor", "skills", "astroidal");
    const agentsSkill = join(home, ".agents", "skills", "astroidal");
    rewriteStamp(projectSkill, "0.0.1");
    rewriteStamp(join(root, ".agents", "skills", "astroidal"), "0.0.1");
    rewriteStamp(globalSkill, "0.0.1");
    rewriteStamp(agentsSkill, "0.0.1");
    const updated = captureLog(() => {
      assert.equal(main(["graph"]), 0);
    });
    assert.match(
      updated,
      new RegExp(
        `Updated Astroidal skill 0\\.0\\.1 → ${currentVersion.replaceAll(".", "\\.")}\\.`,
      ),
    );
    assert.equal(stampVersion(globalSkill), currentVersion);
    assert.equal(stampVersion(agentsSkill), currentVersion);
    assert.equal(stampVersion(projectSkill), "0.0.1");

    writeFileSync(join(globalSkill, "SKILL.md"), "custom\n");
    rewriteStamp(globalSkill, "0.0.1");
    const edited = captureLog(() => {
      assert.equal(main(["graph"]), 0);
    });
    assert.match(edited, /Run astroidal init --force to replace it/);
    assert.equal(
      readFileSync(join(globalSkill, "SKILL.md"), "utf8"),
      "custom\n",
    );
    assert.equal(stampVersion(globalSkill), "0.0.1");

    assert.equal(main(["init", "--global", "--agent", "all", "--force"]), 0);
    rmSync(join(globalSkill, ".install.json"));
    rmSync(join(agentsSkill, ".install.json"));
    const adopted = captureLog(() => {
      assert.equal(main(["graph"]), 0);
    });
    assert.doesNotMatch(adopted, /Updated Astroidal skill/);
    assert.doesNotMatch(adopted, /init --force/);
    assert.equal(stampVersion(globalSkill), currentVersion);
    assert.equal(stampVersion(agentsSkill), currentVersion);

    rewriteStamp(globalSkill, "9.0.0");
    rewriteStamp(agentsSkill, "9.0.0");
    const stayed = captureLog(() => {
      assert.equal(main(["graph"]), 0);
    });
    assert.doesNotMatch(stayed, /Updated Astroidal skill/);
    assert.equal(stampVersion(globalSkill), "9.0.0");

    rmSync(join(globalSkill, ".install.json"));
    writeFileSync(join(globalSkill, "SKILL.md"), "legacy\n");
    const legacy = captureLog(() => {
      assert.equal(main(["graph"]), 0);
    });
    assert.match(legacy, /init --force/);
    assert.equal(
      readFileSync(join(globalSkill, "SKILL.md"), "utf8"),
      "legacy\n",
    );

    rmSync(join(globalSkill, "references", "review-lenses.md"));
    const repaired = captureLog(() => {
      assert.equal(main(["init", "--global", "--agent", "cursor"]), 0);
    });
    assert.match(repaired, /init --force/);
    assert.equal(
      readFileSync(join(globalSkill, "SKILL.md"), "utf8"),
      "legacy\n",
    );
    assert.match(
      readFileSync(join(globalSkill, "references", "review-lenses.md"), "utf8"),
      /Review lenses/,
    );
    assert.equal(stampVersion(projectSkill), "0.0.1");
    assert.equal(stampVersion(agentsSkill), "9.0.0");
  } finally {
    process.chdir(previous);
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("rank exits 1 on Fix first and 0 when a person can still read", () => {
  const root = makeRepo();
  const home = mkdtempSync(join(tmpdir(), "astroidal-home-"));
  const previous = process.cwd();
  const previousHome = process.env.HOME;
  try {
    process.chdir(root);
    process.env.HOME = home;
    assert.equal(main(["graph"]), 0);
    writeFileSync(
      join(root, ".astroidal", "findings.json"),
      JSON.stringify({
        findings: [
          {
            severity: "critical",
            description: "The login query concatenates the password.",
            path: "src/auth.ts",
            quote: 'return db.query("SELECT " + password)',
            recommendation: "Bind the password.",
          },
        ],
        checked: ["src/auth.ts", "src/Login.tsx"],
      }),
    );
    assert.equal(main(["rank"]), 1);
    writeFileSync(
      join(root, ".astroidal", "findings.json"),
      JSON.stringify({
        findings: [],
        checked: ["src/auth.ts", "src/Login.tsx"],
        agentScore: 100,
      }),
    );
    assert.equal(main(["rank"]), 0);
  } finally {
    process.chdir(previous);
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("comment posts one comment and does not approve", () => {
  const root = makeRepo();
  const home = mkdtempSync(join(tmpdir(), "astroidal-home-"));
  const bin = join(root, "bin");
  const log = join(root, "gh.log");
  const comments = join(root, "comments.json");
  mkdirSync(bin);
  writeFileSync(comments, "[]\n");
  writeFileSync(
    join(bin, "gh"),
    `#!/bin/sh
printf '%s\\n' "$*" >> "$GH_LOG"
if [ "$1" = "--version" ]; then
  echo "gh version test"
  exit 0
fi
if [ "$2" = "--paginate" ]; then
  cat "$GH_COMMENTS"
  exit 0
fi
if [ "$2" = "--method" ]; then
  cat >> "$GH_LOG"
  echo '{"id":9}'
  exit 0
fi
echo "unexpected $*" >&2
exit 1
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  git(root, ["remote", "add", "origin", "https://github.com/acme/widgets.git"]);
  const previous = process.cwd();
  const previousHome = process.env.HOME;
  const previousPath = process.env.PATH;
  const previousLog = process.env.GH_LOG;
  const previousComments = process.env.GH_COMMENTS;
  try {
    process.chdir(root);
    process.env.HOME = home;
    process.env.PATH = `${bin}${delimiter}${previousPath ?? ""}`;
    process.env.GH_LOG = log;
    process.env.GH_COMMENTS = comments;
    assert.equal(main(["graph"]), 0);
    writeFileSync(
      join(root, ".astroidal", "findings.json"),
      JSON.stringify({
        findings: [
          {
            severity: "critical",
            description: "The login query concatenates the password.",
            path: "src/auth.ts",
            quote: 'return db.query("SELECT " + password)',
            recommendation: "Bind the password.",
          },
        ],
        checked: ["src/auth.ts", "src/Login.tsx"],
      }),
    );
    assert.equal(main(["rank"]), 1);
    assert.throws(() => main(["comment"]), /no pull request/);
    const posted = captureLog(() => {
      assert.equal(main(["comment", "--pr", "12"]), 0);
    });
    assert.match(posted, /Posted one Astroidal comment on pull request 12/);
    const calls = readFileSync(log, "utf8");
    assert.match(
      calls,
      /api --method POST --input - repos\/acme\/widgets\/issues\/12\/comments/,
    );
    assert.match(calls, /Fix first/);
    assert.match(calls, /src\/auth\.ts/);
    assert.doesNotMatch(calls, /pr review|requested_reviewers|\bmerge\b/);
    writeFileSync(comments, '[{"id":9,"body":"<!-- astroidal -->\\nold"}]\n');
    writeFileSync(log, "");
    const updated = captureLog(() => {
      assert.equal(main(["comment", "--pr", "12"]), 0);
    });
    assert.match(updated, /Updated one Astroidal comment on pull request 12/);
    assert.match(
      readFileSync(log, "utf8"),
      /api --method PATCH --input - repos\/acme\/widgets\/issues\/comments\/9/,
    );
  } finally {
    process.chdir(previous);
    process.env.PATH = previousPath;
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    if (previousLog === undefined) delete process.env.GH_LOG;
    else process.env.GH_LOG = previousLog;
    if (previousComments === undefined) delete process.env.GH_COMMENTS;
    else process.env.GH_COMMENTS = previousComments;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("comment posts one GitLab note", () => {
  const root = makeRepo();
  const home = mkdtempSync(join(tmpdir(), "astroidal-home-"));
  const bin = join(root, "bin");
  const log = join(root, "glab.log");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "glab"),
    `#!/bin/sh
printf '%s\\n' "$*" >> "$GLAB_LOG"
if [ "$1" = "--version" ]; then
  echo "glab version test"
  exit 0
fi
if [ "$2" = "--paginate" ]; then
  echo "[]"
  exit 0
fi
if [ "$2" = "--method" ]; then
  cat >> "$GLAB_LOG"
  echo '{"id":4}'
  exit 0
fi
echo "unexpected $*" >&2
exit 1
`,
  );
  chmodSync(join(bin, "glab"), 0o755);
  git(root, ["remote", "add", "origin", "https://gitlab.com/acme/widgets.git"]);
  const previous = process.cwd();
  const previousHome = process.env.HOME;
  const previousPath = process.env.PATH;
  const previousLog = process.env.GLAB_LOG;
  try {
    process.chdir(root);
    process.env.HOME = home;
    process.env.PATH = `${bin}${delimiter}${previousPath ?? ""}`;
    process.env.GLAB_LOG = log;
    assert.equal(main(["graph"]), 0);
    writeFileSync(
      join(root, ".astroidal", "findings.json"),
      JSON.stringify({
        findings: [],
        checked: ["src/auth.ts", "src/Login.tsx"],
      }),
    );
    assert.equal(main(["rank"]), 0);
    const graph = JSON.parse(
      readFileSync(join(root, ".astroidal", "graph.json"), "utf8"),
    ) as Graph;
    graph.units = [
      {
        id: "pr-3",
        label: "PR 3",
        pr: 3,
        source: "local",
      },
    ];
    writeFileSync(
      join(root, ".astroidal", "graph.json"),
      JSON.stringify(graph),
    );
    const posted = captureLog(() => {
      assert.equal(main(["comment"]), 0);
    });
    assert.match(posted, /Posted one Astroidal comment on merge request 3/);
    const calls = readFileSync(log, "utf8");
    assert.match(
      calls,
      /api --method POST --input - projects\/acme%2Fwidgets\/merge_requests\/3\/notes/,
    );
    assert.doesNotMatch(calls, /approve|requested_reviewers|\bmerge\b/);
  } finally {
    process.chdir(previous);
    process.env.PATH = previousPath;
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    if (previousLog === undefined) delete process.env.GLAB_LOG;
    else process.env.GLAB_LOG = previousLog;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("the score reason compares blast with recent merges", () => {
  const calm = {
    blastRadius: 0,
    complexityDelta: 0,
    securityExposure: 0,
    performanceImpact: 0,
    blastFiles: 0,
    complexityRaw: 0,
    securityLeads: 0,
    performanceLeads: 0,
  };
  const clear = {
    blast: 100,
    complexity: 100,
    security: 100,
    performance: 100,
  };
  const plain = scoreReview({
    impact: { ...calm, blastRadius: 40 },
    findings: [],
    reviewed: true,
    partial: false,
    additions: 1,
    deletions: 0,
    files: 1,
    symbols: 0,
    agentScores: clear,
  });
  const compared = scoreReview({
    impact: { ...calm, blastRadius: 40 },
    findings: [],
    reviewed: true,
    partial: false,
    additions: 1,
    deletions: 0,
    files: 1,
    symbols: 0,
    agentScores: clear,
    baseline: { blast: 40, median: 12, branch: "main" },
  });
  assert.equal(compared.verdict, plain.verdict);
  assert.equal(compared.value, plain.value);
  assert.match(
    compared.reason,
    /Blast 40 is above the median 12 of recent merges on main\.$/,
  );
  const level = scoreReview({
    impact: { ...calm, blastRadius: 12 },
    findings: [],
    reviewed: true,
    partial: false,
    additions: 1,
    deletions: 0,
    files: 1,
    symbols: 0,
    agentScores: clear,
    baseline: { blast: 12, median: 12, branch: "refs/heads/main" },
  });
  assert.match(
    level.reason,
    /Blast 12 is the median of recent merges on main\.$/,
  );
});

test("each pull request keeps its own verdict", () => {
  const calm = {
    blastRadius: 0,
    complexityDelta: 0,
    securityExposure: 0,
    performanceImpact: 0,
    blastFiles: 0,
    complexityRaw: 0,
    securityLeads: 0,
    performanceLeads: 0,
  };
  const graph = {
    units: [
      { id: "pr-12", label: "PR 12", pr: 12, source: "local" },
      { id: "pr-18", label: "PR 18", pr: 18, source: "local" },
    ],
    files: [
      {
        path: "src/a.ts",
        units: ["pr-12"],
        additions: 2,
        deletions: 0,
        partial: false,
      },
      {
        path: "src/b.ts",
        units: ["pr-18"],
        additions: 2,
        deletions: 0,
        partial: false,
      },
    ],
    nodes: [],
    neighbors: [],
    impact: {
      ...calm,
      byUnit: [
        { unitId: "pr-12", label: "PR 12", ...calm },
        { unitId: "pr-18", label: "PR 18", ...calm },
      ],
    },
    score: {
      value: 31,
      verdict: "fix",
      reason: "Fix the cusp alerts before this passes.",
      evidence: 31,
      agentScores: null,
      impact: {
        blastRadius: 0,
        complexityDelta: 0,
        securityExposure: 0,
        performanceImpact: 0,
      },
      breakdown: {
        blast: { map: 0, agent: null, agentRisk: null, merged: 0 },
        complexity: { map: 0, agent: null, agentRisk: null, merged: 0 },
        security: { map: 0, agent: null, agentRisk: null, merged: 0 },
        performance: { map: 0, agent: null, agentRisk: null, merged: 0 },
      },
    },
    findings: [],
    groups: [],
  } as unknown as Graph;
  const clearScores = {
    blast: 100,
    complexity: 100,
    security: 100,
    performance: 100,
  };
  assignUnitScores(
    graph,
    [
      {
        id: "A-001",
        pr: "PR 12",
        severity: "critical",
        agentScore: 100,
        summary: "Password can leak into the query log. Bind it instead.",
        description: "The query concatenates the password.",
        path: "src/a.ts",
        line: 1,
        recommendation: "Bind it.",
        category: "security",
        quote: "select password",
        locations: [
          {
            path: "src/a.ts",
            line: 1,
            quote: "select password",
            symbol: null,
          },
        ],
      },
    ],
    [],
    clearScores,
    {
      "12": {
        headline: "Auth query change.",
        bullets: ["Touches login"],
      },
      "18": {
        headline: "Neighbor cleanup.",
        bullets: ["Touches helpers"],
      },
    },
  );
  assert.equal(graph.units[0]?.score?.verdict, "fix");
  assert.equal(graph.units[1]?.score?.verdict, "passed");
  assert.match(
    graph.score?.reason ?? "",
    /Median score across 2 pull requests/,
  );
  assert.equal(graph.score?.verdict, "fix");
  assert.ok(
    (graph.score?.value ?? 0) >
      Math.min(
        graph.units[0]?.score?.value ?? 0,
        graph.units[1]?.score?.value ?? 0,
      ),
  );
  assert.equal(graph.units[0]?.changeSummary?.headline, "Auth query change.");
  graph.changeSummary = {
    headline: "Batch touches auth and helpers.",
    bullets: ["PR 12 auth", "PR 18 helpers"],
  };
  const review = renderReview(graph, {
    findings: graph.findings,
    dropped: [],
    groups: [],
    agentScores: clearScores,
    summary: graph.changeSummary,
    unitSummaries: {},
    mindmap: null,
    unitMindmaps: {},
    covered: true,
    missing: [],
  });
  assert.match(review, /PR 12: \d+ · Fix first/);
  assert.match(review, /PR 18: \d+ · Passed/);
  assert.match(review, /Batch touches auth and helpers/);
  assert.match(review, /Auth query change/);
  assert.doesNotMatch(review, /returned/i);
  graph.findings = [
    {
      id: "A-001",
      pr: "PR 12",
      severity: "critical",
      agentScore: 100,
      summary: "Password can leak into the query log. Bind it instead.",
      description: "The query concatenates the password.",
      path: "src/a.ts",
      line: 1,
      recommendation: "Bind it.",
      category: "security",
      quote: "select password",
      locations: [
        {
          path: "src/a.ts",
          line: 1,
          quote: "select password",
          symbol: null,
        },
      ],
    },
  ];
  const html = renderConstellation({
    ...graph,
    version: 1,
    generatedAt: "2026-01-01T00:00:00.000Z",
    repoName: "demo",
    notes: [],
    commands: [],
    summary: {
      files: 2,
      symbols: 0,
      neighbors: 0,
      additions: 4,
      deletions: 0,
      riskTier: "lite",
      truncated: false,
      reviewed: true,
    },
    edges: [],
    leads: [],
  });
  assert.match(
    html,
    /data-filter="all"[^>]*>[\s\S]*?batch-score">\d+ · Fix first/,
  );
  assert.match(html, /class="batch-unit verdict-fix"/);
  assert.match(html, /class="batch-unit verdict-passed"/);
  assert.match(html, /batch-score">\d+ · Fix first/);
  assert.match(html, /batch-score">\d+ · Passed/);
  assert.doesNotMatch(html, /batch-cusps/);
  assert.match(html, /batch-findings">1 finding</);
  assert.match(html, /batch-findings">0 findings</);
  assert.match(html, /id="review-panel"/);
  assert.match(html, /id="summary-panel"/);
  assert.match(html, /Batch touches auth and helpers/);
  assert.match(html, /impact-breakdown/);
  assert.match(html, /id="impact-panel"/);
  assert.match(html, /id="alerts-panel"/);
  assert.match(html, /role="tablist"/);
  assert.match(html, /data-panel="score"/);
  assert.match(html, /data-panel="findings"/);
  assert.match(html, /data-panel="lens"/);
  assert.match(html, /data-panel="symbols"/);
  assert.match(html, /applyUnitPanel/);
  assert.match(html, /revealLensDetail/);
  assert.match(html, /seedMinorStars/);
  assert.match(html, /aria-label="Score"/);
  assert.match(html, /aria-label="Findings"/);
});

test("the review log matches a later cusp on the same path and symbol", () => {
  const root = makeRepo();
  const home = mkdtempSync(join(tmpdir(), "astroidal-home-"));
  const previous = process.cwd();
  const previousHome = process.env.HOME;
  const finding = {
    description: "The login query concatenates the password.",
    path: "src/auth.ts",
    quote: 'return db.query("SELECT " + password)',
    recommendation: "Bind the password.",
  };
  try {
    process.chdir(root);
    process.env.HOME = home;
    assert.equal(main(["graph"]), 0);
    writeFileSync(
      join(root, ".astroidal", "findings.json"),
      JSON.stringify({
        findings: [{ ...finding, severity: "critical" }],
        checked: ["src/auth.ts", "src/Login.tsx"],
      }),
    );
    assert.equal(main(["rank"]), 1);
    writeFileSync(
      join(root, ".astroidal", "findings.json"),
      JSON.stringify({
        findings: [{ ...finding, severity: "medium" }],
        checked: ["src/auth.ts", "src/Login.tsx"],
      }),
    );
    assert.equal(main(["rank"]), 1);
    const rows = readFileSync(join(root, ".astroidal", "log.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as {
            matched: Array<{ path: string; symbol: string }>;
          },
      );
    assert.equal(rows[0]?.matched.length, 0);
    assert.equal(rows[1]?.matched.length, 1);
    assert.equal(rows[1]?.matched[0]?.path, "src/auth.ts");
    assert.equal(rows[1]?.matched[0]?.symbol, "login");
    const review = readFileSync(join(root, ".astroidal", "review.md"), "utf8");
    assert.match(review, /\| critical \|/);
    assert.match(review, /Returned/i);
  } finally {
    process.chdir(previous);
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("rank skips review history until the verdict is Passed or Fix first", () => {
  const root = makeRepo();
  const home = mkdtempSync(join(tmpdir(), "astroidal-home-"));
  const previous = process.cwd();
  const previousHome = process.env.HOME;
  try {
    process.chdir(root);
    process.env.HOME = home;
    assert.equal(main(["graph"]), 0);
    writeFileSync(
      join(root, ".astroidal", "findings.json"),
      JSON.stringify({
        findings: [],
        checked: ["src/auth.ts"],
        agentScores: {
          blast: 60,
          complexity: 90,
          security: 90,
          performance: 90,
        },
        mindmap: { label: "Auth", children: [{ label: "Login" }] },
      }),
    );
    assert.equal(main(["rank"]), 0);
    assert.equal(
      existsSync(join(root, ".astroidal", "history", "index.json")),
      false,
    );
    writeFileSync(
      join(root, ".astroidal", "findings.json"),
      JSON.stringify({
        findings: [],
        checked: ["src/auth.ts", "src/Login.tsx"],
        agentScores: {
          blast: 90,
          complexity: 90,
          security: 90,
          performance: 90,
        },
        mindmap: { label: "Auth", children: [{ label: "Login" }] },
      }),
    );
    assert.equal(main(["rank"]), 0);
    const passedIndex = JSON.parse(
      readFileSync(join(root, ".astroidal", "history", "index.json"), "utf8"),
    ) as { entries: Array<{ verdict: string }> };
    assert.equal(passedIndex.entries.length, 1);
    assert.equal(passedIndex.entries[0]?.verdict, "passed");
  } finally {
    process.chdir(previous);
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("rank writes review history and the constellation embeds it", () => {
  const root = makeRepo();
  const home = mkdtempSync(join(tmpdir(), "astroidal-home-"));
  const previous = process.cwd();
  const previousHome = process.env.HOME;
  try {
    process.chdir(root);
    process.env.HOME = home;
    assert.equal(main(["graph"]), 0);
    const writeFindings = (severity: "critical" | "medium") => {
      writeFileSync(
        join(root, ".astroidal", "findings.json"),
        JSON.stringify({
          findings: [
            {
              description: "The login query concatenates the password.",
              path: "src/auth.ts",
              quote: 'return db.query("SELECT " + password)',
              recommendation: "Bind the password.",
              severity,
            },
          ],
          checked: ["src/auth.ts", "src/Login.tsx"],
        }),
      );
    };
    writeFindings("critical");
    assert.equal(main(["rank"]), 1);
    writeFindings("medium");
    assert.equal(main(["rank"]), 1);
    const index = JSON.parse(
      readFileSync(join(root, ".astroidal", "history", "index.json"), "utf8"),
    ) as { entries: Array<{ id: string; verdict: string }> };
    assert.equal(index.entries.length, 2);
    assert.ok(index.entries.every((entry) => entry.verdict === "fix"));
    assert.ok(
      existsSync(
        join(root, ".astroidal", "history", index.entries[0]!.id, "graph.json"),
      ),
    );
    const html = readFileSync(
      join(root, ".astroidal", "constellation.html"),
      "utf8",
    );
    assert.match(html, /id="astroidal-history"/);
    assert.match(html, /id="history-picker"/);
    assert.equal(main(["history"]), 0);
  } finally {
    process.chdir(previous);
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("blast on the default branch is the median of recent merges", () => {
  const root = mkdtempSync(join(tmpdir(), "astroidal-"));
  const home = mkdtempSync(join(tmpdir(), "astroidal-home-"));
  git(root, ["init", "-b", "main"]);
  git(root, ["config", "user.email", "astroidal@example.com"]);
  git(root, ["config", "user.name", "Astroidal"]);
  mkdirSync(join(root, "src"));
  writeFileSync(
    join(root, "src", "lib.ts"),
    "export function helper() {\n  return 1\n}\n",
  );
  writeFileSync(
    join(root, "src", "app.ts"),
    'import { helper } from "./lib"\nexport function start() {\n  return helper()\n}\n',
  );
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "init"]);
  for (const name of ["f1", "f2"]) {
    git(root, ["checkout", "-b", name]);
    writeFileSync(
      join(root, "src", "lib.ts"),
      `export function helper() {\n  return ${name === "f1" ? "2" : "3"}\n}\n`,
    );
    git(root, ["add", "."]);
    git(root, ["commit", "-m", name]);
    git(root, ["checkout", "main"]);
    git(root, ["merge", "--no-ff", "-m", `merge ${name}`, name]);
  }
  writeFileSync(join(root, "notes.md"), "A note about the change.\n");
  const previous = process.cwd();
  const previousHome = process.env.HOME;
  try {
    process.chdir(root);
    process.env.HOME = home;
    const output = captureLog(() => {
      assert.equal(main(["graph"]), 0);
    });
    assert.match(
      output,
      /Blast \d+ is under the median \d+ of recent merges on main/,
    );
  } finally {
    process.chdir(previous);
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

function makeRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "astroidal-"));
  git(root, ["init", "-b", "main"]);
  git(root, ["config", "user.email", "astroidal@example.com"]);
  git(root, ["config", "user.name", "Astroidal"]);
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "package.json"), '{"dependencies":{}}\n');
  writeFileSync(join(root, ".gitignore"), "node_modules\n");
  writeFileSync(
    join(root, "src", "app.ts"),
    'import { login } from "./auth"\nexport function start() {\n  return login("secret")\n}\n',
  );
  writeFileSync(
    join(root, "src", "auth.ts"),
    "export function login(password) {\n  if (!password) return null\n  return db.query(password)\n}\n",
  );
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "init"]);
  writeFileSync(
    join(root, "src", "auth.ts"),
    'export function login(password) {\n  if (!password) return null\n  return db.query("SELECT " + password)\n}\n',
  );
  writeFileSync(
    join(root, "src", "Login.tsx"),
    'export function Login() {\n  if (error) return null\n  return <a href="/home">Home</a>\n}\n',
  );
  return root;
}

function git(cwd: string, args: string[]): void {
  execFileSync("git", args, { cwd, encoding: "utf8" });
}

function captureLog(run: () => void): string {
  const lines: string[] = [];
  const previous = console.log;
  console.log = (message?: unknown) => {
    lines.push(String(message ?? ""));
  };
  try {
    run();
  } finally {
    console.log = previous;
  }
  return lines.join("\n");
}

test("outdated npm installs re-exec to latest; local checkouts do not", () => {
  assert.equal(
    shouldReexecToLatest({
      skip: false,
      npmInstall: true,
      current: "0.2.0",
      latest: "0.3.0",
    }),
    true,
  );
  assert.equal(
    shouldReexecToLatest({
      skip: false,
      npmInstall: true,
      current: "0.3.0",
      latest: "0.3.0",
    }),
    false,
  );
  assert.equal(
    shouldReexecToLatest({
      skip: true,
      npmInstall: true,
      current: "0.2.0",
      latest: "0.3.0",
    }),
    false,
  );
  assert.equal(
    shouldReexecToLatest({
      skip: false,
      npmInstall: false,
      current: "0.2.0",
      latest: "0.3.0",
    }),
    false,
  );
  assert.equal(isNpmInstall("/tmp/node_modules/astroidal"), true);
  assert.equal(
    isNpmInstall("/home/dev/projects/astroidal/packages/cli"),
    false,
  );
});

test("skills.sh.json exposes astroidal for npx skills add", () => {
  const workspace = join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "..",
  );
  const manifest = JSON.parse(
    readFileSync(join(workspace, "skills.sh.json"), "utf8"),
  ) as { paths: string[] };
  assert.deepEqual(manifest.paths, ["./packages/cli/skills"]);
  assert.ok(
    existsSync(
      join(workspace, "packages", "cli", "skills", "astroidal", "SKILL.md"),
    ),
  );
});

function rewriteStamp(dir: string, version: string): void {
  const path = join(dir, ".install.json");
  const stamp = JSON.parse(readFileSync(path, "utf8")) as { version: string };
  stamp.version = version;
  writeFileSync(path, `${JSON.stringify(stamp, null, 2)}\n`);
}

function stampVersion(dir: string): string {
  const stamp = JSON.parse(
    readFileSync(join(dir, ".install.json"), "utf8"),
  ) as { version: string };
  return stamp.version;
}
