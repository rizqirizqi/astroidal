import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  impactAxisBreakdownDetail,
  scoreReview,
  verdictLabel,
} from "./analyze.js";
import type { HistoryEmbedEntry } from "./history.js";
import type {
  ChangeSummary,
  Graph,
  GraphNode,
  GraphUnit,
  ImpactBreakdown,
  ImpactScores,
  MergedImpact,
  RankedFinding,
  ReviewScore,
} from "./types.js";

export function renderConstellation(
  graph: Graph,
  history: HistoryEmbedEntry[] = [],
): string {
  const payload = JSON.stringify(graph).replaceAll("<", "\\u003c");
  const historyPayload =
    history.length > 0
      ? JSON.stringify({
          currentId: history[0]?.id ?? "",
          entries: history.map((entry) => ({
            id: entry.id,
            label: entry.label,
            graph: entry.graph,
          })),
        }).replaceAll("<", "\\u003c")
      : "";
  const script = loadSky();
  const review = reviewOf(graph);
  const impact = review.impact;
  const complexityRaw = graph.impact.complexityRaw;
  const units = graph.units
    .map((unit) => batchUnitButton(graph, unit))
    .join("");
  const allTab = batchFilterButton({
    id: "all",
    label: "All",
    score: review,
    findings: graph.findings.length,
    pressed: true,
  });
  const changed = graph.nodes
    .map((node, index) => ({ node, index }))
    .filter((entry) => entry.node.role === "changed")
    .slice(0, 80);
  const index = changed.map((entry) => symbolButton(entry, false)).join("");
  const tree = symbolTree(changed);
  const alerts = alertsMarkup(graph.findings);
  const unitScores =
    graph.impact.byUnit.length > 1
      ? `<details class="unit-fold" id="unit-fold"><summary>${graph.impact.byUnit.length} pull requests</summary><ul class="units">${graph.impact.byUnit
          .map((unit) => {
            const score = graph.units.find(
              (item) => item.id === unit.unitId,
            )?.score;
            const verdict = score ? ` · ${verdictLabel(score.verdict)}` : "";
            const findings = graph.findings.filter(
              (finding) => finding.pr === unit.label,
            ).length;
            return `<li><span>${escapeHtml(unit.label)}${verdict}${score ? ` · ${score.value}` : ""}</span><em>blast ${unit.blastRadius} · complexity ${signed(unit.complexityRaw)} · security ${unit.securityExposure} · perf ${unit.performanceImpact} · ${findings} finding${findings === 1 ? "" : "s"}</em></li>`;
          })
          .join("")}</ul></details>`
      : "";
  const batchCount = graph.units.length;
  const batchLabel =
    batchCount > 1
      ? `${batchCount} pull requests`
      : escapeHtml(
          graph.units.map((unit) => unit.label).join(", ") || "local changes",
        );
  const verdictText = verdictLabel(review.verdict);
  const shareLine = `Astroidal ${review.value} · ${verdictText} on ${graph.repoName}. The AI code review map — blast radius, bug map, and a score. npx --yes astroidal@latest graph`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Astroidal · ${escapeHtml(graph.repoName)} · ${review.value} ${verdictText}</title>
  <meta name="description" content="${escapeHtml(shareLine)}">
  <meta property="og:title" content="Astroidal · ${escapeHtml(graph.repoName)} · ${review.value} ${verdictText}">
  <meta property="og:description" content="${escapeHtml(shareLine)}">
  <meta name="twitter:card" content="summary">
  <meta name="twitter:title" content="Astroidal · ${escapeHtml(graph.repoName)} · ${review.value} ${verdictText}">
  <meta name="twitter:description" content="${escapeHtml(shareLine)}">
  <link rel="icon" href="${faviconDataUri()}" type="image/svg+xml">
  <link rel="apple-touch-icon" href="${faviconDataUri()}">
  <style>
    :root {
      color-scheme: dark;
      --bg: #0B0F19;
      --ink: #E8EEF8;
      --muted: #A8B3C7;
      --cyan: #00F2FE;
      --violet: #7F00FF;
      --violet-ink: #D2B4FF;
      --amber: #FFB020;
      --line: rgba(232, 238, 248, 0.14);
      --panel: #0C111C;
    }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    html, body { height: 100%; }
    body {
      margin: 0;
      display: grid;
      grid-template-rows: auto auto minmax(0, 1fr);
      background:
        radial-gradient(900px 420px at 18% -10%, rgba(127, 0, 255, 0.22), transparent 55%),
        radial-gradient(700px 380px at 100% 0%, rgba(0, 242, 254, 0.08), transparent 50%),
        var(--bg);
      color: var(--ink);
      font-family: "IBM Plex Sans", "Avenir Next", "Segoe UI", sans-serif;
    }
    button, summary, input { font: inherit; color: inherit; }
    button { cursor: pointer; }
    :focus-visible { outline: 2px solid var(--cyan); outline-offset: 2px; }
    .sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
    body > header { display: flex; justify-content: space-between; gap: 24px; align-items: center; padding: 16px 24px 12px; }
    .brand { display: flex; gap: 14px; align-items: center; min-width: 0; }
    .mark { flex: 0 0 auto; filter: drop-shadow(0 0 10px rgba(0, 242, 254, 0.35)); }
    .eyebrow, .mono, small, .hint, .compass b, .tier { font-family: "JetBrains Mono", ui-monospace, monospace; }
    .eyebrow { margin: 0; color: var(--cyan); letter-spacing: 0.18em; text-transform: uppercase; font-size: 11px; }
    .brand h1 { margin: 0; font-size: 28px; line-height: 1; letter-spacing: -0.045em; }
    .tagline { margin: 4px 0 0; color: var(--muted); font-size: 14px; max-width: 42ch; }
    .roles { margin: 6px 0 0; display: flex; flex-wrap: wrap; gap: 6px; }
    .roles span { border: 1px solid var(--line); border-radius: 999px; padding: 2px 8px; color: var(--violet-ink); font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase; }
    .meta { display: grid; justify-items: end; gap: 4px; }
    .tier { margin: 0; border: 1px solid var(--line); border-radius: 999px; padding: 4px 10px; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; }
    .tier-full { border-color: rgba(255, 176, 32, 0.7); color: var(--amber); }
    .tier-lite { border-color: rgba(0, 242, 254, 0.7); color: var(--cyan); }
    .tier-trivial { color: var(--muted); }
    .scope { margin: 0; color: var(--muted); font-size: 13px; }
    .scope-toolbar { display: flex; align-items: stretch; gap: 12px; padding: 0 24px 12px; min-width: 0; }
    .batch { display: flex; gap: 8px; flex: 1 1 auto; min-width: 0; overflow-x: auto; scrollbar-width: thin; align-items: stretch; }
    .history-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: 0 1 min(360px, 38%);
      min-width: 0;
      padding: 2px 0 2px 12px;
      border-left: 1px solid var(--line);
    }
    .history-bar label { margin: 0; flex: 0 0 auto; color: var(--muted); font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; }
    #history-picker {
      flex: 1 1 auto;
      min-width: 0;
      width: 100%;
      min-height: 36px;
      border: 1px solid var(--line);
      border-radius: 10px;
      padding: 6px 10px;
      background: rgba(255, 255, 255, 0.02);
      font-size: 12px;
    }
    .batch button, .lens-controls button, .view-toggle button, .symbols button, .alert-open-detail, .alerts-back-summary, summary {
      border: 1px solid var(--line);
      background: rgba(255, 255, 255, 0.02);
      border-radius: 999px;
      padding: 6px 12px;
      transition: border-color 160ms ease, background-color 160ms ease, color 160ms ease;
    }
    .batch button { flex: 0 0 auto; }
    .batch .batch-unit {
      display: grid;
      gap: 2px;
      justify-items: start;
      border-radius: 14px;
      padding: 8px 12px;
      min-width: 148px;
      text-align: left;
      line-height: 1.25;
    }
    .batch .batch-label { font-weight: 560; }
    .batch .batch-score { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 12px; font-variant-numeric: tabular-nums; }
    .batch .batch-findings { color: var(--muted); font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 11px; }
    .batch .verdict-fix .batch-score { color: var(--amber); }
    .batch .verdict-passed .batch-score { color: var(--cyan); }
    .batch .verdict-review .batch-score { color: var(--violet-ink); }
    .batch button:hover, .lens-controls button:hover, .view-toggle button:hover, .symbols button:hover, .alert-open-detail:hover, .alerts-back-summary:hover, summary:hover { border-color: rgba(0, 242, 254, 0.55); }
    .batch button.is-on { border-color: var(--cyan); color: var(--cyan); background: rgba(0, 242, 254, 0.08); }
    .batch .batch-unit.is-on .batch-findings { color: rgba(0, 242, 254, 0.78); }
    main {
      --aside-width: min(560px, max(320px, 38vw));
      display: grid;
      grid-template-columns: minmax(0, 1fr) 8px var(--aside-width);
      min-height: 0;
    }
    .sky, aside { min-height: 0; }
    .aside-split {
      position: relative;
      z-index: 2;
      width: 8px;
      margin: 0;
      padding: 0;
      border: 0;
      border-left: 1px solid var(--line);
      border-right: 1px solid transparent;
      background: transparent;
      cursor: col-resize;
      touch-action: none;
    }
    .aside-split::after {
      content: "";
      position: absolute;
      top: 50%;
      left: 50%;
      width: 2px;
      height: 36px;
      border-radius: 999px;
      background: rgba(232, 238, 248, 0.28);
      transform: translate(-50%, -50%);
    }
    .aside-split:hover, .aside-split:focus-visible, body.is-resizing .aside-split {
      border-left-color: rgba(0, 242, 254, 0.55);
      background: rgba(0, 242, 254, 0.06);
    }
    .aside-split:focus-visible { outline: 2px solid var(--cyan); outline-offset: -2px; }
    body.is-resizing, body.is-resizing * { cursor: col-resize !important; user-select: none !important; }
    .sky { position: relative; min-width: 0; outline: none; display: flex; flex-direction: column; }
    .sky:focus-visible { outline: 2px solid var(--cyan); outline-offset: -2px; }
    canvas { width: 100%; flex: 1; min-height: 0; display: block; cursor: grab; }
    #tip { position: absolute; z-index: 3; max-width: 360px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 10px; background: rgba(11, 15, 25, 0.94); color: var(--ink); font: 12px/1.45 "JetBrains Mono", ui-monospace, monospace; pointer-events: none; }
    .compass { position: absolute; inset: 16px 16px 64px; display: grid; grid-template-columns: 1fr auto 1fr; grid-template-rows: auto 1fr auto; pointer-events: none; }
    .compass p { margin: 0; display: grid; gap: 2px; }
    .compass span { color: var(--muted); font-size: 11px; letter-spacing: 0.14em; text-transform: uppercase; }
    .compass b { font-size: 22px; font-weight: 500; letter-spacing: -0.04em; }
    .c-n { grid-column: 2; grid-row: 1; text-align: center; }
    .c-e { grid-column: 3; grid-row: 2; align-self: center; justify-self: end; text-align: right; }
    .c-s { grid-column: 2; grid-row: 3; text-align: center; }
    .c-w { grid-column: 1; grid-row: 2; align-self: center; }
    .lens-bar { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 10px 16px; border-top: 1px solid var(--line); }
    .hint { margin: 0; max-width: 56ch; color: var(--muted); font-size: 11px; letter-spacing: 0.04em; line-height: 1.45; text-align: right; }
    .lens-tools { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
    .map-mode { display: flex; gap: 6px; align-items: center; padding-right: 16px; border-right: 1px solid var(--line); }
    .map-mode button { min-height: 36px; border-radius: 999px; padding: 6px 12px; }
    .lens-controls { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .lens-controls > button { border-radius: 10px; min-height: 36px; }
    aside { overflow: hidden; border-left: 1px solid var(--line); padding: 0; background: var(--panel); display: flex; min-width: 0; min-height: 0; }
    .aside-shell { display: grid; grid-template-columns: minmax(0, 1fr) 56px; flex: 1; min-width: 0; min-height: 0; width: 100%; }
    .aside-tabs { display: flex; flex-direction: column; gap: 6px; padding: 12px 8px; border-left: 1px solid var(--line); background: rgba(0, 0, 0, 0.18); }
    .aside-tabs button {
      position: relative;
      border: 1px solid transparent;
      background: transparent;
      border-radius: 12px;
      width: 40px;
      height: 40px;
      padding: 0;
      color: var(--muted);
      display: grid;
      place-items: center;
      transition: border-color 160ms ease, background-color 160ms ease, color 160ms ease;
    }
    .aside-tabs button svg { width: 18px; height: 18px; display: block; }
    .aside-tabs button:hover { border-color: rgba(0, 242, 254, 0.4); color: var(--ink); }
    .aside-tabs button.is-on { border-color: var(--cyan); color: var(--cyan); background: rgba(0, 242, 254, 0.08); }
    .aside-tabs .tab-count {
      position: absolute;
      top: -2px;
      right: -2px;
      min-width: 1.15em;
      padding: 0 4px;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: var(--panel);
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 9px;
      line-height: 1.4;
      color: var(--ink);
    }
    .aside-tabs button.is-on .tab-count { border-color: rgba(0, 242, 254, 0.45); color: var(--cyan); }
    .aside-panels { min-width: 0; min-height: 0; overflow: auto; overflow-x: hidden; padding: 16px 18px 24px; scroll-padding-top: 16px; }
    .aside-panels > [role="tabpanel"][hidden] { display: none !important; }
    .panel-stack { display: grid; gap: 4px; min-width: 0; max-width: 100%; }
    h2 { margin: 0 0 12px; font-size: 12px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
    .verdict { border: 1px solid var(--line); border-radius: 16px; padding: 14px; margin: 0 0 18px; }
    .verdict-fix { border-color: rgba(255, 176, 32, 0.7); }
    .verdict-passed { border-color: rgba(0, 242, 254, 0.7); }
    .verdict-review { border-color: rgba(210, 180, 255, 0.7); }
    .verdict-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin: 2px 0 8px; }
    .verdict-row b { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 40px; line-height: 1; font-weight: 500; letter-spacing: -0.05em; }
    .verdict-label { font-size: 13px; letter-spacing: 0.12em; text-transform: uppercase; }
    .verdict-fix .verdict-row b, .verdict-fix .verdict-label { color: var(--amber); }
    .verdict-passed .verdict-row b, .verdict-passed .verdict-label { color: var(--cyan); }
    .verdict-review .verdict-row b, .verdict-review .verdict-label { color: var(--violet-ink); }
    .verdict .quiet { margin: 0; font-size: 13px; }
    .change-summary { border: 1px solid var(--line); border-radius: 16px; padding: 14px; margin: 0 0 18px; background: rgba(255, 255, 255, 0.03); }
    .change-summary h2 { margin: 0 0 8px; }
    .change-summary .headline { margin: 0 0 8px; font-size: 14px; line-height: 1.45; }
    .change-summary ul { margin: 0; padding: 0 0 0 18px; display: grid; gap: 4px; }
    .change-summary li { color: var(--muted); font-size: 13px; line-height: 1.4; }
    .legend, .units { list-style: none; padding: 0; margin: 0 0 16px; }
    .impact-breakdown { margin: 0 0 16px; display: grid; gap: 4px; font-size: 12px; color: var(--muted); }
    .impact-breakdown-lead { margin: 0; line-height: 1.45; }
    .impact-breakdown span { font-family: "JetBrains Mono", ui-monospace, monospace; color: var(--ink); }
    .surface { width: 100%; height: auto; display: block; margin: 0 0 4px; }
    .surface .guide { fill: none; stroke: rgba(232, 238, 248, 0.2); stroke-width: 1; }
    .surface .axis { stroke: rgba(232, 238, 248, 0.16); stroke-width: 1; }
    .surface .value { stroke: #00F2FE; stroke-width: 1.75; }
    .surface .axis-name { font-family: "IBM Plex Sans", "Segoe UI", sans-serif; font-size: 11px; fill: #A8B3C7; letter-spacing: 0.06em; }
    .surface .axis-value { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 13px; font-weight: 500; }
    .legend { display: flex; flex-wrap: wrap; gap: 10px 14px; }
    .legend li { display: flex; align-items: center; gap: 8px; color: var(--muted); font-size: 12px; }
    .legend b { color: var(--ink); font-weight: 500; }
    .shape { width: 9px; height: 9px; display: inline-block; background: currentColor; }
    .shape.logic { color: var(--cyan); border-radius: 50%; }
    .shape.contract { color: var(--violet-ink); transform: rotate(45deg); }
    .shape.text { color: #C5D0E2; border-radius: 2px; }
    .shape.orbit { color: #7E8BA3; border-radius: 50%; background: transparent; box-shadow: inset 0 0 0 1.5px currentColor; }
    .shape.finding { color: var(--amber); border-radius: 50%; }
    .unit-fold { margin: 0 0 18px; }
    summary { display: inline-flex; border-radius: 10px; }
    .units { margin-top: 10px; display: grid; gap: 8px; }
    .units li { display: grid; gap: 2px; font-size: 13px; }
    .units em, .quiet, .symbols small, .tree-file-name { color: var(--muted); font-style: normal; }
    .units em, .tree-file-name { font-size: 12px; }
    .symbol-meta { display: inline-flex; gap: 8px; align-items: baseline; flex: 0 0 auto; margin-left: auto; font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 11px; font-variant-numeric: tabular-nums; }
    .symbol-meta .add { color: #7ee787; }
    .symbol-meta .del { color: #ff9b94; }
    .symbol-meta .cx, .symbol-meta em { color: var(--violet-ink); font-style: normal; }
    #detail { border: 1px solid var(--line); border-radius: 16px; padding: 14px; margin: 0; background: rgba(255, 255, 255, 0.03); min-width: 0; max-width: 100%; overflow-wrap: anywhere; word-break: break-word; }
    #detail h2 { color: var(--ink); letter-spacing: -0.03em; text-transform: none; font-size: 22px; margin: 4px 0; overflow-wrap: anywhere; word-break: break-word; }
    #detail .eyebrow { margin-bottom: 4px; }
    #detail .mono, #detail p { white-space: normal; overflow-wrap: anywhere; word-break: break-word; }
    #detail .map-paths { display: grid; gap: 6px; margin: 8px 0 0; min-width: 0; }
    #detail .map-paths .mono { margin: 0; }
    #detail .map-cusp-lens { margin: 12px 0 0; padding: 12px 14px; border: 1px solid rgba(255, 176, 32, 0.45); border-radius: 14px; background: rgba(255, 176, 32, 0.06); }
    #detail .map-cusp-lens.sev-critical { border-color: rgba(255, 176, 32, 0.7); }
    #detail .map-cusp-lens.sev-high { border-color: rgba(210, 180, 255, 0.55); background: rgba(127, 0, 255, 0.08); }
    #detail .map-cusp-crumb { margin: 0 0 8px; font-size: 11px; line-height: 1.45; color: var(--muted); }
    #detail .map-cusp-hint { margin: 0 0 10px; font-size: 12px; line-height: 1.45; }
    #detail .map-cusp-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    #detail .map-cusp-id { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 12px; font-weight: 560; }
    #detail .map-cusp-sev { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
    #detail .map-cusp-cat { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--violet-ink); border: 1px solid var(--line); border-radius: 999px; padding: 2px 8px; }
    #detail .map-cusp-lens.sev-critical .map-cusp-sev { color: var(--amber); }
    #detail .map-cusp-lens.sev-high .map-cusp-sev { color: var(--violet-ink); }
    #detail .map-cusp-lead { margin: 8px 0 0; font-size: 13px; line-height: 1.45; }
    #detail .map-cusp-quote { margin: 10px 0 0; }
    #detail .map-cusp-quote h3 { margin: 0 0 6px; font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
    #detail .map-cusp-quote pre { margin: 0; padding: 8px 10px; border-radius: 10px; background: rgba(0, 0, 0, 0.28); font: 11px/1.45 "JetBrains Mono", ui-monospace, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
    #detail .map-cusp-label { margin: 10px 0 4px; font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
    #detail .map-cusp-peers { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
    #detail .map-cusp-peer { border: 1px solid var(--line); border-radius: 999px; padding: 4px 10px; background: rgba(255, 255, 255, 0.03); color: var(--ink); font-size: 11px; line-height: 1.3; cursor: pointer; max-width: 100%; overflow-wrap: anywhere; }
    #detail .map-cusp-peer:hover { border-color: rgba(0, 242, 254, 0.55); color: var(--cyan); }
    #detail .map-cusp-tools { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    #detail .map-cusp-primary { border: 1px solid rgba(0, 242, 254, 0.55); border-radius: 999px; padding: 6px 12px; background: rgba(0, 242, 254, 0.1); color: var(--cyan); font-size: 12px; cursor: pointer; }
    #detail .map-cusp-primary:hover { background: rgba(0, 242, 254, 0.16); }
    #detail .alert-path { display: block; width: 100%; margin: 0; padding: 0; border: 0; background: transparent; color: var(--cyan); font: 12px/1.4 "JetBrains Mono", ui-monospace, monospace; text-align: left; text-decoration: underline; text-underline-offset: 3px; white-space: normal; overflow-wrap: anywhere; word-break: break-word; cursor: pointer; }
    #detail .alert-path:hover { color: var(--ink); }
    #detail pre { white-space: pre-wrap; margin: 10px 0 0; font: 12px/1.5 "JetBrains Mono", ui-monospace, monospace; background: rgba(0, 0, 0, 0.28); padding: 10px; border-radius: 10px; overflow-wrap: anywhere; word-break: break-word; max-width: 100%; }
    .diff-review { margin-top: 12px; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; min-width: 0; max-width: 100%; }
    .diff-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; border-bottom: 1px solid var(--line); background: rgba(255, 255, 255, 0.03); }
    .diff-head strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 560; }
    .diff-note, .diff-empty { margin: 0; padding: 8px 10px; color: var(--muted); font-size: 12px; }
    .diff-body { max-height: min(62vh, 720px); overflow: auto; background: #070b12; min-width: 0; max-width: 100%; }
    .diff-table { width: max-content; min-width: 100%; max-width: none; border-collapse: collapse; font: 12px/1.55 "JetBrains Mono", ui-monospace, monospace; }
    .diff-table td { padding: 0; vertical-align: top; }
    .diff-table .ln, .diff-table .sign { color: #6d7c93; background: rgba(0, 0, 0, 0.28); user-select: none; text-align: right; }
    .diff-table .ln { min-width: 2.4em; padding: 0 8px; }
    .diff-table .sign { width: 1.2em; padding: 0 4px 0 6px; text-align: center; }
    .diff-table .code { padding: 0 12px 0 8px; white-space: pre; color: #d5deec; }
    .diff-table tr.add { background: rgba(46, 160, 67, 0.22); }
    .diff-table tr.add .sign, .diff-table tr.add .code { color: #7ee787; }
    .diff-table tr.del { background: rgba(248, 81, 73, 0.2); }
    .diff-table tr.del .sign, .diff-table tr.del .code { color: #ffb1ab; }
    .diff-table tr.hunk td { padding: 8px 10px; color: #c5b6e0; background: rgba(127, 0, 255, 0.16); }
    .diff-table tr.is-mark { box-shadow: inset 3px 0 0 var(--cyan); }
    .alert { color: var(--amber); }
    .alerts-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 12px; }
    .alerts-head h2 { margin: 0; }
    .alerts-wrap { margin: 0 0 16px; max-width: 100%; }
    .alerts-table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 12px; }
    .alerts-table th, .alerts-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; min-width: 0; overflow-wrap: anywhere; word-break: break-word; }
    .alerts-table th { color: var(--muted); font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; font-weight: 600; }
    .alerts-table col.col-id { width: 11%; }
    .alerts-table col.col-sev { width: 14%; }
    .alerts-table col.col-summary { width: 47%; }
    .alerts-table col.col-pr { width: 16%; }
    .alerts-table col.col-open { width: 12%; }
    .alerts-table .alert-open-detail { padding: 4px 10px; font-size: 11px; white-space: nowrap; }
    .alerts-detail-nav { display: none; margin: 0 0 12px; }
    .alerts.show-details .alerts-detail-nav { display: block; }
    .alerts-back-summary { font-size: 12px; }
    .alert-card-is-focus { border-color: var(--cyan); box-shadow: 0 0 0 1px rgba(0, 242, 254, 0.35); }
    .alerts-table .pr { line-height: 1.4; white-space: normal; }
    .alerts-table .sev { text-transform: uppercase; letter-spacing: 0.06em; font-size: 11px; color: var(--muted); white-space: nowrap; }
    .alerts-table tr.sev-critical .sev { color: var(--amber); }
    .alerts-table tr.sev-high .sev { color: var(--violet-ink); }
    .alerts-table .summary { line-height: 1.4; white-space: normal; }
    .alerts-detail-view { display: none; gap: 12px; margin: 0; padding: 0; list-style: none; }
    .alerts.show-details .alerts-summary-view { display: none; }
    .alerts.show-details .alerts-detail-view { display: grid; }
    .alert-card { border: 1px solid var(--line); border-radius: 14px; padding: 12px 14px; background: rgba(255, 255, 255, 0.03); }
    .alert-returned { border: 1px solid rgba(255, 176, 32, 0.55); border-radius: 999px; padding: 2px 8px; color: var(--amber); font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; }
    .alert-card-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: 0; padding: 0; }
    .alert-card-id { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 12px; font-weight: 560; }
    .alert-card .sev { text-transform: uppercase; letter-spacing: 0.06em; font-size: 11px; color: var(--muted); }
    .alert-card.sev-critical .sev { color: var(--amber); }
    .alert-card.sev-high .sev { color: var(--violet-ink); }
    .alert-card-pr { margin-left: auto; font-size: 12px; color: var(--muted); line-height: 1.4; white-space: normal; overflow-wrap: anywhere; word-break: break-word; text-align: right; max-width: 100%; }
    .alert-card-lead { margin: 8px 0 0; font-size: 13px; line-height: 1.45; }
    .alert-card-block { margin: 12px 0 0; }
    .alert-card-block h3 { margin: 0 0 6px; font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
    .alert-card-block p { margin: 0; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; word-break: break-word; }
    .alert-card-paths { margin-top: 12px; display: grid; gap: 6px; }
    .alert-card-paths h3 { margin: 0 0 4px; font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
    .alerts-detail-view .alert-path { display: block; width: 100%; margin: 0; padding: 0; border: 0; background: transparent; color: var(--cyan); font: 12px/1.45 "JetBrains Mono", ui-monospace, monospace; text-align: left; text-decoration: underline; text-underline-offset: 3px; white-space: normal; overflow-wrap: anywhere; word-break: break-word; cursor: pointer; }
    .alerts-detail-view .alert-path:hover { color: var(--ink); }
    .symbol-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 12px; }
    .symbol-head h2 { margin: 0; }
    .view-toggle { display: flex; gap: 6px; }
    .view-toggle button { border-radius: 999px; padding: 4px 10px; font-size: 12px; }
    .view-toggle button.is-on { border-color: var(--cyan); color: var(--cyan); background: rgba(0, 242, 254, 0.08); }
    .finder { width: 100%; margin: 0 0 8px; padding: 8px 10px; border-radius: 10px; border: 1px solid var(--line); background: rgba(0, 0, 0, 0.25); }
    .index { display: grid; gap: 6px; margin: 0; }
    .symbols button { border-radius: 12px; display: flex; align-items: center; gap: 8px; text-align: left; padding: 7px 10px; width: 100%; }
    .symbols button.is-on { border-color: var(--cyan); }
    .symbols i { width: 8px; height: 8px; flex: 0 0 auto; }
    .symbols .spec-logic i { background: var(--cyan); border-radius: 50%; }
    .symbols .spec-contract i { background: var(--violet-ink); transform: rotate(45deg); }
    .symbols .spec-text i { background: #C5D0E2; border-radius: 2px; }
    .symbol-copy { display: grid; flex: 1 1 auto; min-width: 0; }
    .symbols strong { font-weight: 560; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .symbols small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
    .tree { margin: 0; }
    .tree ul { list-style: none; margin: 0; padding: 0 0 0 12px; border-left: 1px solid var(--line); }
    .tree > ul { padding-left: 0; border-left: 0; }
    .tree li { margin: 0; }
    .tree summary { border: 0; background: transparent; padding: 4px 0; color: var(--cyan); font-size: 12px; }
    .tree summary:hover { border-color: transparent; }
    .tree-file-name { display: block; margin: 10px 0 4px; font-family: "JetBrains Mono", ui-monospace, monospace; }
    @media (max-width: 860px) {
      html, body { height: auto; }
      body { display: block; }
      body > header, .meta { align-items: flex-start; flex-direction: column; justify-items: start; }
      .scope-toolbar { flex-direction: column; align-items: stretch; }
      .history-bar { flex: 1 1 auto; max-width: none; border-left: 0; padding: 0; border-top: 1px solid var(--line); padding-top: 10px; }
      main { grid-template-columns: 1fr; }
      .aside-split { display: none; }
      .sky { height: 72vh; }
      aside { border-left: 0; border-top: 1px solid var(--line); min-height: 70vh; }
      .aside-shell { grid-template-columns: 1fr; grid-template-rows: minmax(0, 1fr) auto; }
      .aside-tabs { flex-direction: row; justify-content: center; overflow-x: auto; border-left: 0; border-top: 1px solid var(--line); padding: 8px; }
      .aside-tabs button { flex: 0 0 auto; }
      .hint { display: none; }
    }
    @media (prefers-reduced-motion: reduce) {
      .batch button, .aside-tabs button, .lens-controls button, .view-toggle button, .symbols button, .alerts-head button, .alert-open-detail, .alerts-back-summary, summary { transition: none; }
      .mark { filter: none; }
    }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <svg class="mark" width="42" height="42" viewBox="0 0 36 36" aria-hidden="true">${astroidMarkup(18, 18, 14, 1.4)}</svg>
      <div>
        <p class="eyebrow">AI code review map</p>
        <h1>Astroidal</h1>
        <p class="tagline">Map the blast radius. Score the change. Hand your agent a bug map.</p>
        <p class="roles"><span>Helper</span><span>Map</span><span>Scorer</span></p>
      </div>
    </div>
    <div class="meta">
      <p class="tier tier-${escapeHtml(graph.summary.riskTier)}">${escapeHtml(tierLabel(graph.summary.riskTier))}</p>
      <p class="scope">${escapeHtml(graph.repoName)}</p>
      <p class="scope">${batchLabel} · ${graph.summary.files} files · +${graph.summary.additions} −${graph.summary.deletions}</p>
    </div>
  </header>
  <div class="scope-toolbar">
    <div class="batch" role="toolbar" aria-label="Batch">
      ${allTab}${units}
    </div>
    ${
      history.length > 1
        ? `<div class="history-bar"><label for="history-picker">History</label><select id="history-picker" aria-label="Review history">${history
            .map(
              (entry, index) =>
                `<option value="${escapeHtml(entry.id)}"${index === 0 ? " selected" : ""}>${escapeHtml(entry.label)}</option>`,
            )
            .join("")}</select></div>`
        : ""
    }
  </div>
  <main>
    <section class="sky" tabindex="0" aria-label="Change map. Scroll pans up and down. Shift+scroll pans left and right. Ctrl or Cmd+scroll zooms. Space+drag pans. Arrow keys move. Plus and minus zoom.">
      <p class="sr">${graph.summary.symbols} changed symbols and ${graph.summary.neighbors} neighbors. The main Map view is the agent-authored change mindmap from the review. Sky is the orbital constellation of mapped symbols. A cyan cloud is one directory. A violet dashed cloud is a group named in the review. A line is an import or a call. Logic is a circle, contract is a diamond, text is a square, and orbit neighbors are rings. An orange shape marks a finding on that symbol; one finding can cover several files or symbols. Scroll pans. Shift+scroll pans sideways. Ctrl or Cmd+scroll zooms. Hold Space and drag to pan.</p>
      <canvas id="sky"></canvas>
      <div id="tip" hidden></div>
      <div class="lens-bar">
        <div class="lens-tools">
          <div class="map-mode view-toggle" role="group" aria-label="Constellation layout">
            <button type="button" id="map-mind" class="is-on" aria-pressed="true">Map</button>
            <button type="button" id="map-sky" aria-pressed="false">Sky</button>
          </div>
          <div class="lens-controls" role="group" aria-label="Camera">
            <button type="button" id="lens-in">Lens in</button>
            <button type="button" id="lens-out">Lens out</button>
            <button type="button" id="lens-fit">Fit</button>
          </div>
        </div>
        <p class="hint" id="map-hint">Map: agent change mindmap · Sky: orbital constellation. Scroll pans · Shift+scroll sideways · Ctrl/⌘+scroll zooms · Space+drag pans. Orange = cusp.</p>
      </div>
    </section>
    <button type="button" class="aside-split" id="aside-split" aria-label="Resize review panel" title="Drag to resize"></button>
    <aside aria-label="Review panels" id="review-aside">
      <div class="aside-shell">
        <div class="aside-panels">
          <section id="panel-score" class="panel-stack" role="tabpanel" aria-labelledby="tab-score">
            <div id="review-panel">${scoreCard(review)}</div>
            <div id="summary-panel">${changeSummaryMarkup(graph.changeSummary)}</div>
            <h2>Impact surface</h2>
            <div id="impact-panel">${impactSurface(impact, complexityRaw, review.breakdown)}</div>
            <ul class="legend">
              <li><i class="shape logic" aria-hidden="true"></i> Logic <b>${countSpectral(graph.nodes, "logic")}</b></li>
              <li><i class="shape contract" aria-hidden="true"></i> Contract <b>${countSpectral(graph.nodes, "contract")}</b></li>
              <li><i class="shape text" aria-hidden="true"></i> Text <b>${countSpectral(graph.nodes, "text")}</b></li>
              <li><i class="shape orbit" aria-hidden="true"></i> Orbit</li>
              <li><i class="shape finding" aria-hidden="true"></i> Finding <b>${graph.findings.length}</b></li>
            </ul>
            ${unitScores}
          </section>
          <section id="panel-findings" class="panel-stack" role="tabpanel" aria-labelledby="tab-findings" hidden>
            <div class="alerts-head">
              <h2>Cusp alerts</h2>
            </div>
            <div id="alerts-panel">${alerts}</div>
          </section>
          <section id="panel-lens" class="panel-stack" role="tabpanel" aria-labelledby="tab-lens" hidden>
            <div id="detail"><p class="eyebrow">Lens</p><p>Select a star. Click it again, or the empty sky, to clear it.</p></div>
          </section>
          <section id="panel-symbols" class="panel-stack" role="tabpanel" aria-labelledby="tab-symbols" hidden>
            <div class="symbol-head">
              <h2>Changed symbols</h2>
              <div class="view-toggle" role="group" aria-label="Changed symbols view">
                <button type="button" id="view-tree" class="is-on" aria-pressed="true">Tree</button>
                <button type="button" id="view-list" aria-pressed="false">List</button>
              </div>
            </div>
            <input id="symbol-filter" class="finder" type="search" placeholder="Filter symbols" aria-label="Filter symbols">
            <div class="index symbols" id="symbol-list" hidden>${index || '<p class="quiet">No symbols in this map.</p>'}</div>
            ${tree}
            <p id="index-empty" class="quiet" hidden>No symbol matches.</p>
          </section>
        </div>
        <nav class="aside-tabs" role="tablist" aria-orientation="vertical" aria-label="Review sections">
          <button type="button" role="tab" id="tab-score" class="is-on" data-panel="score" aria-controls="panel-score" aria-selected="true" aria-label="Score" title="Score">${tabIcon("score")}</button>
          <button type="button" role="tab" id="tab-findings" data-panel="findings" aria-controls="panel-findings" aria-selected="false" aria-label="Findings" title="Findings">${tabIcon("findings")}${graph.findings.length > 0 ? `<span class="tab-count" id="findings-count">${graph.findings.length}</span>` : `<span class="tab-count" id="findings-count" hidden>0</span>`}</button>
          <button type="button" role="tab" id="tab-lens" data-panel="lens" aria-controls="panel-lens" aria-selected="false" aria-label="Lens" title="Lens">${tabIcon("lens")}</button>
          <button type="button" role="tab" id="tab-symbols" data-panel="symbols" aria-controls="panel-symbols" aria-selected="false" aria-label="Symbols" title="Symbols">${tabIcon("symbols")}</button>
        </nav>
      </div>
    </aside>
  </main>
  <script type="application/json" id="astroidal-data">${payload}</script>
  ${historyPayload ? `<script type="application/json" id="astroidal-history">${historyPayload}</script>` : ""}
  <script>${script}</script>
</body>
</html>`;
}

function reviewOf(graph: Graph): ReviewScore {
  if (graph.score?.impact && graph.score.breakdown) return graph.score;
  return scoreReview({
    impact: graph.impact,
    findings: graph.findings ?? [],
    reviewed: graph.summary.reviewed === true,
    partial: graph.files.some((file) => file.partial),
    additions: graph.summary.additions,
    deletions: graph.summary.deletions,
    files: graph.summary.files,
    symbols: graph.summary.symbols,
    agentScores: graph.score?.agentScores ?? null,
  });
}

function tabIcon(kind: "score" | "findings" | "lens" | "symbols"): string {
  if (kind === "score")
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M12 3 14.8 9.2 21.5 10 16.6 14.6 18 21.3 12 18 6 21.3 7.4 14.6 2.5 10l6.7-.8L12 3Z"/></svg>';
  if (kind === "findings")
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M12 3 22 20H2L12 3Z"/><path d="M12 10v5"/><circle cx="12" cy="17.5" r="0.8" fill="currentColor" stroke="none"/></svg>';
  if (kind === "lens")
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16.2 16.2 4.3 4.3"/><circle cx="11" cy="11" r="2.2"/></svg>';
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M8 5h11M8 12h11M8 19h11"/><circle cx="4.5" cy="5" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.5" cy="19" r="1.2" fill="currentColor" stroke="none"/></svg>';
}

function batchUnitButton(graph: Graph, unit: GraphUnit): string {
  const findings = graph.findings.filter(
    (finding) => finding.pr === unit.label,
  ).length;
  return batchFilterButton({
    id: unit.id,
    label: unit.label,
    score: unit.score,
    findings,
    pressed: false,
  });
}

function batchFilterButton(input: {
  id: string;
  label: string;
  score?: ReviewScore;
  findings: number;
  pressed: boolean;
}): string {
  const score = input.score;
  const verdict = score ? verdictLabel(score.verdict) : "";
  const scoreLine = score
    ? `<span class="batch-score">${score.value} · ${escapeHtml(verdict)}</span>`
    : "";
  const findingLine = `<span class="batch-findings">${input.findings} finding${input.findings === 1 ? "" : "s"}</span>`;
  const verdictClass = score ? ` verdict-${score.verdict}` : "";
  const on = input.pressed ? " is-on" : "";
  const aria = score
    ? `${input.label}, score ${score.value}, ${verdict}, ${input.findings} findings`
    : input.label;
  return `<button type="button" class="batch-unit${verdictClass}${on}" data-filter="${escapeHtml(input.id)}" aria-pressed="${input.pressed ? "true" : "false"}" aria-label="${escapeHtml(aria)}"><span class="batch-label">${escapeHtml(input.label)}</span>${scoreLine}${findingLine}</button>`;
}

function alertPathButtons(finding: RankedFinding): string {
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
  return locations
    .map((location) => {
      const line = location.line == null ? "" : `:${location.line}`;
      const symbol = location.symbol ? ` (${escapeHtml(location.symbol)})` : "";
      const label = `${location.path}${line}${location.symbol ? ` (${location.symbol})` : ""}`;
      return `<button type="button" class="alert-path" data-alert-path="${escapeHtml(location.path)}" data-alert-line="${location.line ?? ""}" data-alert-id="${escapeHtml(finding.id)}" title="${escapeHtml(label)}" aria-label="Open ${escapeHtml(location.path)} in the lens">${escapeHtml(location.path)}${line}${symbol}</button>`;
    })
    .join("");
}

function alertCardMarkup(finding: RankedFinding): string {
  const paths = alertPathButtons(finding);
  const lead = finding.summary || finding.description;
  const returned =
    finding.returned && finding.returnedFromHead
      ? `<span class="alert-returned">Returned · ${escapeHtml(finding.returnedFromHead.slice(0, 7))}</span>`
      : "";
  return `<article class="alert-card sev-${finding.severity}" id="alert-card-${escapeHtml(finding.id)}" aria-labelledby="alert-${escapeHtml(finding.id)}-id"><header class="alert-card-head"><span class="alert-card-id" id="alert-${escapeHtml(finding.id)}-id">${escapeHtml(finding.id)}</span><span class="sev">${escapeHtml(finding.severity)}</span>${returned}<span class="alert-card-pr">${escapeHtml(finding.pr)}</span></header><p class="alert-card-lead">${escapeHtml(lead)}</p><section class="alert-card-block"><h3>Issue</h3><p>${escapeHtml(finding.description)}</p></section><section class="alert-card-block"><h3>Recommendation</h3><p>${escapeHtml(finding.recommendation)}</p></section><section class="alert-card-paths"><h3>Path</h3>${paths}</section></article>`;
}

function summaryWithReturned(finding: RankedFinding): string {
  const base = finding.summary || finding.description;
  if (!finding.returned || !finding.returnedFromHead) return base;
  return `Returned (${finding.returnedFromHead.slice(0, 7)}). ${base}`;
}

function alertsMarkup(findings: RankedFinding[]): string {
  if (findings.length === 0)
    return '<p class="quiet">No cusp alerts on this map.</p>';
  const rows = findings
    .map((finding) => {
      const summary = summaryWithReturned(finding);
      return `<tr class="sev-${finding.severity}"><td>${escapeHtml(finding.id)}</td><td class="sev">${escapeHtml(finding.severity)}</td><td class="summary">${escapeHtml(summary)}</td><td class="pr">${escapeHtml(finding.pr)}</td><td><button type="button" class="alert-open-detail" data-alert-open="${escapeHtml(finding.id)}" aria-label="Open detail for ${escapeHtml(finding.id)}">Detail</button></td></tr>`;
    })
    .join("");
  const cards = findings.map(alertCardMarkup).join("");
  const cols =
    '<colgroup><col class="col-id"><col class="col-sev"><col class="col-summary"><col class="col-pr"><col class="col-open"></colgroup>';
  return `<div class="alerts-wrap alerts" id="alerts-table-wrap"><div class="alerts-detail-nav"><button type="button" class="alerts-back-summary" id="alerts-back-summary">Summary list</button></div><div class="alerts-summary-view"><table class="alerts-table">${cols}<thead><tr><th scope="col">ID</th><th scope="col">Severity</th><th scope="col" class="summary-col">Summary</th><th scope="col" class="pr-col">PR</th><th scope="col" class="open-col"><span class="sr">Detail</span></th></tr></thead><tbody>${rows}</tbody></table></div><div class="alerts-detail-view">${cards}</div></div>`;
}

function symbolButton(
  entry: { node: GraphNode; index: number },
  showPath: boolean,
): string {
  const { node, index } = entry;
  const meta = showPath
    ? `<small>${escapeHtml(node.path)}:${node.line}</small>`
    : "";
  const search = escapeHtml(`${node.name} ${node.path}`);
  return `<button type="button" class="spec-${node.spectral}" data-index="${index}" data-search="${search}"><i aria-hidden="true"></i><span class="symbol-copy"><strong>${escapeHtml(node.name)}</strong>${meta}</span>${symbolStats(node)}</button>`;
}

function symbolStats(node: GraphNode): string {
  const additions = node.additions ?? 0;
  const deletions = node.deletions ?? 0;
  const complexity = node.complexity ?? 0;
  const delta = node.complexityDelta ?? 0;
  const lines =
    additions === 0 && deletions === 0
      ? ""
      : `<span class="add">+${additions}</span><span class="del">−${deletions}</span>`;
  const change = delta === 0 ? "" : ` <em>${signed(delta)}</em>`;
  const label = `${additions} added, ${deletions} deleted, complexity ${complexity}${delta === 0 ? "" : `, delta ${signed(delta)}`}`;
  return `<span class="symbol-meta" title="${escapeHtml(label)}">${lines}<span class="cx">complexity ${complexity}${change}</span></span>`;
}

function symbolTree(
  entries: Array<{ node: GraphNode; index: number }>,
): string {
  if (entries.length === 0)
    return '<div class="tree symbols" id="symbol-tree"><p class="quiet">No symbols in this map.</p></div>';
  const root = treeBranch();
  for (const entry of entries) {
    const parts = entry.node.path.split("/").filter(Boolean);
    const file = parts.pop() ?? entry.node.path;
    let branch = root;
    for (const part of parts) {
      const next = branch.dirs.get(part) ?? treeBranch();
      branch.dirs.set(part, next);
      branch = next;
    }
    const list = branch.files.get(file) ?? [];
    list.push(entry);
    branch.files.set(file, list);
  }
  return `<div class="tree symbols" id="symbol-tree">${renderTree(root)}</div>`;
}

function treeBranch(): {
  dirs: Map<string, ReturnType<typeof treeBranch>>;
  files: Map<string, Array<{ node: GraphNode; index: number }>>;
} {
  return { dirs: new Map(), files: new Map() };
}

function renderTree(branch: {
  dirs: Map<string, ReturnType<typeof treeBranch>>;
  files: Map<string, Array<{ node: GraphNode; index: number }>>;
}): string {
  const dirs = [...branch.dirs.entries()].sort(([left], [right]) =>
    left.localeCompare(right),
  );
  const files = [...branch.files.entries()].sort(([left], [right]) =>
    left.localeCompare(right),
  );
  const items = [
    ...dirs.map(
      ([name, child]) =>
        `<li><details open><summary>${escapeHtml(name)}</summary>${renderTree(child)}</details></li>`,
    ),
    ...files.map(
      ([name, group]) =>
        `<li class="tree-file"><span class="tree-file-name">${escapeHtml(name)}</span>${group.map((entry) => symbolButton(entry, false)).join("")}</li>`,
    ),
  ];
  return `<ul>${items.join("")}</ul>`;
}

function scoreCard(score: ReviewScore): string {
  const label = verdictLabel(score.verdict);
  return `<section class="verdict verdict-${score.verdict}" aria-label="Astroidal score ${score.value}, ${label}"><p class="eyebrow">Astroidal score</p><p class="verdict-row"><b>${score.value}</b><span class="verdict-label">${label}</span></p><p class="quiet">${escapeHtml(score.reason)}</p></section>`;
}

function changeSummaryMarkup(
  summary: ChangeSummary | null | undefined,
): string {
  if (!summary)
    return '<p class="quiet" id="change-summary-empty">No change summary yet.</p>';
  const bullets =
    summary.bullets.length === 0
      ? ""
      : `<ul>${summary.bullets.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
  return `<section class="change-summary" aria-label="Change summary"><h2>Changes</h2><p class="headline">${escapeHtml(summary.headline)}</p>${bullets}</section>`;
}

function impactSurface(
  impact: MergedImpact | ImpactScores,
  complexityRaw: number,
  breakdown?: ImpactBreakdown,
): string {
  const blast = clampScore(impact.blastRadius);
  const complexity = clampScore(impact.complexityDelta);
  const security = clampScore(impact.securityExposure);
  const performance = clampScore(impact.performanceImpact);
  const guide = astroidPath(160, 156, 108, 100, 100, 100, 100);
  const value = astroidPath(
    160,
    156,
    108,
    blast,
    complexity,
    security,
    performance,
  );
  const explanation = breakdown
    ? `<div class="impact-breakdown" aria-label="Impact score breakdown">
      <p class="impact-breakdown-lead">Each axis blends static map analysis with review uncertainty (100 − confidence). Low confidence can lift a score even when structural reads 0.</p>
      <p>Blast <span>${breakdown.blast.merged}</span> — ${escapeHtml(impactAxisBreakdownDetail(breakdown.blast, "blast"))}</p>
      <p>Complexity <span>${breakdown.complexity.merged}</span> — ${escapeHtml(impactAxisBreakdownDetail(breakdown.complexity, "complexity"))}</p>
      <p>Security <span>${breakdown.security.merged}</span> — ${escapeHtml(impactAxisBreakdownDetail(breakdown.security, "security"))}</p>
      <p>Performance <span>${breakdown.performance.merged}</span> — ${escapeHtml(impactAxisBreakdownDetail(breakdown.performance, "performance"))}</p>
    </div>`
    : "";
  return `<svg class="surface" viewBox="0 0 320 312" role="img" aria-label="Impact surface. Blast ${blast}. Complexity ${signed(complexityRaw)}. Security ${security}. Performance ${performance}.">
    <defs><radialGradient id="astroid-fill" cx="50%" cy="50%" r="65%"><stop offset="0%" stop-color="#7F00FF" stop-opacity="0.45" /><stop offset="78%" stop-color="#00F2FE" stop-opacity="0.16" /></radialGradient></defs>
    <path class="guide" d="${guide}" />
    <line class="axis" x1="160" y1="48" x2="160" y2="264" />
    <line class="axis" x1="52" y1="156" x2="268" y2="156" />
    <path class="value" d="${value}" fill="url(#astroid-fill)" />
    ${cuspMark(160 + (blast / 100) * 108, 156, "#00F2FE")}
    ${cuspMark(160, 156 - (complexity / 100) * 108, "#D2B4FF")}
    ${cuspMark(160 - (security / 100) * 108, 156, "#FFB020")}
    ${cuspMark(160, 156 + (performance / 100) * 108, "#9AF7FF")}
    <text class="axis-name" x="160" y="22" text-anchor="middle">Complexity</text>
    <text class="axis-value" x="160" y="40" text-anchor="middle" fill="#D2B4FF">${signed(complexityRaw)}</text>
    <text class="axis-name" x="276" y="150" text-anchor="start">Blast</text>
    <text class="axis-value" x="276" y="168" text-anchor="start" fill="#00F2FE">${blast}</text>
    <text class="axis-name" x="44" y="150" text-anchor="end">Security</text>
    <text class="axis-value" x="44" y="168" text-anchor="end" fill="#FFB020">${security}</text>
    <text class="axis-name" x="160" y="286" text-anchor="middle">Performance</text>
    <text class="axis-value" x="160" y="304" text-anchor="middle" fill="#9AF7FF">${performance}</text>
  </svg>${explanation}`;
}

function cuspMark(x: number, y: number, color: string): string {
  return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="${color}" />`;
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function astroidPath(
  cx: number,
  cy: number,
  maxR: number,
  right: number,
  top: number,
  left: number,
  bottom: number,
): string {
  const commands: string[] = [];
  const steps = 128;
  for (let index = 0; index <= steps; index += 1) {
    const turn = (index / steps) * Math.PI * 2;
    const cosine = Math.cos(turn);
    const sine = Math.sin(turn);
    const horizontal = (cosine >= 0 ? right : left) / 100;
    const vertical = (sine >= 0 ? bottom : top) / 100;
    const x =
      cx + Math.sign(cosine) * Math.abs(cosine) ** 3 * horizontal * maxR;
    const y = cy + Math.sign(sine) * Math.abs(sine) ** 3 * vertical * maxR;
    commands.push(`${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return `${commands.join(" ")} Z`;
}

function tierLabel(tier: string): string {
  if (tier === "full") return "Full review";
  if (tier === "lite") return "Lite review";
  return "Light pass";
}

function astroidMarkup(
  cx: number,
  cy: number,
  radius: number,
  stroke: number,
): string {
  const commands: string[] = [];
  for (let index = 0; index <= 96; index += 1) {
    const turn = (index / 96) * Math.PI * 2;
    const x = cx + radius * Math.cos(turn) ** 3;
    const y = cy + radius * Math.sin(turn) ** 3;
    commands.push(`${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return `<path d="${commands.join(" ")} Z" fill="none" stroke="#00F2FE" stroke-width="${stroke}" />`;
}

function faviconDataUri(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0C111C"/>${astroidMarkup(32, 32, 22, 3)}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function countSpectral(
  nodes: GraphNode[],
  spectral: GraphNode["spectral"],
): number {
  return nodes.filter(
    (node) => node.role === "changed" && node.spectral === spectral,
  ).length;
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function loadSky(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const candidate of [
    join(here, "sky-script.js"),
    join(here, "..", "src", "sky-script.js"),
  ]) {
    try {
      return readFileSync(candidate, "utf8");
    } catch {
      continue;
    }
  }
  throw new Error(
    "Astroidal could not find sky-script.js next to the compiled CLI.",
  );
}
