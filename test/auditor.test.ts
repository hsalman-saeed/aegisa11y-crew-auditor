import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { AUTOMATION_CEILING, RULES, audit, readTags, toMarkdown, type RuleId } from "../src/auditor.ts";

const BIN = fileURLToPath(new URL("../bin/crew-auditor.mjs", import.meta.url));
const roots: string[] = [];
after(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

const project = (files: Record<string, string>): string => {
  const root = mkdtempSync(path.join(tmpdir(), "crew-auditor-"));
  roots.push(root);
  for (const [name, text] of Object.entries(files)) {
    const full = path.join(root, ...name.split("/"));
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
  return root;
};

/** A small app that follows the rules. */
const COMPLIANT: Record<string, string> = {
  "LICENSE": "MIT License\n",
  "package.json": JSON.stringify({ name: "demo", license: "MIT" }),
  ".kiro/steering/accessibility.md": "# Accessibility rules\n",
  ".gitignore": "node_modules/\n.env\n",
  "index.html": '<!doctype html>\n<html lang="en">\n<head><title>Demo service</title></head>\n<body><div id="root"></div></body>\n</html>\n',
  "src/App.tsx": [
    "export function App({ items }: { items: string[] }) {",
    "  return (",
    "    <>",
    '      <a className="skip-link" href="#main">Skip to main content</a>',
    '      <main id="main" tabIndex={-1}>',
    '        <label htmlFor="name">Full name</label>',
    '        <input id="name" type="text" />',
    "        <label>",
    "          Notes",
    "          <textarea name=\"notes\" />",
    "        </label>",
    '        <select aria-label="Sort order"><option>New</option></select>',
    '        <img src="/logo.png" alt="Demo service logo" />',
    '        <img src="/swirl.png" alt="" />',
    '        <input type="submit" value="Send" />',
    "        {items.map((i) => <p key={i}>{i}</p>)}",
    "      </main>",
    "    </>",
    "  );",
    "}",
  ].join("\n"),
  "src/Field.tsx": [
    "export function Field({ id, label, ...rest }: { id: string; label: string }) {",
    "  return (",
    "    <div>",
    "      <label htmlFor={id}>{label}</label>",
    "      <input id={id} {...rest} />",
    "      <input id={id} />",
    "    </div>",
    "  );",
    "}",
  ].join("\n"),
  "src/theme.css": [
    ":root {",
    "  --bg: #ffffff;",
    "  --text: rgb(27, 42, 65);",
    "}",
    "body { color: var(--text); background: var(--bg); }",
    ":focus-visible { outline: 3px solid var(--text); outline-offset: 2px; }",
    ":focus:not(:focus-visible) { outline: none; }",
  ].join("\n"),
  "node_modules/bad/index.js": `document.${["wri", "te"].join("")}("x");`,
  "dist/bundle.js": `${["ev", "al"].join("")}("x");`,
  "src/App.test.tsx": '<input type="text" />',
  "public/vendor.css": `${".a{color:#000}".repeat(200)}\n`,
};

/** Each planted regression, with the rule and the line it must be reported on. */
const EVAL = ["ev", "al"].join("");
const FN = ["new Func", "tion"].join("");
const RAW = ["dangerously", "Set", "Inner", "HTML"].join("");
const PLANTED: Record<string, string> = {
  "src/Form.tsx": [
    "export function Form() {",
    "  return (",
    "    <form>",
    '      <input type="email" name="email" />',
    '      <select name="size"><option>S</option></select>',
    '      <img src="/photo.jpg" />',
    '      <div tabIndex={2}>Odd</div>',
    '      <a href="#top" style={{ color: "#999999", outline: "none" }}>Top</a>',
    `      <div ${RAW}={{ __html: html }} />`,
    "    </form>",
    "  );",
    "}",
  ].join("\n"),
  "src/run.ts": [`export const run = (code: string) => ${EVAL}(code);`, `export const make = (body: string) => ${FN}(body);`].join("\n"),
  "src/button.css": [".btn {", "  color: #777;", "}", ".btn:focus {", "  outline: none;", "}"].join("\n"),
  "page.html": "<!doctype html>\n<html>\n<head></head>\n<body></body>\n</html>\n",
};

const rulesAt = (root: string): string[] => audit(root).findings.map((f) => `${f.rule}@${f.path}:${f.line}`);

describe("crew auditor", () => {
  it("finds nothing in a compliant project, and skips dependencies, build output and tests", () => {
    const report = audit(project(COMPLIANT));
    assert.deepEqual(report.findings, []);
    assert.equal(report.scannedFiles, 4);
    assert.equal(report.ceiling, AUTOMATION_CEILING);
  });

  it("catches every planted regression on the exact line", () => {
    const found = rulesAt(project(PLANTED));
    assert.deepEqual(found, [
      "unlabelled-form-control@src/Form.tsx:4",
      "unlabelled-form-control@src/Form.tsx:5",
      "image-missing-alt@src/Form.tsx:6",
      "focus-outline-removed@src/Form.tsx:8",
      "dynamic-code-execution@src/Form.tsx:9",
      "focus-outline-removed@src/button.css:5",
      "dynamic-code-execution@src/run.ts:1",
      "dynamic-code-execution@src/run.ts:2",
      "missing-main-landmark@.:0",
      "missing-skip-link@.:0",
      "missing-page-language@page.html:2",
      "missing-page-title@page.html:2",
      "positive-tabindex@src/Form.tsx:7",
      "color-literal@src/Form.tsx:8",
      "color-literal@src/button.css:2",
      "missing-licence@.:0",
      "missing-kiro-folder@.:0",
    ]);
  });

  it("sorts by severity and attaches WCAG references", () => {
    const { findings, summary } = audit(project(PLANTED));
    const ranks = findings.map((f) => ["high", "medium", "low", "info"].indexOf(f.severity));
    assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));
    assert.deepEqual(summary, { high: 8, medium: 7, low: 1, info: 1 });
    for (const f of findings) assert.deepEqual(f.wcag, RULES[f.rule as RuleId].wcag);
  });

  it("reports a git-ignored .kiro folder", () => {
    const root = project({ ...COMPLIANT, ".gitignore": "node_modules/\n.kiro/\n" });
    assert.deepEqual(rulesAt(root), ["kiro-folder-ignored@.gitignore:0"]);
  });

  it("is deterministic: the same project always gives the same report", () => {
    const a = project(PLANTED);
    const b = project(Object.fromEntries(Object.entries(PLANTED).reverse()));
    const one = audit(a, { generatedAt: "2026-12-07T00:00:00.000Z" });
    const two = audit(b, { generatedAt: "2026-12-07T00:00:00.000Z" });
    assert.deepEqual({ ...one, target: "" }, { ...two, target: "" });
    assert.equal(toMarkdown(audit(a)), toMarkdown(audit(a)));
  });

  it("reads JSX attributes with nested braces and arrow functions", () => {
    const tags = readTags('<input onChange={(e) => set(e.target.value > 1 ? "a" : "b")} aria-label="Search" />');
    assert.equal(tags.length, 1);
    assert.equal(tags[0]?.attrs.get("aria-label"), "Search");
    assert.equal(tags[0]?.selfClosing, true);
  });
});

const snapshot = (root: string): string[] => {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(`${path.relative(root, full)}|${statSync(full).mtimeMs}|${readFileSync(full, "utf8")}`);
    }
  };
  walk(root);
  return out.sort();
};

const cli = (args: string[]) => spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8" });

describe("crew auditor command line", () => {
  it("writes both reports, exits 1 on high findings and never changes the project", () => {
    const root = project(PLANTED);
    const out = mkdtempSync(path.join(tmpdir(), "crew-out-"));
    roots.push(out);
    const before = snapshot(root);
    const run = cli([root, "--out", out]);
    assert.equal(run.status, 1);
    assert.deepEqual(snapshot(root), before);
    const md = readFileSync(path.join(out, "a11y-triage-report.md"), "utf8");
    const json = JSON.parse(readFileSync(path.join(out, "a11y-triage-report.json"), "utf8")) as { findings: unknown[] };
    assert.equal(json.findings.length, 17);
    assert.match(md, /Automated checks cover about 50–60% of accessibility requirements; manual testing is still needed\./);
    assert.match(md, /\| 1 \| high \| `unlabelled-form-control` \|/);
  });

  it("exits 0 on a compliant project and honours --fail-on", () => {
    const clean = project(COMPLIANT);
    assert.equal(cli([clean, "--stdout"]).status, 0);
    const planted = project(PLANTED);
    assert.equal(cli([planted, "--stdout", "--fail-on", "none"]).status, 0);
    assert.equal(cli([planted, "--stdout", "--ignore", "src", "--ignore", "page.html"]).status, 0);
  });

  it("prints JSON to stdout and rejects bad usage with exit 2", () => {
    const run = cli([project(COMPLIANT), "--stdout", "--format", "json", "--generated-at", "2026-12-07T00:00:00.000Z"]);
    assert.equal(run.status, 0);
    assert.equal((JSON.parse(run.stdout) as { generatedAt: string }).generatedAt, "2026-12-07T00:00:00.000Z");
    assert.equal(cli([]).status, 2);
    assert.equal(cli([project(COMPLIANT), "--format", "xml"]).status, 2);
    assert.equal(cli([path.join(tmpdir(), "no-such-folder-crew")]).status, 2);
  });
});
