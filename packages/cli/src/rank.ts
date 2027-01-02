import {
  aggregateBatchScore,
  expandAgentScores,
  normalizeAgentScores,
  scoreReview,
  verdictLabel,
} from "./analyze.js";
import { isSourcePath } from "./syntax.js";
import type {
  AgentScores,
  ChangeSummary,
  DroppedFinding,
  FindingLocation,
  Graph,
  GraphUnit,
  MindmapNode,
  RankedFinding,
  ReviewGroup,
  Severity,
} from "./types.js";

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
};

const ALIASES: Record<string, Severity | "drop"> = {
  critical: "critical",
  crit: "critical",
  blocker: "critical",
  sev0: "critical",
  p0: "critical",
  high: "high",
  major: "high",
  sev1: "high",
  p1: "high",
  medium: "medium",
  med: "medium",
  moderate: "medium",
  sev2: "medium",
  p2: "medium",
  low: "drop",
  nit: "drop",
  nits: "drop",
  info: "drop",
  suggestion: "drop",
  style: "drop",
  trivial: "drop",
  minor: "drop",
};

interface RawLocation {
  path?: string;
  file?: string;
  line?: number;
  quote?: string;
  symbol?: string;
}

interface RawFinding {
  pr?: number | string;
  severity?: string;
  description?: string;
  issue?: string;
  summary?: string;
  path?: string;
  file?: string;
  line?: number;
  quote?: string;
  recommendation?: string;
  category?: string;
  agentScore?: number;
  locations?: RawLocation[];
  paths?: string[];
  symbols?: string[];
}

export interface RankResult {
  findings: RankedFinding[];
  dropped: DroppedFinding[];
  groups: ReviewGroup[];
  agentScores: AgentScores | null;
  summary: ChangeSummary | null;
  unitSummaries: Record<string, ChangeSummary>;
  mindmap: MindmapNode | null;
  unitMindmaps: Record<string, MindmapNode>;
  covered: boolean;
  missing: string[];
}

export function rankFindings(
  graph: Graph,
  input: unknown,
  readCorpus: (path: string) => string | null,
): RankResult {
  const record =
    typeof input === "object" && input !== null
      ? (input as { findings?: unknown })
      : null;
  if (!Array.isArray(input) && !(record && Array.isArray(record.findings))) {
    throw new Error(
      "Findings JSON must be an array, or an object with a findings array.",
    );
  }
  const raw = unwrap(input);
  const dropped: DroppedFinding[] = [];
  const accepted: RankedFinding[] = [];
  const changed = new Set(graph.files.map((file) => file.path));
  const neighbors = new Set(graph.neighbors.map((neighbor) => neighbor.path));

  for (const item of raw) {
    const description = (item.description ?? item.issue ?? "").trim();
    const recommendation = (item.recommendation ?? "").trim();
    const drafts = collectLocationDrafts(item, graph);
    const primaryPath =
      drafts[0]?.path ?? normalizePath(item.path ?? item.file ?? "");
    if (!description) {
      dropped.push({
        description: description || "(blank)",
        path: primaryPath,
        reason: "missing description",
      });
      continue;
    }
    if (!recommendation) {
      dropped.push({
        description,
        path: primaryPath,
        reason: "missing recommendation",
      });
      continue;
    }
    if (drafts.length === 0) {
      dropped.push({
        description,
        path: primaryPath,
        reason: "missing path",
      });
      continue;
    }
    const severity = normalizeSeverity(item.severity);
    if (severity === "drop" || !severity) {
      dropped.push({
        description,
        path: primaryPath,
        reason:
          "severity is a nit, suggestion, or unspecified low-priority note",
      });
      continue;
    }
    const locations: FindingLocation[] = [];
    let failed: DroppedFinding | null = null;
    for (const draft of drafts) {
      const resolved = resolveLocation(
        draft,
        description,
        changed,
        neighbors,
        graph,
        readCorpus,
      );
      if ("reason" in resolved) {
        failed = resolved;
        break;
      }
      if (
        !locations.some(
          (item) =>
            item.path === resolved.path &&
            item.line === resolved.line &&
            item.symbol === resolved.symbol &&
            item.quote === resolved.quote,
        )
      )
        locations.push(resolved);
    }
    if (failed) {
      dropped.push(failed);
      continue;
    }
    const evidence = locations.find((item) => item.quote.length >= 6);
    if (!evidence) {
      dropped.push({
        description,
        path: primaryPath,
        reason:
          "quote must be an exact line from the file, at least 6 characters",
      });
      continue;
    }
    const ordered = [
      evidence,
      ...locations.filter((item) => item !== evidence),
    ];
    accepted.push({
      id: "",
      pr: prLabel(item.pr, evidence.path, graph),
      severity,
      agentScore: clampScore(item.agentScore),
      description,
      summary: findingSummary(item.summary, description, recommendation),
      path: evidence.path,
      line: evidence.line,
      recommendation,
      category: (item.category ?? "correctness").trim() || "correctness",
      quote: evidence.quote,
      locations: ordered,
    });
  }

  const deduped: RankedFinding[] = [];
  const seen = new Map<string, RankedFinding>();
  for (const finding of accepted) {
    const key = `${finding.pr}|${finding.path}|${finding.description.toLowerCase().replace(/\s+/g, " ").slice(0, 140)}`;
    const previous = seen.get(key);
    if (!previous) {
      seen.set(key, finding);
      deduped.push(finding);
      continue;
    }
    if (SEVERITY_RANK[finding.severity] < SEVERITY_RANK[previous.severity]) {
      previous.severity = finding.severity;
      previous.recommendation = finding.recommendation;
      previous.summary = finding.summary;
      previous.line = finding.line;
      previous.agentScore = finding.agentScore;
      previous.quote = finding.quote;
      previous.locations = mergeLocations(
        previous.locations,
        finding.locations,
      );
    } else {
      previous.locations = mergeLocations(
        previous.locations,
        finding.locations,
      );
    }
    dropped.push({
      description: finding.description,
      path: finding.path,
      reason: `duplicate of ${finding.path}`,
    });
  }

  deduped.sort(
    (left, right) =>
      SEVERITY_RANK[left.severity] - SEVERITY_RANK[right.severity] ||
      left.path.localeCompare(right.path) ||
      (left.line ?? 0) - (right.line ?? 0),
  );
  deduped.forEach((finding, index) => {
    finding.id = `A-${String(index + 1).padStart(3, "0")}`;
  });
  const required = huntPaths(graph);
  const checked = readChecked(input);
  const missing = required.filter((path) => !checked.has(path));
  const mindmap = alignMindmapCusps(readMindmap(input, graph), deduped);
  const unitMindmaps = Object.fromEntries(
    Object.entries(readUnitMindmaps(input, graph)).map(([key, tree]) => [
      key,
      alignMindmapCusps(tree, deduped)!,
    ]),
  );
  return {
    findings: deduped,
    dropped,
    groups: readGroups(input, graph),
    agentScores: readAgentScores(input),
    summary: readChangeSummary(input),
    unitSummaries: readUnitSummaries(input, graph),
    mindmap,
    unitMindmaps,
    covered: missing.length === 0,
    missing,
  };
}

export function renderReview(graph: Graph, result: RankResult): string {
  const scope =
    graph.units.map((unit) => unit.label).join(", ") || "local changes";
  const lines = [
    "# Astroidal review",
    "",
    "The AI code review map for this change: blast radius, verified findings, and one score.",
    "",
    `Scope: ${scope}`,
    "",
    ...(graph.score
      ? [
          `Score: ${graph.score.value} · ${verdictLabel(graph.score.verdict)}. ${graph.score.reason}`,
          ...(graph.score.agentScores == null
            ? []
            : [
                `Agent scores: blast ${graph.score.agentScores.blast}, complexity ${graph.score.agentScores.complexity}, security ${graph.score.agentScores.security}, performance ${graph.score.agentScores.performance}`,
              ]),
          "",
        ]
      : []),
    ...summaryLines(graph.changeSummary, "Changes"),
    ...mindmapLines(graph.mindmap, "Change map"),
    ...unitVerdicts(graph),
    "Chart: `.astroidal/constellation.html`",
    "",
  ];
  if (result.missing.length > 0) {
    lines.push(
      `Still open: ${result.missing.map((path) => `\`${path}\``).join(", ")}`,
      "",
    );
  }
  if (result.findings.length > 0) {
    lines.push("## Findings", "");
    for (const finding of result.findings) {
      const returned =
        finding.returned && finding.returnedFromHead
          ? ` Returned from ${finding.returnedFromHead.slice(0, 7)}.`
          : "";
      lines.push(
        `- ${finding.id} (${finding.severity}): ${finding.summary || finding.description}${returned}`,
      );
    }
    lines.push("");
  }
  lines.push(
    "| ID | Severity | Summary | Issue | Recommendation | Path | PR |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  );
  if (result.findings.length === 0)
    lines.push("| | | No confirmed findings. | | | | |");
  for (const finding of result.findings) {
    const summary = findingSummaryCell(finding);
    lines.push(
      `| ${cell(finding.id)} | ${cell(finding.severity)} | ${cell(summary)} | ${cell(finding.description)} | ${cell(finding.recommendation)} | ${cell(formatPath(finding))} | ${cell(finding.pr)} |`,
    );
  }
  lines.push("");
  if (result.dropped.length > 0) {
    lines.push("## Dropped", "");
    for (const item of result.dropped)
      lines.push(
        `- ${item.path || "(no path)"}: ${item.reason}. ${item.description}`,
      );
    lines.push("");
  }
  return lines.join("\n");
}

export function assignUnitScores(
  graph: Graph,
  findings: RankedFinding[],
  missing: string[],
  agentScores: AgentScores | null,
  unitSummaries: Record<string, ChangeSummary> = {},
  unitMindmaps: Record<string, MindmapNode> = {},
): void {
  const open = new Set(missing);
  const baseline = graph.baseline
    ? { median: graph.baseline.blastMedian, branch: graph.baseline.branch }
    : null;
  for (const unit of graph.units) {
    const files = graph.files.filter((file) => file.units.includes(unit.id));
    const symbols = graph.nodes.filter(
      (node) =>
        node.role === "changed" &&
        node.kind !== "file" &&
        node.units.includes(unit.id),
    ).length;
    const unitFindings = findings.filter((finding) =>
      findingInUnit(finding, unit, graph),
    );
    const required = files
      .filter(
        (file) =>
          file.additions > 0 &&
          isSourcePath(file.path) &&
          !isTestPath(file.path),
      )
      .map((file) => file.path);
    const impact =
      graph.impact.byUnit.find((item) => item.unitId === unit.id) ??
      graph.impact;
    unit.score = scoreReview({
      impact,
      findings: unitFindings,
      reviewed: true,
      partial: files.some((file) => file.partial),
      additions: files.reduce((sum, file) => sum + file.additions, 0),
      deletions: files.reduce((sum, file) => sum + file.deletions, 0),
      files: files.length,
      symbols,
      agentScores,
      covered: required.every((path) => !open.has(path)),
      baseline: baseline
        ? {
            blast: impact.blastRadius,
            median: baseline.median,
            branch: baseline.branch,
          }
        : null,
    });
    const summary =
      unitSummaries[unit.id] ??
      (unit.pr != null ? unitSummaries[String(unit.pr)] : undefined) ??
      unitSummaries[unit.label];
    if (summary) unit.changeSummary = summary;
    else delete unit.changeSummary;
    const mindmap =
      unitMindmaps[unit.id] ??
      (unit.pr != null ? unitMindmaps[String(unit.pr)] : undefined) ??
      unitMindmaps[unit.label];
    if (mindmap) unit.mindmap = mindmap;
    else delete unit.mindmap;
  }
  if (graph.units.length >= 2 && graph.score) {
    graph.score = aggregateBatchScore(graph.units, graph.score);
  }
}

function unitVerdicts(graph: Graph): string[] {
  if (graph.units.length < 2) return [];
  const lines = graph.units.flatMap((unit) => {
    if (!unit.score) return [];
    const block = [
      `${unit.label}: ${unit.score.value} · ${verdictLabel(unit.score.verdict)}`,
      ...summaryLines(unit.changeSummary, unit.label),
      ...mindmapLines(unit.mindmap, `${unit.label} map`),
    ];
    return block;
  });
  return lines.length === 0 ? [] : [...lines, ""];
}

function summaryLines(
  summary: ChangeSummary | null | undefined,
  title: string,
): string[] {
  if (!summary) return [];
  const lines = [`## ${title}`, "", summary.headline, ""];
  for (const bullet of summary.bullets) lines.push(`- ${bullet}`);
  if (summary.bullets.length > 0) lines.push("");
  return lines;
}

function mindmapLines(
  mindmap: MindmapNode | null | undefined,
  title: string,
): string[] {
  if (!mindmap) return [];
  const lines = [`## ${title}`, "", `- ${mindmap.label}`];
  walkMindmapOutline(mindmap.children ?? [], 1, lines);
  lines.push("");
  return lines;
}

function walkMindmapOutline(
  nodes: MindmapNode[],
  depth: number,
  lines: string[],
): void {
  const pad = "  ".repeat(depth);
  for (const node of nodes) {
    const mark = node.finding ? " (cusp)" : "";
    lines.push(`${pad}- ${node.label}${mark}`);
    if (node.children?.length)
      walkMindmapOutline(node.children, depth + 1, lines);
  }
}

function findingInUnit(
  finding: RankedFinding,
  unit: GraphUnit,
  graph: Graph,
): boolean {
  const labels = finding.pr.split(",").map((item) => item.trim());
  const named =
    labels.includes(unit.label) ||
    (unit.pr != null && labels.includes(`PR ${unit.pr}`));
  if (!named) return false;
  const locations =
    finding.locations?.length > 0
      ? finding.locations
      : [
          {
            path: finding.path,
            line: finding.line,
            quote: finding.quote,
            symbol: null,
          },
        ];
  return locations.some((location) => pathInUnit(location.path, unit, graph));
}

function pathInUnit(path: string, unit: GraphUnit, graph: Graph): boolean {
  const file = graph.files.find((item) => item.path === path);
  if (file) return file.units.includes(unit.id);
  const neighbor = graph.neighbors.find((item) => item.path === path);
  if (!neighbor) return false;
  const via = graph.files.find((item) => item.path === neighbor.via);
  if (!via) return graph.units.length === 1;
  return via.units.includes(unit.id);
}

interface LocationDraft {
  path: string;
  quote: string;
  symbol: string | null;
}

function collectLocationDrafts(
  item: RawFinding,
  graph: Graph,
): LocationDraft[] {
  const drafts: LocationDraft[] = [];
  const push = (path: string, quote: string, symbol: string | null) => {
    const normalized = normalizePath(path);
    if (!normalized && !symbol) return;
    if (
      drafts.some(
        (draft) =>
          draft.path === normalized &&
          draft.quote === quote &&
          draft.symbol === symbol,
      )
    )
      return;
    drafts.push({ path: normalized, quote, symbol });
  };

  const topPath = normalizePath(item.path ?? item.file ?? "");
  const topQuote = (item.quote ?? "").trim();
  const hasLocations =
    Array.isArray(item.locations) && item.locations.length > 0;

  if (hasLocations) {
    for (const location of item.locations!) {
      if (!location || typeof location !== "object") continue;
      push(
        location.path ?? location.file ?? topPath,
        (location.quote ?? "").trim() || topQuote,
        typeof location.symbol === "string" && location.symbol.trim()
          ? location.symbol.trim()
          : null,
      );
    }
  } else if (topPath || topQuote) {
    push(topPath, topQuote, null);
  }

  if (Array.isArray(item.paths)) {
    for (const path of item.paths) {
      if (typeof path !== "string") continue;
      push(path, "", null);
    }
  }

  if (Array.isArray(item.symbols)) {
    for (const symbol of item.symbols) {
      if (typeof symbol !== "string" || !symbol.trim()) continue;
      const name = symbol.trim();
      const matches = graph.nodes.filter(
        (node) => node.name === name && node.kind !== "file",
      );
      if (matches.length === 1) {
        const node = matches[0]!;
        push(node.path, "", name);
        continue;
      }
      if (topPath) {
        const onPath = matches.filter((node) => node.path === topPath);
        if (onPath.length === 1) {
          push(topPath, "", name);
          continue;
        }
      }
      push(topPath, "", name);
    }
  }

  return drafts;
}

function resolveLocation(
  draft: LocationDraft,
  description: string,
  changed: Set<string>,
  neighbors: Set<string>,
  graph: Graph,
  readCorpus: (path: string) => string | null,
): FindingLocation | DroppedFinding {
  let path = draft.path;
  let symbol = draft.symbol;
  if (!path && symbol) {
    const matches = graph.nodes.filter(
      (node) => node.name === symbol && node.kind !== "file",
    );
    if (matches.length === 1) path = matches[0]!.path;
  }
  if (!path) {
    return {
      description,
      path: symbol ?? "",
      reason: symbol
        ? `symbol ${symbol} could not be resolved to one mapped path`
        : "missing path",
    };
  }
  if (!changed.has(path) && !neighbors.has(path)) {
    return {
      description,
      path,
      reason: "path is outside the mapped change and its one-hop neighbors",
    };
  }
  const quote = draft.quote;
  if (quote.length >= 6) {
    const corpus = readCorpus(path);
    if (corpus == null) {
      return { description, path, reason: "file could not be read" };
    }
    const found = locateQuote(corpus, quote);
    if (found == null) {
      return {
        description,
        path,
        reason: "quote was not found in that file",
      };
    }
    if (!symbol) symbol = symbolAt(graph, path, found) || null;
    return { path, line: found, quote, symbol };
  }
  if (symbol) {
    const node = graph.nodes.find(
      (item) =>
        item.path === path && item.name === symbol && item.kind !== "file",
    );
    return {
      path,
      line: node?.line ?? null,
      quote: "",
      symbol,
    };
  }
  return { path, line: null, quote: "", symbol: null };
}

function mergeLocations(
  left: FindingLocation[],
  right: FindingLocation[],
): FindingLocation[] {
  const merged = [...left];
  for (const location of right) {
    if (
      merged.some(
        (item) =>
          item.path === location.path &&
          item.line === location.line &&
          item.symbol === location.symbol &&
          item.quote === location.quote,
      )
    )
      continue;
    merged.push(location);
  }
  return merged;
}

function symbolAt(graph: Graph, path: string, line: number | null): string {
  if (line == null) return "";
  const nodes = graph.nodes.filter(
    (node) => node.path === path && node.kind !== "file",
  );
  const hit = nodes.find((node) => line >= node.line && line <= node.endLine);
  return hit?.name ?? "";
}

function readGroups(input: unknown, graph: Graph): ReviewGroup[] {
  if (typeof input !== "object" || input === null || !("groups" in input))
    return [];
  const raw = input.groups;
  if (!Array.isArray(raw)) return [];
  const known = new Set([
    ...graph.files.map((file) => file.path),
    ...graph.neighbors.map((neighbor) => neighbor.path),
  ]);
  const groups: ReviewGroup[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as { name?: unknown; paths?: unknown };
    const name =
      typeof record.name === "string" ? record.name.trim().slice(0, 48) : "";
    const paths = Array.isArray(record.paths)
      ? [
          ...new Set(
            record.paths
              .filter((path): path is string => typeof path === "string")
              .map(normalizePath)
              .filter((path) => known.has(path)),
          ),
        ]
      : [];
    if (!name || paths.length < 2) continue;
    groups.push({ name, paths });
    if (groups.length >= 12) break;
  }
  return groups;
}

function clampScore(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function readAgentScores(input: unknown): AgentScores | null {
  if (typeof input !== "object" || input === null) return null;
  const record = input as { agentScores?: unknown; agentScore?: unknown };
  return (
    normalizeAgentScores(record.agentScores) ??
    expandAgentScores(clampScore(record.agentScore))
  );
}

function readChangeSummary(input: unknown): ChangeSummary | null {
  if (typeof input !== "object" || input === null) return null;
  const record = input as { summary?: unknown };
  return parseChangeSummary(record.summary);
}

function readUnitSummaries(
  input: unknown,
  graph: Graph,
): Record<string, ChangeSummary> {
  if (typeof input !== "object" || input === null) return {};
  const record = input as { unitSummaries?: unknown };
  if (
    typeof record.unitSummaries !== "object" ||
    record.unitSummaries === null ||
    Array.isArray(record.unitSummaries)
  )
    return {};
  const raw = record.unitSummaries as Record<string, unknown>;
  const out: Record<string, ChangeSummary> = {};
  for (const [key, value] of Object.entries(raw)) {
    const summary = parseChangeSummary(value);
    if (!summary) continue;
    out[key] = summary;
    const unit = graph.units.find(
      (item) =>
        item.id === key ||
        item.label === key ||
        (item.pr != null && String(item.pr) === key),
    );
    if (unit) out[unit.id] = summary;
  }
  return out;
}

function parseChangeSummary(value: unknown): ChangeSummary | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as { headline?: unknown; bullets?: unknown };
  const headline =
    typeof record.headline === "string" ? record.headline.trim() : "";
  if (!headline) return null;
  const bullets = Array.isArray(record.bullets)
    ? record.bullets
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, 12)
    : [];
  return { headline: headline.slice(0, 280), bullets };
}

function knownPaths(graph: Graph): Set<string> {
  return new Set([
    ...(graph.files ?? []).map((file) => file.path),
    ...(graph.neighbors ?? []).map((neighbor) => neighbor.path),
  ]);
}

function knownSymbols(graph: Graph): Set<string> {
  return new Set(
    (graph.nodes ?? [])
      .filter((node) => node.kind !== "file")
      .map((node) => node.name),
  );
}

function readMindmap(input: unknown, graph: Graph): MindmapNode | null {
  if (typeof input !== "object" || input === null) return null;
  const record = input as { mindmap?: unknown };
  return parseMindmap(record.mindmap, knownPaths(graph), knownSymbols(graph));
}

function readUnitMindmaps(
  input: unknown,
  graph: Graph,
): Record<string, MindmapNode> {
  if (typeof input !== "object" || input === null) return {};
  const record = input as { unitMindmaps?: unknown };
  if (
    typeof record.unitMindmaps !== "object" ||
    record.unitMindmaps === null ||
    Array.isArray(record.unitMindmaps)
  )
    return {};
  const paths = knownPaths(graph);
  const symbols = knownSymbols(graph);
  const raw = record.unitMindmaps as Record<string, unknown>;
  const out: Record<string, MindmapNode> = {};
  for (const [key, value] of Object.entries(raw)) {
    const mindmap = parseMindmap(value, paths, symbols);
    if (!mindmap) continue;
    out[key] = mindmap;
    const unit = graph.units.find(
      (item) =>
        item.id === key ||
        item.label === key ||
        (item.pr != null && String(item.pr) === key),
    );
    if (unit) out[unit.id] = mindmap;
  }
  return out;
}

function parseMindmap(
  value: unknown,
  paths: Set<string>,
  symbols: Set<string>,
  depth = 0,
  budget = { nodes: 40 },
): MindmapNode | null {
  if (budget.nodes <= 0 || depth > 5) return null;
  if (typeof value !== "object" || value === null) return null;
  const record = value as {
    label?: unknown;
    detail?: unknown;
    paths?: unknown;
    symbols?: unknown;
    finding?: unknown;
    children?: unknown;
  };
  const label =
    typeof record.label === "string"
      ? record.label.trim().replace(/\s+/g, " ")
      : "";
  if (!label) return null;
  budget.nodes -= 1;
  const detail =
    typeof record.detail === "string" ? record.detail.trim().slice(0, 160) : "";
  const nodePaths = Array.isArray(record.paths)
    ? [
        ...new Set(
          record.paths
            .filter((path): path is string => typeof path === "string")
            .map(normalizePath)
            .filter((path) => paths.has(path)),
        ),
      ].slice(0, 12)
    : [];
  const nodeSymbols = Array.isArray(record.symbols)
    ? [
        ...new Set(
          record.symbols
            .filter((name): name is string => typeof name === "string")
            .map((name) => name.trim())
            .filter((name) => name.length > 0 && symbols.has(name)),
        ),
      ].slice(0, 12)
    : [];
  const children: MindmapNode[] = [];
  if (Array.isArray(record.children)) {
    for (const child of record.children) {
      const parsed = parseMindmap(child, paths, symbols, depth + 1, budget);
      if (parsed) children.push(parsed);
      if (children.length >= 12) break;
    }
  }
  const node: MindmapNode = { label };
  if (detail) node.detail = detail;
  if (nodePaths.length) node.paths = nodePaths;
  if (nodeSymbols.length) node.symbols = nodeSymbols;
  if (record.finding === true) node.finding = true;
  if (children.length) node.children = children;
  return node;
}

export function alignMindmapCusps(
  mindmap: MindmapNode | null,
  findings: RankedFinding[],
): MindmapNode | null {
  if (!mindmap) return null;
  return scrubMindmapCusps(mindmap, findings);
}

function scrubMindmapCusps(
  node: MindmapNode,
  findings: RankedFinding[],
): MindmapNode {
  const children = node.children?.map((child) =>
    scrubMindmapCusps(child, findings),
  );
  const out: MindmapNode = { label: node.label };
  if (node.detail) out.detail = node.detail;
  if (node.paths?.length) out.paths = node.paths;
  if (node.symbols?.length) out.symbols = node.symbols;
  if (children?.length) out.children = children;
  if (
    findings.length > 0 &&
    findings.some((finding) => mindmapCuspMatchesFinding(node.label, finding))
  )
    out.finding = true;
  return out;
}

const MINDMAP_CUSP_STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "when",
  "still",
  "into",
  "can",
  "not",
  "are",
  "was",
  "has",
  "have",
]);

export function mindmapCuspKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function mindmapCuspTokens(text: string): Set<string> {
  return new Set(
    mindmapCuspKey(text)
      .split(" ")
      .filter((word) => word.length >= 3 && !MINDMAP_CUSP_STOP_WORDS.has(word)),
  );
}

export function mindmapCuspMatchesFinding(
  label: string,
  finding: RankedFinding,
): boolean {
  const summary = finding.summary || finding.description || "";
  const key = mindmapCuspKey(label);
  const cusp = mindmapCuspKey(summary);
  if (key && cusp && (key === cusp || key.includes(cusp) || cusp.includes(key)))
    return true;
  const left = mindmapCuspTokens(label);
  const right = mindmapCuspTokens(summary);
  if (!left.size || !right.size) return false;
  let shared = 0;
  for (const word of left) {
    if (right.has(word)) shared += 1;
  }
  return shared >= 2;
}

function findingSummary(
  raw: unknown,
  description: string,
  recommendation: string,
): string {
  if (typeof raw === "string" && raw.trim())
    return raw.trim().replace(/\s+/g, " ");
  const issue = description.trim().replace(/\s+/g, " ");
  const fix = recommendation.trim().replace(/\s+/g, " ");
  return fix ? `${issue} Fix: ${fix}` : issue;
}

function readChecked(input: unknown): Set<string> {
  if (typeof input !== "object" || input === null || !("checked" in input))
    return new Set();
  const raw = input.checked;
  if (!Array.isArray(raw)) return new Set();
  return new Set(
    raw
      .filter((item): item is string => typeof item === "string")
      .map(normalizePath),
  );
}

function huntPaths(graph: Graph): string[] {
  return graph.files
    .filter(
      (file) =>
        file.additions > 0 && isSourcePath(file.path) && !isTestPath(file.path),
    )
    .map((file) => file.path);
}

function isTestPath(path: string): boolean {
  const posix = path.replaceAll("\\", "/");
  return (
    /(^|\/)(__tests__|tests?|spec)(\/|$)/.test(posix) ||
    /\.(test|spec)\.[^.]+$/.test(posix) ||
    /_(test|spec)\./.test(posix)
  );
}

function unwrap(input: unknown): RawFinding[] {
  if (Array.isArray(input)) return input.filter(isRecord);
  if (
    typeof input === "object" &&
    input !== null &&
    "findings" in input &&
    Array.isArray(input.findings)
  ) {
    return input.findings.filter(isRecord);
  }
  return [];
}

function isRecord(value: unknown): value is RawFinding {
  return typeof value === "object" && value !== null;
}

function normalizeSeverity(
  value: string | undefined,
): Severity | "drop" | null {
  if (!value) return null;
  return ALIASES[value.trim().toLowerCase()] ?? null;
}

function normalizePath(value: string): string {
  return value.trim().replaceAll("\\", "/").replace(/^\.\//, "");
}

function locateQuote(corpus: string, quote: string): number | null {
  const marker = corpus.indexOf("\n--- previous ---");
  const current = marker >= 0 ? corpus.slice(0, marker) : corpus;
  return lineContaining(current, quote) ?? lineContaining(corpus, quote);
}

function lineContaining(text: string, quote: string): number | null {
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    if ((lines[index] ?? "").includes(quote)) return index + 1;
  }
  const at = text.replace(/\r\n/g, "\n").indexOf(quote);
  if (at < 0) return null;
  return text.replace(/\r\n/g, "\n").slice(0, at).split("\n").length;
}

function prLabel(
  value: number | string | undefined,
  path: string,
  graph: Graph,
): string {
  if (typeof value === "number") return `PR ${value}`;
  if (typeof value === "string" && value.trim())
    return /^\d+$/.test(value.trim()) ? `PR ${value.trim()}` : value.trim();
  const file = graph.files.find((item) => item.path === path);
  const labels = (file?.units ?? []).map(
    (id) => graph.units.find((unit) => unit.id === id)?.label ?? id,
  );
  return labels.join(", ") || "local";
}

function formatPath(finding: RankedFinding): string {
  const locations =
    finding.locations?.length > 0
      ? finding.locations
      : [
          {
            path: finding.path,
            line: finding.line,
            quote: finding.quote,
            symbol: null,
          },
        ];
  const parts = locations.map((location) => {
    const at =
      location.line == null
        ? location.path
        : `${location.path}:${location.line}`;
    return location.symbol ? `${at} (${location.symbol})` : at;
  });
  return (
    parts.join(", ") ||
    (finding.line ? `${finding.path}:${finding.line}` : finding.path)
  );
}

function findingSummaryCell(finding: RankedFinding): string {
  const base = finding.summary || finding.description;
  if (!finding.returned) return base;
  const head = finding.returnedFromHead?.slice(0, 7) || "prior review";
  return `Returned (${head}). ${base}`;
}

function cell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}
