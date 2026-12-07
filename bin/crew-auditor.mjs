#!/usr/bin/env node
/**
 * crew-auditor: read-only accessibility and drift triage for a project folder.
 *
 *   node bin/crew-auditor.mjs <project> [--out <dir>] [--format both|md|json]
 *                             [--stdout] [--fail-on high|medium|low|info|none]
 *                             [--include-tests] [--ignore <path>]... [--generated-at <iso>]
 *
 * Writes a11y-triage-report.md and a11y-triage-report.json to --out (default:
 * the current folder). Never changes the scanned project.
 * Exit codes: 0 nothing at or above --fail-on (default high), 1 findings at or
 * above it, 2 usage error.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { SEVERITIES, audit, toJson, toMarkdown } from "../src/auditor.ts";

const usage = (message) => {
  process.stderr.write(`crew-auditor: ${message}\nUsage: crew-auditor <project> [--out dir] [--format both|md|json] [--stdout] [--fail-on high|medium|low|info|none] [--include-tests] [--ignore path] [--generated-at iso]\n`);
  process.exit(2);
};

const args = process.argv.slice(2);
const options = { target: null, out: process.cwd(), format: "both", stdout: false, failOn: "high", includeTests: false, ignore: [], generatedAt: null };
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  const value = () => {
    const next = args[i + 1];
    if (next === undefined || next.startsWith("--")) usage(`${arg} needs a value.`);
    i += 1;
    return next;
  };
  if (arg === "--help" || arg === "-h") {
    process.stdout.write("Usage: crew-auditor <project> [--out dir] [--format both|md|json] [--stdout] [--fail-on high|medium|low|info|none] [--include-tests] [--ignore path] [--generated-at iso]\n");
    process.exit(0);
  } else if (arg === "--out") options.out = value();
  else if (arg === "--format") options.format = value();
  else if (arg === "--fail-on") options.failOn = value();
  else if (arg === "--ignore") options.ignore.push(value());
  else if (arg === "--generated-at") options.generatedAt = value();
  else if (arg === "--stdout") options.stdout = true;
  else if (arg === "--include-tests") options.includeTests = true;
  else if (arg.startsWith("--")) usage(`unknown option ${arg}.`);
  else if (options.target === null) options.target = arg;
  else usage("only one project folder can be scanned at a time.");
}
if (options.target === null) usage("give the project folder to scan.");
if (!["both", "md", "json"].includes(options.format)) usage('--format must be "both", "md" or "json".');
if (![...SEVERITIES, "none"].includes(options.failOn)) usage("--fail-on must be high, medium, low, info or none.");
if (options.generatedAt !== null && Number.isNaN(Date.parse(options.generatedAt))) usage("--generated-at must be an ISO date and time.");

let report;
try {
  report = audit(options.target, { includeTests: options.includeTests, ignore: options.ignore, generatedAt: options.generatedAt });
} catch (error) {
  usage(error instanceof Error ? error.message : String(error));
}

const markdown = toMarkdown(report);
const json = toJson(report);
if (options.stdout) {
  process.stdout.write(options.format === "json" ? json : markdown);
} else {
  mkdirSync(options.out, { recursive: true });
  if (options.format !== "json") writeFileSync(path.join(options.out, "a11y-triage-report.md"), markdown);
  if (options.format !== "md") writeFileSync(path.join(options.out, "a11y-triage-report.json"), json);
  const counts = SEVERITIES.map((s) => `${report.summary[s]} ${s}`).join(", ");
  process.stdout.write(`Crew triage of ${report.target}: ${report.scannedFiles} files, ${report.findings.length} findings (${counts}).\n`);
  process.stdout.write(`Report written to ${path.resolve(options.out)}.\n${report.ceiling}\n`);
}

const threshold = options.failOn === "none" ? -1 : SEVERITIES.indexOf(options.failOn);
const failing = threshold >= 0 && report.findings.some((f) => SEVERITIES.indexOf(f.severity) <= threshold);
process.exitCode = failing ? 1 : 0;
