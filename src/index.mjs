#!/usr/bin/env node

import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const ROOT_DIR = findWorkspaceRoot(PACKAGE_DIR) ?? PACKAGE_DIR;

const MODES = ["structural", "conceptual"];
const GATES = ["rag", "intent", "generate", "sympy_verify", "re_solve", "objective_map"];
const DEMO_UNITS = [
  {
    grade: 1,
    category: "수와 연산",
    code: "9수01-01",
    name: "소인수분해",
    achievement: "소인수분해의 뜻을 알고 자연수를 소인수분해한다.",
  },
  {
    grade: 3,
    category: "수와 연산",
    code: "9수01-05",
    name: "제곱근과 실수",
    achievement: "제곱근의 뜻과 실수의 분류를 이해한다.",
  },
  {
    grade: 1,
    category: "문자와 식",
    code: "9수02-01",
    name: "문자의 사용과 식",
    achievement: "문자를 사용하여 수량 관계를 식으로 나타낸다.",
  },
  {
    grade: 1,
    category: "문자와 식",
    code: "9수02-03",
    name: "일차방정식",
    achievement: "등식의 성질을 이해하고 일차방정식의 해를 구한다.",
  },
  {
    grade: 2,
    category: "문자와 식",
    code: "9수02-06",
    name: "일차부등식",
    achievement: "부등식의 성질을 이해하고 일차부등식의 해를 구한다.",
  },
  {
    grade: 2,
    category: "문자와 식",
    code: "9수02-07",
    name: "연립일차방정식",
    achievement: "미지수가 두 개인 연립일차방정식의 해를 구한다.",
  },
  {
    grade: 3,
    category: "문자와 식",
    code: "9수02-08",
    name: "다항식의 곱셈과 인수분해",
    achievement: "다항식의 곱셈공식과 인수분해 공식을 이해한다.",
  },
  {
    grade: 3,
    category: "문자와 식",
    code: "9수02-09",
    name: "이차방정식",
    achievement: "이차방정식의 해를 인수분해 · 근의 공식으로 구한다.",
  },
  {
    grade: 3,
    category: "문자와 식",
    code: "9수02-10",
    name: "이차방정식의 활용",
    achievement: "이차방정식을 활용하여 다양한 문제를 해결한다.",
  },
  {
    grade: 2,
    category: "함수",
    code: "9수03-02",
    name: "일차함수와 그래프",
    achievement: "일차함수의 그래프의 성질과 식을 구한다.",
  },
  {
    grade: 3,
    category: "함수",
    code: "9수03-04",
    name: "이차함수와 그래프",
    achievement: "이차함수의 그래프의 성질과 식을 구한다.",
  },
  {
    grade: 3,
    category: "기하",
    code: "9수04-05",
    name: "삼각비",
    achievement: "직각삼각형에서 삼각비의 값을 구하고 활용한다.",
  },
];

const HELP = `OpenMathBench

Usage:
  pnpm -F @openmath/openmathbench bench -- [options]

Options:
  --system <name=url>        Agent-compatible benchmark system. Repeatable.
                             Default: openmath=http://localhost:31415
  --public-bench <a|b|c|d>  Public LLM bench context row: bench|model|score|source. Repeatable.
  --repeats <int>           Repeats per (system, unit, mode). Default: 5
  --concurrency <int>       Parallel in-flight requests. Default: 3
  --timeout-ms <int>        Per-request timeout. Default: 240000
  --dims <csv>              Evaluation dimension IDs. Default: A,C
  --only <csv>              Unit code subset. Default: all 12 demo-safe units
  --modes <csv>             structural,conceptual subset. Default: structural,conceptual
  --out-dir <path>          Report dir relative to repo root. Default: reports/openmathbench
  --dry-run                 Generate deterministic fixture rows without network calls
  --help                    Show this message

Outputs:
  openmathbench-<timestamp>.json
  openmathbench-<timestamp>.jsonl
  openmathbench-<timestamp>.md
`;

await main();

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }

  const selectedUnits = selectUnits(options.only);
  const tasks = buildTasks(options.systems, selectedUnits, options.modes, options.repeats);
  const startedAt = new Date();
  const rows = await runPool(tasks, options.concurrency, (task) => runTask(task, options));
  const finishedAt = new Date();
  const report = {
    product: "OpenMathBench",
    schema_version: "0.1.0",
    dry_run: options.dryRun,
    started_at: startedAt.toISOString(),
    finished_at: finishedAt.toISOString(),
    repeats: options.repeats,
    concurrency: options.concurrency,
    timeout_ms: options.timeoutMs,
    dims: options.dims,
    modes: options.modes,
    systems: options.systems,
    public_benchmarks: options.publicBenchmarks,
    total: rows.length,
    rows,
  };

  const stamp = startedAt.toISOString().replaceAll(":", "").replaceAll(".", "");
  const outDir = resolve(ROOT_DIR, options.outDir);
  await mkdir(outDir, { recursive: true });
  const jsonPath = join(outDir, `openmathbench-${stamp}.json`);
  const jsonlPath = join(outDir, `openmathbench-${stamp}.jsonl`);
  const mdPath = join(outDir, `openmathbench-${stamp}.md`);
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(jsonlPath, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
  await writeFile(mdPath, renderMarkdown(report));

  const metrics = summarizeBySystem(rows);
  for (const metric of metrics) {
    console.log(
      `${metric.system}: verified ${metric.verified}/${metric.total} (${formatPercent(metric.verified, metric.total)}), ` +
        `warning ${metric.warning}, rejected ${metric.rejected}, missing ${metric.missing}`,
    );
  }
  console.log(`json:  ${jsonPath}`);
  console.log(`jsonl: ${jsonlPath}`);
  console.log(`md:    ${mdPath}`);
}

function parseArgs(args) {
  const parsed = {
    systems: [],
    publicBenchmarks: [],
    repeats: 5,
    concurrency: 3,
    timeoutMs: 240_000,
    dims: ["A", "C"],
    only: new Set(),
    modes: [...MODES],
    outDir: "reports/openmathbench",
    dryRun: false,
    help: false,
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const next = args[index + 1];
    if (arg === "--") {
      continue;
    } else if (arg === "--help" || arg === "-h") {
      parsed.help = true;
    } else if (arg === "--dry-run") {
      parsed.dryRun = true;
    } else if (arg === "--system" && next !== undefined) {
      parsed.systems.push(parseSystem(next));
      index += 1;
    } else if (arg === "--public-bench" && next !== undefined) {
      parsed.publicBenchmarks.push(parsePublicBenchmark(next));
      index += 1;
    } else if (arg === "--repeats" && next !== undefined) {
      parsed.repeats = parsePositiveInt(next, "repeats");
      index += 1;
    } else if (arg === "--concurrency" && next !== undefined) {
      parsed.concurrency = parsePositiveInt(next, "concurrency");
      index += 1;
    } else if (arg === "--timeout-ms" && next !== undefined) {
      parsed.timeoutMs = parsePositiveInt(next, "timeout-ms");
      index += 1;
    } else if (arg === "--dims" && next !== undefined) {
      parsed.dims = parseCsv(next);
      index += 1;
    } else if (arg === "--only" && next !== undefined) {
      parsed.only = new Set(parseCsv(next));
      index += 1;
    } else if (arg === "--modes" && next !== undefined) {
      parsed.modes = parseModes(next);
      index += 1;
    } else if (arg === "--out-dir" && next !== undefined) {
      parsed.outDir = next;
      index += 1;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg ?? ""}`);
    }
  }

  if (parsed.systems.length === 0) {
    parsed.systems.push({ name: "openmath", endpoint: "http://localhost:31415" });
  }
  return parsed;
}

function findWorkspaceRoot(startDir) {
  let current = startDir;
  for (;;) {
    if (existsSync(join(current, "pnpm-workspace.yaml"))) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function parseSystem(raw) {
  const eq = raw.indexOf("=");
  if (eq <= 0 || eq === raw.length - 1) {
    throw new Error(`--system must be name=url, got ${raw}`);
  }
  const name = raw.slice(0, eq).trim();
  const endpoint = raw.slice(eq + 1).trim();
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
    throw new Error(`System name must contain only letters, digits, _, -, got ${name}`);
  }
  new URL(endpoint);
  return { name, endpoint };
}

function parsePublicBenchmark(raw) {
  const parts = raw.split("|").map((part) => part.trim());
  if (parts.length !== 4 || parts.some((part) => part.length === 0)) {
    throw new Error("--public-bench must be bench|model|score|source");
  }
  return {
    benchmark: parts[0],
    model: parts[1],
    score: parts[2],
    source: parts[3],
  };
}

function parseModes(raw) {
  const modes = parseCsv(raw);
  for (const mode of modes) {
    if (!MODES.includes(mode)) throw new Error(`Invalid mode: ${mode}`);
  }
  return modes;
}

function parseCsv(raw) {
  const values = raw.split(",").map((item) => item.trim()).filter(Boolean);
  if (values.length === 0) throw new Error("CSV option cannot be empty");
  return values;
}

function parsePositiveInt(raw, name) {
  const value = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`--${name} must be a positive integer`);
  }
  return value;
}

function selectUnits(only) {
  const units = only.size === 0 ? DEMO_UNITS : DEMO_UNITS.filter((unit) => only.has(unit.code));
  if (units.length === 0) {
    throw new Error(`No benchmark units selected. Known units: ${DEMO_UNITS.map((unit) => unit.code).join(", ")}`);
  }
  return units;
}

function buildTasks(systems, units, modes, repeats) {
  const tasks = [];
  for (const system of systems) {
    for (let run = 1; run <= repeats; run += 1) {
      for (const unit of units) {
        for (const mode of modes) {
          tasks.push({ system, unit, mode, run });
        }
      }
    }
  }
  return tasks;
}

async function runPool(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function next() {
    for (;;) {
      const current = cursor;
      cursor += 1;
      if (current >= items.length) return;
      results[current] = await worker(items[current]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => next()));
  return results;
}

async function runTask(task, options) {
  if (options.dryRun) return dryRunRow(task);
  const startedAt = Date.now();
  const errors = [];
  let candidates = [];
  try {
    const response = await fetch(`${task.system.endpoint.replace(/\/$/, "")}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({
        grade: task.unit.grade,
        topic: task.unit.code,
        topic_name: task.unit.name,
        mode: task.mode,
        dims: options.dims,
        source_problem_text: task.unit.achievement,
      }),
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    if (!response.ok) {
      return buildRow(task, startedAt, null, { kind: "http", message: `${response.status} ${response.statusText}` });
    }
    if (response.body === null) {
      return buildRow(task, startedAt, null, { kind: "stream", message: "Response body is empty" });
    }
    await readSse(response.body, (event) => {
      if (event.name === "result" && Array.isArray(event.data)) {
        candidates = event.data;
      } else if (event.name === "error" && isObject(event.data)) {
        errors.push({
          stage: stringField(event.data, "stage") ?? "unknown",
          message: stringField(event.data, "message") ?? "(no message)",
        });
      }
    });
  } catch (error) {
    return buildRow(task, startedAt, null, {
      kind: "exception",
      message: error instanceof Error ? error.message : String(error),
    });
  }
  const problem = pickCanonicalProblem(candidates);
  if (problem === null) {
    const last = errors.at(-1);
    return buildRow(task, startedAt, null, {
      kind: "no-result",
      message: last === undefined ? "No result event arrived" : `${last.stage}: ${last.message}`,
    });
  }
  return buildRow(task, startedAt, problem, null);
}

function dryRunRow(task) {
  const startedAt = Date.now() - 12;
  const isBaseline = /baseline|pure|vanilla|off/i.test(task.system.name);
  const problem = {
    id: `dry-${task.system.name}-${task.unit.code}-${task.mode}-${task.run}`,
    question_latex: `${task.unit.name} dry-run ${task.mode}`,
    answer_latex: isBaseline ? "unverified" : "1",
    verification_status: isBaseline ? "fail" : "pass",
    overall: isBaseline ? "rejected" : "verified",
    gates: GATES.map((gate) => ({
      step: gate,
      status: isBaseline && gate === "objective_map" ? "failed" : "passed",
      duration_ms: 2,
      failure_code: isBaseline && gate === "objective_map" ? "dry_run_baseline_failure" : undefined,
      failure_message: isBaseline && gate === "objective_map" ? "Dry-run fixture for non-verified baseline" : undefined,
    })),
    attempt_count: isBaseline ? 3 : 1,
    generation_model: "dry-run-fixture",
    refined_by: isBaseline ? [] : ["constraint-critic", "refiner"],
    isomorphism: task.mode,
    preserved_dimensions: ["A", "C"],
    source_refs: [`dry-${task.unit.code}`],
  };
  return buildRow(task, startedAt, problem, null);
}

function pickCanonicalProblem(candidates) {
  const objects = candidates.filter(isObject);
  if (objects.length === 0) return null;
  const verified = objects.find((item) => stringField(item, "overall") === "verified");
  return parseWireProblem(verified ?? objects[0]);
}

function parseWireProblem(raw) {
  if (!isObject(raw)) return null;
  return {
    id: stringField(raw, "id") ?? "unknown",
    question_latex: stringField(raw, "question_latex") ?? "",
    answer_latex: stringField(raw, "answer_latex") ?? "",
    verification_status: parseVerificationStatus(stringField(raw, "verification_status")),
    overall: parseOverall(stringField(raw, "overall")),
    gates: parseGates(raw.gates),
    attempt_count: numberField(raw, "attempt_count") ?? null,
    generation_model: stringField(raw, "generation_model") ?? "unknown",
    refined_by: stringArrayField(raw, "refined_by"),
    isomorphism: parseMode(stringField(raw, "isomorphism")),
    preserved_dimensions: stringArrayField(raw, "preserved_dimensions"),
    source_refs: stringArrayField(raw, "source_refs"),
  };
}

function parseGates(raw) {
  if (!Array.isArray(raw)) return [];
  const gates = [];
  for (const item of raw) {
    if (!isObject(item)) continue;
    const step = stringField(item, "step");
    const status = stringField(item, "status");
    if (!GATES.includes(step) || !["passed", "failed", "skipped", "unverified"].includes(status)) continue;
    gates.push({
      step,
      status,
      duration_ms: numberField(item, "duration_ms") ?? 0,
      failure_code: stringField(item, "failure_code") ?? undefined,
      failure_message: stringField(item, "failure_message") ?? undefined,
    });
  }
  return gates;
}

function parseVerificationStatus(raw) {
  return raw === "pass" || raw === "partial" || raw === "fail" ? raw : "missing";
}

function parseOverall(raw) {
  return raw === "verified" || raw === "rejected" || raw === "warning" ? raw : "missing";
}

function parseMode(raw) {
  return raw === "structural" || raw === "conceptual" ? raw : "missing";
}

function buildRow(task, startedAtMs, problem, failure) {
  const gateMap = Object.fromEntries(GATES.map((gate) => [gate, "unverified"]));
  const gates = problem?.gates ?? [];
  for (const gate of gates) gateMap[gate.step] = gate.status;
  const failedGate = gates.find((gate) => gate.status === "failed") ?? null;
  const failureCode = failure?.kind ?? failedGate?.failure_code ?? null;
  const failureMessage = failure?.message ?? failedGate?.failure_message ?? null;
  return {
    system: task.system.name,
    endpoint: task.system.endpoint,
    code: task.unit.code,
    grade: task.unit.grade,
    category: task.unit.category,
    name: task.unit.name,
    mode: task.mode,
    run: task.run,
    overall: failure === null ? problem?.overall ?? "missing" : "missing",
    verification_status: failure === null ? problem?.verification_status ?? "missing" : "missing",
    gates: gateMap,
    failed_gate: failedGate?.step ?? null,
    failure_code: failureCode,
    failure_message: failureMessage,
    attempt_count: failure === null ? problem?.attempt_count ?? null : null,
    generation_model: failure === null ? problem?.generation_model ?? "unknown" : "unknown",
    refined_by: failure === null ? problem?.refined_by ?? [] : [],
    duration_ms: Date.now() - startedAtMs,
    question_latex: failure === null ? problem?.question_latex ?? "" : "",
    answer_latex: failure === null ? problem?.answer_latex ?? "" : "",
    source_refs: failure === null ? problem?.source_refs ?? [] : [],
    preserved_dimensions: failure === null ? problem?.preserved_dimensions ?? [] : [],
    error: failure === null ? null : `${failure.kind}: ${failure.message}`,
  };
}

async function readSse(body, onEvent) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const read = await reader.read();
    if (read.done) break;
    buffer += decoder.decode(read.value, { stream: true });
    const frames = buffer.split(/\n\s*\n/u);
    buffer = frames.pop() ?? "";
    for (const frame of frames) {
      const event = parseFrame(frame);
      if (event !== null) onEvent(event);
    }
  }
  buffer += decoder.decode();
  const event = parseFrame(buffer);
  if (event !== null) onEvent(event);
}

function parseFrame(frame) {
  const lines = frame.split("\n");
  const eventLine = lines.find((line) => line.startsWith("event:"));
  const dataLines = lines.filter((line) => line.startsWith("data:"));
  if (eventLine === undefined || dataLines.length === 0) return null;
  const name = eventLine.slice("event:".length).trim();
  const data = dataLines.map((line) => line.slice("data:".length).trim()).join("\n");
  try {
    return { name, data: JSON.parse(data) };
  } catch {
    return { name, data };
  }
}

function summarizeBySystem(rows) {
  const systems = unique(rows.map((row) => row.system));
  return systems.map((system) => {
    const subset = rows.filter((row) => row.system === system);
    return {
      system,
      total: subset.length,
      verified: countWhere(subset, (row) => row.overall === "verified"),
      warning: countWhere(subset, (row) => row.overall === "warning"),
      rejected: countWhere(subset, (row) => row.overall === "rejected"),
      missing: countWhere(subset, (row) => row.overall === "missing"),
      fallback: countWhere(subset, (row) => row.refined_by.includes("deterministic-topic-generator")),
      avgDurationMs: average(subset.map((row) => row.duration_ms)),
      avgAttemptsVerified: average(subset.filter((row) => row.overall === "verified").map((row) => row.attempt_count ?? 0)),
    };
  });
}

function renderMarkdown(report) {
  const rows = report.rows;
  const lines = [];
  lines.push("# OpenMathBench Report", "");
  lines.push("## Run metadata", "");
  lines.push(`- Dry run: ${report.dry_run ? "yes" : "no"}`);
  lines.push(`- Started: ${report.started_at}`);
  lines.push(`- Finished: ${report.finished_at}`);
  lines.push(`- Systems: ${report.systems.map((system) => `${system.name}=${system.endpoint}`).join(", ")}`);
  lines.push(`- Repeats: ${report.repeats}`);
  lines.push(`- Modes: ${report.modes.join(", ")}`);
  lines.push(`- Dims: ${report.dims.join(", ")}`);
  lines.push(`- Total runs: ${report.total}`, "");

  lines.push("## Layer 1 — Public LLM bench context", "");
  if (report.public_benchmarks.length === 0) {
    lines.push("No public LLM benchmark rows were provided. Use `--public-bench \"bench|model|score|source\"` to add model-context evidence.", "");
  } else {
    lines.push("| Benchmark | Model | Score | Source |", "|---|---|---:|---|");
    for (const item of report.public_benchmarks) {
      lines.push(`| ${escapeMd(item.benchmark)} | ${escapeMd(item.model)} | ${escapeMd(item.score)} | ${escapeMd(item.source)} |`);
    }
    lines.push("");
  }

  lines.push("## Layer 2 — OpenMathBench reliability", "");
  lines.push("Primary success is `overall === verified`. Warning rows are exposed separately and do not count as verified yield.", "");
  lines.push("| System | Runs | Verified | Warning | Rejected | Missing | Verified yield | Fallback share | Avg ms | Avg attempts/verified |", "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
  for (const metric of summarizeBySystem(rows)) {
    lines.push([
      escapeMd(metric.system),
      metric.total,
      metric.verified,
      metric.warning,
      metric.rejected,
      metric.missing,
      formatPercent(metric.verified, metric.total),
      formatPercent(metric.fallback, metric.total),
      Math.round(metric.avgDurationMs),
      formatNumber(metric.avgAttemptsVerified),
    ].join(" | ").replace(/^/, "| ").replace(/$/, " |"));
  }
  lines.push("");

  lines.push("## By system and mode", "");
  lines.push("| System | Mode | Runs | Verified | Warning | Rejected | Missing | Verified yield |", "|---|---|---:|---:|---:|---:|---:|---:|");
  for (const system of unique(rows.map((row) => row.system))) {
    for (const mode of MODES) {
      const subset = rows.filter((row) => row.system === system && row.mode === mode);
      if (subset.length === 0) continue;
      lines.push(metricLine([system, mode], subset));
    }
  }
  lines.push("");

  lines.push("## Per-gate pass rates", "");
  lines.push("| System | Gate | Passed | Failed | Skipped | Unverified |", "|---|---|---:|---:|---:|---:|");
  for (const system of unique(rows.map((row) => row.system))) {
    const subset = rows.filter((row) => row.system === system);
    for (const gate of GATES) {
      lines.push([
        escapeMd(system),
        `\`${gate}\``,
        formatPercent(countWhere(subset, (row) => row.gates[gate] === "passed"), subset.length),
        formatPercent(countWhere(subset, (row) => row.gates[gate] === "failed"), subset.length),
        formatPercent(countWhere(subset, (row) => row.gates[gate] === "skipped"), subset.length),
        formatPercent(countWhere(subset, (row) => row.gates[gate] === "unverified"), subset.length),
      ].join(" | ").replace(/^/, "| ").replace(/$/, " |"));
    }
  }
  lines.push("");

  lines.push("## Per-unit verified yield", "");
  lines.push("| System | Unit | Name | Mode | Runs | Verified yield |", "|---|---|---|---|---:|---:|");
  for (const system of unique(rows.map((row) => row.system))) {
    for (const code of DEMO_UNITS.map((unit) => unit.code)) {
      for (const mode of MODES) {
        const subset = rows.filter((row) => row.system === system && row.code === code && row.mode === mode);
        if (subset.length === 0) continue;
        lines.push([
          escapeMd(system),
          `\`${code}\``,
          escapeMd(subset[0].name),
          mode,
          subset.length,
          formatPercent(countWhere(subset, (row) => row.overall === "verified"), subset.length),
        ].join(" | ").replace(/^/, "| ").replace(/$/, " |"));
      }
    }
  }
  lines.push("");

  const nonVerified = rows.filter((row) => row.overall !== "verified" || row.error !== null);
  if (nonVerified.length > 0) {
    lines.push("## Non-verified runs sample", "");
    lines.push("| System | Unit | Mode | Run | Overall | Failed gate | Code | Message |", "|---|---|---|---:|---|---|---|---|");
    for (const row of nonVerified.slice(0, 80)) {
      lines.push([
        escapeMd(row.system),
        `\`${row.code}\``,
        row.mode,
        row.run,
        row.overall,
        row.failed_gate ?? "",
        escapeMd(row.failure_code ?? ""),
        escapeMd(row.failure_message ?? row.error ?? ""),
      ].join(" | ").replace(/^/, "| ").replace(/$/, " |"));
    }
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}

function metricLine(prefix, subset) {
  const verified = countWhere(subset, (row) => row.overall === "verified");
  const warning = countWhere(subset, (row) => row.overall === "warning");
  const rejected = countWhere(subset, (row) => row.overall === "rejected");
  const missing = countWhere(subset, (row) => row.overall === "missing");
  return [
    ...prefix.map(escapeMd),
    subset.length,
    verified,
    warning,
    rejected,
    missing,
    formatPercent(verified, subset.length),
  ].join(" | ").replace(/^/, "| ").replace(/$/, " |");
}

function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(value, key) {
  if (!isObject(value)) return null;
  const field = value[key];
  return typeof field === "string" ? field : null;
}

function numberField(value, key) {
  if (!isObject(value)) return null;
  const field = value[key];
  return typeof field === "number" && Number.isFinite(field) ? field : null;
}

function stringArrayField(value, key) {
  if (!isObject(value)) return [];
  const field = value[key];
  return Array.isArray(field) ? field.filter((item) => typeof item === "string") : [];
}

function unique(values) {
  return [...new Set(values)];
}

function countWhere(values, predicate) {
  return values.filter(predicate).length;
}

function average(values) {
  const filtered = values.filter((value) => Number.isFinite(value) && value > 0);
  if (filtered.length === 0) return 0;
  return filtered.reduce((sum, value) => sum + value, 0) / filtered.length;
}

function formatPercent(value, total) {
  if (total === 0) return "0.0%";
  return `${((value / total) * 100).toFixed(1)}%`;
}

function formatNumber(value) {
  if (!Number.isFinite(value) || value === 0) return "0.00";
  return value.toFixed(2);
}

function escapeMd(value) {
  return String(value ?? "").replaceAll("|", "\\|").replaceAll("\n", " ").slice(0, 240);
}
