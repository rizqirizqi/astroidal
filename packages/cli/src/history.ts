import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tryGit } from "./git.js";
import { verdictLabel } from "./analyze.js";
import type { Graph } from "./types.js";

export const HISTORY_SNAPSHOT_LIMIT = 20;

export interface HistoryIndexEntry {
  id: string;
  createdAt: string;
  head: string;
  shortHead: string;
  scopeLabel: string;
  verdict: string;
  score: number;
}

interface HistoryIndex {
  version: 1;
  entries: HistoryIndexEntry[];
}

export interface HistoryEmbedEntry {
  id: string;
  label: string;
  latest: boolean;
  graph: Graph;
}

export function historyRoot(root: string): string {
  return join(root, ".astroidal", "history");
}

export function scopeLabel(graph: Graph): string {
  const labels = graph.units.map((unit) => unit.label).filter(Boolean);
  if (labels.length > 0) return labels.join(", ");
  return "local changes";
}

export function writeHistorySnapshot(
  root: string,
  graph: Graph,
  reviewMarkdown: string,
): HistoryIndexEntry {
  const directory = historyRoot(root);
  mkdirSync(directory, { recursive: true });
  const createdAt = new Date().toISOString();
  const head = tryGit(root, ["rev-parse", "HEAD"])?.trim() ?? "";
  const shortHead = head.slice(0, 7);
  const scope = scopeLabel(graph);
  const id = entryId(createdAt, shortHead, scope);
  const entryDir = join(directory, id);
  mkdirSync(entryDir, { recursive: true });
  writeFileSync(join(entryDir, "graph.json"), JSON.stringify(graph, null, 2));
  writeFileSync(join(entryDir, "review.md"), reviewMarkdown);

  const entry: HistoryIndexEntry = {
    id,
    createdAt,
    head,
    shortHead,
    scopeLabel: scope,
    verdict: graph.score.verdict,
    score: graph.score.value,
  };
  const index = readHistoryIndex(root);
  index.entries = [entry, ...index.entries.filter((item) => item.id !== id)];
  writeFileSync(join(directory, "index.json"), JSON.stringify(index, null, 2));
  pruneHistory(root, index);
  return entry;
}

export function readHistoryIndex(root: string): HistoryIndex {
  const path = join(historyRoot(root), "index.json");
  if (!existsSync(path)) return { version: 1, entries: [] };
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as HistoryIndex;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.entries))
      return { version: 1, entries: [] };
    return parsed;
  } catch {
    return { version: 1, entries: [] };
  }
}

export function loadHistoryForEmbed(root: string): HistoryEmbedEntry[] {
  const index = readHistoryIndex(root);
  const entries: HistoryEmbedEntry[] = [];
  const ranked = index.entries.filter((item) => item.verdict !== "review");
  for (const item of ranked.slice(0, HISTORY_SNAPSHOT_LIMIT)) {
    const graphPath = join(historyRoot(root), item.id, "graph.json");
    if (!existsSync(graphPath)) continue;
    try {
      const graph = JSON.parse(readFileSync(graphPath, "utf8")) as Graph;
      entries.push({
        id: item.id,
        label: formatHistoryLabel(item),
        latest: entries.length === 0,
        graph,
      });
    } catch {
      continue;
    }
  }
  return entries;
}

export function formatHistoryLabel(entry: HistoryIndexEntry): string {
  const time = formatHistoryTime(entry.createdAt);
  const scope = entry.scopeLabel;
  const sha = entry.shortHead ? entry.shortHead : "no-sha";
  const verdict = verdictLabel(entry.verdict as Graph["score"]["verdict"]);
  return `${time} · ${sha} · ${scope} · ${entry.score} ${verdict}`;
}

export function formatHistoryTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date
    .toISOString()
    .replace("T", " ")
    .replace(/\.\d{3}Z$/, " UTC");
}

export function renderHistoryCli(root: string, json: boolean): string {
  const index = readHistoryIndex(root);
  if (index.entries.length === 0) {
    return json
      ? "[]"
      : "No review history yet. Run astroidal rank after a graph and findings.";
  }
  if (json) return JSON.stringify(index.entries, null, 2);
  const lines = [
    "id · createdAt · head · scope · score · verdict",
    ...index.entries.map(
      (entry) =>
        `${entry.id} · ${entry.createdAt} · ${entry.shortHead || "—"} · ${entry.scopeLabel} · ${entry.score} · ${verdictLabel(entry.verdict as Graph["score"]["verdict"])}`,
    ),
  ];
  return lines.join("\n");
}

function pruneHistory(root: string, index: HistoryIndex): void {
  const keep = new Set(
    index.entries.slice(0, HISTORY_SNAPSHOT_LIMIT).map((entry) => entry.id),
  );
  index.entries = index.entries.slice(0, HISTORY_SNAPSHOT_LIMIT);
  writeFileSync(
    join(historyRoot(root), "index.json"),
    JSON.stringify(index, null, 2),
  );
  const directory = historyRoot(root);
  if (!existsSync(directory)) return;
  for (const name of readdirSync(directory)) {
    if (name === "index.json") continue;
    if (!keep.has(name))
      rmSync(join(directory, name), { recursive: true, force: true });
  }
}

function entryId(createdAt: string, shortHead: string, scope: string): string {
  const date = new Date(createdAt);
  const compact = Number.isNaN(date.getTime())
    ? createdAt.replace(/[^a-zA-Z0-9]+/g, "").slice(0, 24)
    : date.toISOString().replace(/[-:]/g, "").replace(/\./g, "");
  const slug = scopeSlug(scope);
  const sha = shortHead || "norev";
  return `${compact}_${sha}_${slug}`;
}

function scopeSlug(scope: string): string {
  const slug = scope
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "local";
}
