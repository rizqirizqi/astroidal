import type { LogRow } from "./log.js";
import { readReviewLog } from "./log.js";
import type { Graph, RankedFinding, Severity } from "./types.js";

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
};

export interface ReturnedMatch {
  path: string;
  symbol: string;
  head: string;
  severity: Severity | null;
}

export function applyReturnedFindings(
  root: string,
  graph: Graph,
  findings: RankedFinding[],
): ReturnedMatch[] {
  const prior = readReviewLog(root);
  const matches: ReturnedMatch[] = [];
  for (const finding of findings) {
    const keys = cuspKeys(graph, finding);
    let bestHead = "";
    let floor: Severity | null = null;
    for (const key of keys) {
      const hit = findPriorCusp(prior, key.path, key.symbol);
      if (!hit) continue;
      bestHead = hit.head;
      if (hit.severity && (!floor || severityHigher(hit.severity, floor)))
        floor = hit.severity;
      matches.push({
        path: key.path,
        symbol: key.symbol,
        head: hit.head,
        severity: hit.severity,
      });
    }
    if (!bestHead) continue;
    finding.returned = true;
    finding.returnedFromHead = bestHead;
    if (floor && severityHigher(floor, finding.severity))
      finding.severity = floor;
  }
  return dedupeMatches(matches);
}

function cuspKeys(
  graph: Graph,
  finding: RankedFinding,
): Array<{ path: string; symbol: string }> {
  const locations =
    finding.locations?.length > 0
      ? finding.locations
      : [
          {
            path: finding.path,
            line: finding.line,
            quote: finding.quote,
            symbol: null as string | null,
          },
        ];
  const keys: Array<{ path: string; symbol: string }> = [];
  for (const location of locations) {
    const symbol =
      location.symbol?.trim() ||
      symbolAt(graph, location.path, location.line) ||
      "";
    if (!symbol) continue;
    const key = `${location.path}|${symbol}`;
    if (keys.some((item) => `${item.path}|${item.symbol}` === key)) continue;
    keys.push({ path: location.path, symbol });
  }
  return keys;
}

function findPriorCusp(
  prior: LogRow[],
  path: string,
  symbol: string,
): { head: string; severity: Severity | null } | null {
  for (let index = prior.length - 1; index >= 0; index -= 1) {
    const row = prior[index];
    const hit = row?.cusps.find(
      (item) => item.path === path && item.symbol === symbol,
    );
    if (!hit || !row) continue;
    return { head: row.head, severity: hit.severity ?? null };
  }
  return null;
}

function symbolAt(graph: Graph, path: string, line: number | null): string {
  if (line == null) return "";
  const nodes = graph.nodes.filter(
    (node) => node.path === path && node.kind !== "file",
  );
  const hit = nodes.find((node) => line >= node.line && line <= node.endLine);
  return hit?.name ?? "";
}

function severityHigher(left: Severity, right: Severity): boolean {
  return SEVERITY_RANK[left] < SEVERITY_RANK[right];
}

function dedupeMatches(matches: ReturnedMatch[]): ReturnedMatch[] {
  const seen = new Set<string>();
  const out: ReturnedMatch[] = [];
  for (const match of matches) {
    const key = `${match.path}|${match.symbol}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(match);
  }
  return out;
}
