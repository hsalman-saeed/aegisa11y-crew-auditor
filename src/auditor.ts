/**
 * aegisa11y-crew-auditor: a read-only, four-stage crew that triages
 * accessibility and foundation-drift signals in a React or TypeScript
 * project.
 *
 *   1. scout     lists source files (read-only)
 *   2. inspect   runs pattern-based checks on each file and on the project
 *   3. triage    sorts and de-duplicates findings by severity
 *   4. report    builds a deterministic JSON report and a Markdown summary
 *
 * Nothing here writes, renames or deletes files. Only the command line
 * writes the two report files, and only where it is told to.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

export const TOOL_NAME = "aegisa11y-crew-auditor";
export const TOOL_VERSION = "0.1.0";
export const AUTOMATION_CEILING =
  "Automated checks cover about 50–60% of accessibility requirements; manual testing is still needed.";

export type Severity = "high" | "medium" | "low" | "info";
export const SEVERITIES: readonly Severity[] = ["high", "medium", "low", "info"];

export const RULES = {
  "unlabelled-form-control": {
    severity: "high",
    wcag: ["1.3.1", "3.3.2", "4.1.2"],
    title: "Form control without an accessible name",
    advice: "Give the control a visible label bound with for/htmlFor and id, wrap it in a label, or use the shared labelled field component.",
  },
  "image-missing-alt": {
    severity: "high",
    wcag: ["1.1.1"],
    title: "Image without alt text",
    advice: 'Add alt text that says what the image shows, or alt="" if it is decorative.',
  },
  "focus-outline-removed": {
    severity: "high",
    wcag: ["2.4.7", "2.4.11"],
    title: "Focus outline removed",
    advice: "Keep a visible focus indicator. If you restyle it, use :focus-visible with a clear outline instead of removing it.",
  },
  "dynamic-code-execution": {
    severity: "high",
    wcag: [],
    title: "Dynamic code execution or raw HTML injection",
    advice: "Remove dynamic evaluation and raw HTML injection, or isolate it in a sandboxed frame with no network and no same-origin access.",
  },
  "color-literal": {
    severity: "medium",
    wcag: ["1.4.3", "1.4.11"],
    title: "Hard-coded colour outside the theme tokens",
    advice: "Use a theme token (a CSS custom property) whose contrast has been checked, instead of a colour literal.",
  },
  "positive-tabindex": {
    severity: "medium",
    wcag: ["2.4.3"],
    title: "Positive tabindex",
    advice: "Use tabindex 0 or -1 and put elements in the right order in the markup.",
  },
  "missing-main-landmark": {
    severity: "medium",
    wcag: ["1.3.1", "2.4.1"],
    title: "No main landmark found",
    advice: "Wrap the page content in a <main> element.",
  },
  "missing-skip-link": {
    severity: "medium",
    wcag: ["2.4.1"],
    title: "No skip link found",
    advice: 'Add a "Skip to main content" link as the first focusable element, pointing at the main landmark.',
  },
  "missing-page-language": {
    severity: "medium",
    wcag: ["3.1.1"],
    title: "Page has no language",
    advice: 'Add a lang attribute to the <html> element, for example lang="en".',
  },
  "missing-page-title": {
    severity: "medium",
    wcag: ["2.4.2"],
    title: "Page has no title",
    advice: "Add a <title> that names the page and the site.",
  },
  "missing-licence": {
    severity: "low",
    wcag: [],
    title: "No licence found",
    advice: "Add a LICENSE file and a license field in package.json.",
  },
  "missing-kiro-folder": {
    severity: "info",
    wcag: [],
    title: "No .kiro folder with specs, steering or hooks",
    advice: "Add Kiro steering for your accessibility rules and a read-only hook that runs your checks.",
  },
  "kiro-folder-ignored": {
    severity: "low",
    wcag: [],
    title: ".kiro folder is git-ignored",
    advice: "Remove the .kiro rule from .gitignore so specs, steering and hooks are shared with the team.",
  },
} as const satisfies Record<string, { severity: Severity; wcag: readonly string[]; title: string; advice: string }>;

export type RuleId = keyof typeof RULES;

export interface Finding {
  rule: RuleId;
  severity: Severity;
  /** Path relative to the scanned project, with forward slashes. "." for project-level findings. */
  path: string;
  /** 1-based line; 0 for project-level findings. */
  line: number;
  column: number;
  message: string;
  wcag: readonly string[];
}

export interface SourceFile {
  path: string;
  text: string;
}

export interface AuditOptions {
  /** Also scan test and spec files. Default false. */
  includeTests?: boolean;
  /** Extra path prefixes (relative, forward slashes) to skip. */
  ignore?: readonly string[];
}

export interface Project {
  name: string;
  files: SourceFile[];
  hasLicenceFile: boolean;
  packageLicence: string | null;
  kiroParts: string[];
  kiroIgnored: boolean;
}

const SKIP_DIRS = new Set(["node_modules", "build", "out", "coverage", "test-results", "playwright-report", "__tests__", "vendor"]);
const SOURCE_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".html", ".htm", ".css", ".scss"]);
const MARKUP_EXT = new Set([".tsx", ".jsx", ".html", ".htm"]);
const SCRIPT_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const STYLE_EXT = new Set([".css", ".scss"]);
/** Larger files are almost always generated bundles. */
export const MAX_FILE_BYTES = 512 * 1024;
/** A line this long means minified or generated output, which people do not edit. */
export const MINIFIED_LINE_CHARS = 2_000;

const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const ext = (p: string): string => path.extname(p).toLowerCase();
const toPosix = (p: string): string => p.split(path.sep).join("/");

// ---------- Stage 1: scout ----------

export const scout = (root: string, options: AuditOptions = {}): Project => {
  const absolute = path.resolve(root);
  if (!existsSync(absolute) || !statSync(absolute).isDirectory()) throw new Error(`Not a folder: ${root}`);
  const ignore = (options.ignore ?? []).map((p) => p.replace(/\\/g, "/").replace(/\/$/, ""));
  const files: SourceFile[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const full = path.join(dir, entry.name);
      const rel = toPosix(path.relative(absolute, full));
      if (ignore.some((p) => rel === p || rel.startsWith(`${p}/`))) continue;
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name) || /^dist(?:-|$)/.test(entry.name)) continue;
        walk(full);
      } else if (entry.isFile()) {
        if (!SOURCE_EXT.has(ext(entry.name)) || entry.name.endsWith(".d.ts") || /\.min\.[cm]?js$/.test(entry.name)) continue;
        if (!options.includeTests && TEST_FILE.test(entry.name)) continue;
        if (statSync(full).size > MAX_FILE_BYTES) continue;
        const text = readFileSync(full, "utf8").replace(/\r\n/g, "\n");
        if (text.split("\n").some((line) => line.length > MINIFIED_LINE_CHARS)) continue; // generated or minified output
        files.push({ path: rel, text });
      }
    }
  };
  walk(absolute);

  const hasLicenceFile = readdirSync(absolute).some((n) => /^(?:licen[cs]e|copying)(?:\.(?:md|txt))?$/i.test(n));
  let packageLicence: string | null = null;
  const pkgPath = path.join(absolute, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { license?: unknown };
      packageLicence = typeof pkg.license === "string" && pkg.license.trim() ? pkg.license.trim() : null;
    } catch {
      packageLicence = null;
    }
  }
  const kiroDir = path.join(absolute, ".kiro");
  const kiroParts = existsSync(kiroDir) && statSync(kiroDir).isDirectory()
    ? readdirSync(kiroDir).filter((n) => ["specs", "steering", "hooks"].includes(n)).sort()
    : [];
  const gitignore = path.join(absolute, ".gitignore");
  const kiroIgnored =
    existsSync(gitignore) &&
    readFileSync(gitignore, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .some((l) => !l.startsWith("#") && !l.startsWith("!") && /^\/?\.kiro(?:\/.*)?$/.test(l));
  return { name: path.basename(absolute), files, hasLicenceFile, packageLicence, kiroParts, kiroIgnored };
};

// ---------- Stage 2: inspect ----------

const lineCol = (text: string, index: number): { line: number; column: number } => {
  let line = 1;
  let last = -1;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      last = i;
    }
  }
  return { line, column: index - last };
};

/** Index just past a balanced {...} starting at `start` (which must be "{"), skipping quoted strings. */
const skipBraces = (text: string, start: number): number => {
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      const close = text.indexOf(ch, i + 1);
      if (close === -1) return text.length;
      i = close;
    } else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return text.length;
};

export interface Tag {
  name: string;
  start: number;
  end: number;
  closing: boolean;
  selfClosing: boolean;
  /** Attribute name (lower case) to its raw value: a string, "{...}" for an expression, or true. */
  attrs: Map<string, string | true>;
  spread: boolean;
}

const TAGS_OF_INTEREST = new Set(["input", "select", "textarea", "label", "main", "a", "html", "title", "img", "head"]);

/** A small tag reader for JSX and HTML. It looks only at lower-case intrinsic tags this crew cares about. */
export const readTags = (text: string, names: ReadonlySet<string> = TAGS_OF_INTEREST): Tag[] => {
  const tags: Tag[] = [];
  const opener = /<(\/?)([a-z][a-z0-9]*)(?=[\s/>])/g;
  for (let match = opener.exec(text); match; match = opener.exec(text)) {
    const name = match[2] ?? "";
    if (!names.has(name)) continue;
    const closing = match[1] === "/";
    const attrs = new Map<string, string | true>();
    let spread = false;
    let i = match.index + match[0].length;
    let selfClosing = false;
    while (i < text.length) {
      const ch = text[i] ?? "";
      if (/\s/.test(ch)) {
        i += 1;
      } else if (ch === ">") {
        i += 1;
        break;
      } else if (ch === "/" && text[i + 1] === ">") {
        selfClosing = true;
        i += 2;
        break;
      } else if (ch === "{") {
        const end = skipBraces(text, i);
        if (/^\{\s*\.\.\./.test(text.slice(i, end))) spread = true;
        i = end;
      } else {
        const nameMatch = /^[^\s=/>{]+/.exec(text.slice(i));
        if (!nameMatch) {
          i += 1;
          continue;
        }
        const attr = nameMatch[0].toLowerCase();
        i += nameMatch[0].length;
        while (/\s/.test(text[i] ?? "")) i += 1;
        if (text[i] === "=") {
          i += 1;
          while (/\s/.test(text[i] ?? "")) i += 1;
          const q = text[i];
          if (q === '"' || q === "'") {
            const close = text.indexOf(q, i + 1);
            const end = close === -1 ? text.length : close;
            attrs.set(attr, text.slice(i + 1, end));
            i = end + 1;
          } else if (q === "{") {
            const end = skipBraces(text, i);
            attrs.set(attr, text.slice(i, end));
            i = end;
          } else {
            const bare = /^[^\s>]+/.exec(text.slice(i))?.[0] ?? "";
            attrs.set(attr, bare);
            i += bare.length;
          }
        } else {
          attrs.set(attr, true);
        }
      }
    }
    tags.push({ name, start: match.index, end: i, closing, selfClosing, attrs, spread });
    opener.lastIndex = i;
  }
  return tags;
};

const attrText = (value: string | true | undefined): string | null => {
  if (value === undefined || value === true) return null;
  const expr = /^\{\s*(["'`])(.*)\1\s*\}$/.exec(value);
  if (expr) return expr[2] ?? "";
  return value.startsWith("{") ? null : value;
};
const isExpression = (value: string | true | undefined): boolean => typeof value === "string" && value.startsWith("{") && attrText(value) === null;

const NAME_FREE_INPUT_TYPES = new Set(["hidden", "submit", "reset", "button"]);

const push = (out: Finding[], rule: RuleId, file: string, text: string, index: number, message: string): void => {
  const meta = RULES[rule];
  const { line, column } = index < 0 ? { line: 0, column: 0 } : lineCol(text, index);
  out.push({ rule, severity: meta.severity, path: file, line, column, message, wcag: meta.wcag });
};

const inspectMarkup = (file: SourceFile, out: Finding[]): void => {
  const { text } = file;
  const tags = readTags(text);
  const labelFor = new Set<string>();
  let expressionLabelFor = false;
  const labelRanges: [number, number][] = [];
  const openLabels: number[] = [];
  for (const tag of tags) {
    if (tag.name !== "label") continue;
    if (tag.closing) {
      const open = openLabels.pop();
      if (open !== undefined) labelRanges.push([open, tag.start]);
      continue;
    }
    const target = tag.attrs.get("htmlfor") ?? tag.attrs.get("for");
    const literal = attrText(target);
    if (literal) labelFor.add(literal);
    else if (isExpression(target)) expressionLabelFor = true;
    if (!tag.selfClosing) openLabels.push(tag.end);
  }
  const wrapped = (index: number): boolean => labelRanges.some(([a, b]) => index > a && index < b) || openLabels.some((a) => index > a);

  for (const tag of tags) {
    if (tag.closing) continue;
    if (tag.name === "input" || tag.name === "select" || tag.name === "textarea") {
      if (tag.spread) continue; // a wrapper component: the name may come from its props
      const type = (attrText(tag.attrs.get("type")) ?? "text").toLowerCase();
      if (tag.name === "input" && NAME_FREE_INPUT_TYPES.has(type)) continue;
      const named = ["aria-label", "aria-labelledby", "title"].some((a) => {
        const v = tag.attrs.get(a);
        return v !== undefined && v !== true && (isExpression(v) || (attrText(v) ?? "").trim().length > 0);
      });
      const id = tag.attrs.get("id");
      const idText = attrText(id);
      const byFor = (idText !== null && labelFor.has(idText)) || (isExpression(id) && expressionLabelFor);
      if (!named && !byFor && !wrapped(tag.start)) {
        push(out, "unlabelled-form-control", file.path, text, tag.start, `<${tag.name}${tag.name === "input" ? ` type="${type}"` : ""}> has no label, aria-label or aria-labelledby.`);
      }
    }
    if (tag.name === "img" && !tag.spread && !tag.attrs.has("alt")) {
      const hidden = attrText(tag.attrs.get("aria-hidden")) === "true" || ["presentation", "none"].includes(attrText(tag.attrs.get("role")) ?? "");
      if (!hidden) push(out, "image-missing-alt", file.path, text, tag.start, "<img> has no alt attribute.");
    }
  }
  // tabindex on any element
  for (const m of text.matchAll(/\btab[iI]ndex\s*=\s*(?:\{\s*(\d+)\s*\}|["'](\d+)["'])/g)) {
    const value = Number(m[1] ?? m[2] ?? "0");
    if (value > 0) push(out, "positive-tabindex", file.path, text, m.index ?? 0, `tabindex="${value}" changes the natural focus order.`);
  }

  if (ext(file.path) === ".html" || ext(file.path) === ".htm") {
    const html = tags.find((t) => t.name === "html" && !t.closing);
    if (html && !(attrText(html.attrs.get("lang")) ?? "").trim()) {
      push(out, "missing-page-language", file.path, text, html.start, "<html> has no lang attribute.");
    }
    const isPage = html !== undefined || tags.some((t) => t.name === "head" && !t.closing);
    const title = tags.find((t) => t.name === "title" && !t.closing);
    const titleText = title ? text.slice(title.end, text.indexOf("</title", title.end)).trim() : "";
    if (isPage && !titleText) push(out, "missing-page-title", file.path, text, html?.start ?? 0, "The page has no non-empty <title>.");
  }
};

const COLOUR_LITERAL = /#[0-9a-fA-F]{3,4}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/;
const COLOUR_PROPS_CSS = /^(?:color|background|background-color|border|border-(?:top|right|bottom|left)(?:-color)?|border-color|outline|outline-color|fill|stroke|box-shadow|text-shadow|text-decoration-color|caret-color|column-rule-color|accent-color)$/;
const COLOUR_PROPS_JS = /^(?:color|background|backgroundColor|border|border(?:Top|Right|Bottom|Left)(?:Color)?|borderColor|outline|outlineColor|fill|stroke|boxShadow|textShadow|textDecorationColor|caretColor|accentColor)$/;

/** The selector of the rule that contains `index` in a stylesheet. */
const selectorAt = (css: string, index: number): string => {
  const open = css.lastIndexOf("{", index);
  if (open === -1) return "";
  const before = Math.max(css.lastIndexOf("}", open - 1), css.lastIndexOf("{", open - 1), css.lastIndexOf(";", open - 1));
  return css.slice(before + 1, open).trim();
};

const blankComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));

const inspectStyles = (file: SourceFile, out: Finding[]): void => {
  const css = blankComments(file.text);
  for (const m of css.matchAll(/(^|[{;])(\s*)([-a-zA-Z]+)\s*:\s*([^;{}]+)/gm)) {
    const prop = (m[3] ?? "").toLowerCase();
    const value = (m[4] ?? "").trim();
    const at = (m.index ?? 0) + (m[1] ?? "").length + (m[2] ?? "").length;
    if (prop.startsWith("--")) continue;
    if (COLOUR_PROPS_CSS.test(prop) && COLOUR_LITERAL.test(value)) {
      push(out, "color-literal", file.path, file.text, at, `${prop}: ${value.slice(0, 40)} uses a colour literal.`);
    }
    const removesOutline = (prop === "outline" && /^(?:none|0(?:px)?)\b/i.test(value)) || (prop === "outline-style" && /^none\b/i.test(value)) || (prop === "outline-width" && /^0(?:px)?\b/.test(value));
    if (removesOutline && !/:not\(\s*:focus-visible\s*\)/.test(selectorAt(css, at))) {
      push(out, "focus-outline-removed", file.path, file.text, at, `${prop}: ${value} removes the focus indicator.`);
    }
  }
};

const DYNAMIC_PATTERNS: readonly { pattern: RegExp; label: string }[] = [
  { pattern: new RegExp(`(?<![.\\w])${["ev", "al"].join("")}\\s*\\(`), label: "dynamic evaluation" },
  { pattern: new RegExp(`\\bnew\\s+${["Func", "tion"].join("")}\\s*\\(`), label: "the Function constructor" },
  { pattern: new RegExp(["dangerously", "Set", "Inner", "HTML"].join("")), label: "raw HTML injection" },
  { pattern: new RegExp(`\\bdocument\\.${["wri", "te"].join("")}(?:ln)?\\s*\\(`), label: "document writing" },
  { pattern: /\b(?:setTimeout|setInterval)\s*\(\s*["'`]/, label: "a timer with a code string" },
  { pattern: /\.(?:inner|outer)HTML\s*=(?!=)/, label: "an HTML string assignment" },
];

const inspectScripts = (file: SourceFile, out: Finding[]): void => {
  const lines = file.text.split("\n");
  let offset = 0;
  for (const line of lines) {
    const code = line.replace(/\/\/.*$/, "");
    if (!/^\s*\*/.test(line)) {
      for (const { pattern, label } of DYNAMIC_PATTERNS) {
        const m = pattern.exec(code);
        if (m) push(out, "dynamic-code-execution", file.path, file.text, offset + m.index, `Uses ${label}.`);
      }
    }
    offset += line.length + 1;
  }
  if (ext(file.path) === ".tsx" || ext(file.path) === ".jsx") {
    for (const m of file.text.matchAll(/style\s*=\s*\{\{/g)) {
      const start = (m.index ?? 0) + m[0].length - 2;
      const body = file.text.slice(start, skipBraces(file.text, start));
      for (const p of body.matchAll(/([A-Za-z]+)\s*:\s*(?:(["'`])([^"'`]*)\2|(\d+))/g)) {
        const prop = p[1] ?? "";
        const value = p[3] ?? p[4] ?? "";
        const at = start + (p.index ?? 0);
        if (COLOUR_PROPS_JS.test(prop) && COLOUR_LITERAL.test(value)) {
          push(out, "color-literal", file.path, file.text, at, `style ${prop}: "${value.slice(0, 40)}" uses a colour literal.`);
        }
        if ((prop === "outline" && /^(?:none|0(?:px)?)$/.test(value)) || (prop === "outlineStyle" && value === "none") || (prop === "outlineWidth" && /^0(?:px)?$/.test(value))) {
          push(out, "focus-outline-removed", file.path, file.text, at, `style ${prop}: ${value} removes the focus indicator.`);
        }
      }
    }
  }
};

const inspectProject = (project: Project, out: Finding[]): void => {
  const markup = project.files.filter((f) => MARKUP_EXT.has(ext(f.path)));
  if (markup.length > 0) {
    const hasMain = markup.some((f) => /<main[\s>]/.test(f.text) || /role\s*=\s*["']main["']/.test(f.text));
    if (!hasMain) push(out, "missing-main-landmark", ".", "", -1, "No file renders a <main> element or role=\"main\".");
    const hasSkip = markup.some((f) =>
      readTags(f.text, new Set(["a"])).some((t) => {
        if (t.closing) return false;
        const href = attrText(t.attrs.get("href")) ?? "";
        const inner = f.text.slice(t.end, Math.max(t.end, f.text.indexOf("</a", t.end))).slice(0, 200);
        const raw = f.text.slice(t.start, t.end);
        return (href.startsWith("#") || isExpression(t.attrs.get("href"))) && /skip/i.test(`${raw} ${inner}`);
      }),
    );
    if (!hasSkip) push(out, "missing-skip-link", ".", "", -1, "No in-page link that skips to the main content was found.");
  }
  if (!project.hasLicenceFile && project.packageLicence === null) push(out, "missing-licence", ".", "", -1, "No LICENSE file and no license field in package.json.");
  if (project.kiroParts.length === 0) push(out, "missing-kiro-folder", ".", "", -1, "No .kiro/specs, .kiro/steering or .kiro/hooks folder.");
  if (project.kiroIgnored) push(out, "kiro-folder-ignored", ".gitignore", "", -1, ".gitignore excludes the .kiro folder.");
};

export const inspect = (project: Project): Finding[] => {
  const out: Finding[] = [];
  for (const file of project.files) {
    const e = ext(file.path);
    if (MARKUP_EXT.has(e)) inspectMarkup(file, out);
    if (STYLE_EXT.has(e)) inspectStyles(file, out);
    if (SCRIPT_EXT.has(e)) inspectScripts(file, out);
  }
  inspectProject(project, out);
  return out;
};

// ---------- Stage 3: triage ----------

const RANK: Readonly<Record<Severity, number>> = { high: 0, medium: 1, low: 2, info: 3 };

export const triage = (findings: readonly Finding[]): Finding[] => {
  const seen = new Set<string>();
  return [...findings]
    .sort((a, b) => RANK[a.severity] - RANK[b.severity] || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) || a.line - b.line || a.column - b.column || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0))
    .filter((f) => {
      const key = `${f.rule}|${f.path}|${f.line}|${f.column}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
};

// ---------- Stage 4: report ----------

export interface TriageReport {
  tool: string;
  version: string;
  generatedAt: string | null;
  target: string;
  scannedFiles: number;
  summary: Record<Severity, number>;
  findings: Finding[];
  crew: { stage: string; result: string }[];
  ceiling: string;
}

export const audit = (root: string, options: AuditOptions & { generatedAt?: string | null } = {}): TriageReport => {
  const project = scout(root, options);
  const raw = inspect(project);
  const findings = triage(raw);
  const summary = { high: 0, medium: 0, low: 0, info: 0 } as Record<Severity, number>;
  for (const f of findings) summary[f.severity] += 1;
  return {
    tool: TOOL_NAME,
    version: TOOL_VERSION,
    generatedAt: options.generatedAt ?? null,
    target: project.name,
    scannedFiles: project.files.length,
    summary,
    findings,
    crew: [
      { stage: "Scout", result: `${project.files.length} source files listed (read-only).` },
      { stage: "Inspector", result: `${raw.length} signals found by ${Object.keys(RULES).length} checks.` },
      { stage: "Triage lead", result: `${findings.length} findings after sorting and removing duplicates.` },
      { stage: "Reporter", result: "Markdown and JSON reports written for human review. Nothing in the project was changed." },
    ],
    ceiling: AUTOMATION_CEILING,
  };
};

const escapeCell = (text: string): string => text.replace(/\|/g, "\\|").replace(/\n/g, " ");

export const toMarkdown = (report: TriageReport): string => {
  const lines: string[] = [
    `# Accessibility crew triage report: ${report.target}`,
    "",
    `${report.tool} ${report.version}${report.generatedAt ? `, ${report.generatedAt}` : ""}. ${report.scannedFiles} source files scanned.`,
    "",
    `> ${report.ceiling}`,
    "",
    "These are signals for a person to review, not a verdict. The crew never edits, commits, pushes or merges anything.",
    "",
    "## Summary",
    "",
    "| Severity | Findings |",
    "|-|-|",
    ...SEVERITIES.map((s) => `| ${s} | ${report.summary[s]} |`),
    "",
    "## Crew",
    "",
    "| Stage | Result |",
    "|-|-|",
    ...report.crew.map((c) => `| ${c.stage} | ${escapeCell(c.result)} |`),
    "",
    "## Findings",
    "",
  ];
  if (report.findings.length === 0) {
    lines.push("No signals found. Manual testing with a keyboard, a screen reader and zoom is still needed.", "");
  } else {
    lines.push("| # | Severity | Rule | Where | WCAG 2.2 | What was found | Suggested fix |", "|-|-|-|-|-|-|-|");
    report.findings.forEach((f, i) => {
      const where = f.line > 0 ? `${f.path}:${f.line}:${f.column}` : f.path;
      lines.push(`| ${i + 1} | ${f.severity} | \`${f.rule}\` | \`${where}\` | ${f.wcag.length ? f.wcag.join(", ") : "n/a"} | ${escapeCell(f.message)} | ${escapeCell(RULES[f.rule].advice)} |`);
    });
    lines.push("");
  }
  lines.push(
    "## Not checked automatically",
    "",
    "Keyboard order and traps, screen reader announcements, real colour contrast of rendered text, zoom and reflow, motion, captions and the meaning of labels and alt text all need a person.",
    "",
  );
  return lines.join("\n");
};

export const toJson = (report: TriageReport): string => `${JSON.stringify(report, null, 2)}\n`;
