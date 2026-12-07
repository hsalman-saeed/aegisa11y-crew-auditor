# Crew triage: design

The crew is one pipeline of four stages in `src/auditor.ts`. Each stage is a pure function over the result of the one before, so each can be tested alone.

| Stage | Function | Input | Output |
|-|-|-|-|
| Scout | `scout(root, options)` | project folder | source files and project facts (licence, `.kiro`, `.gitignore`) |
| Inspector | `inspect(project)` | project | raw findings from per-file and project rules |
| Triage lead | `triage(findings)` | raw findings | sorted by severity, path, line, column and rule; duplicates removed |
| Reporter | `audit`, `toMarkdown`, `toJson` | sorted findings | the report object, Markdown and JSON |

- Scout skips dotfolders, `node_modules`, `dist*`, `build`, `out`, `coverage`, test result folders, `*.min.js`, declaration files, files over 512 KB, files with any line over 2,000 characters (minified or generated output) and, unless asked, test and spec files.
- Inspector reads JSX and HTML with a small tag reader that handles quoted values and nested braces. It reads only lower-case intrinsic tags. A control with a spread of props is skipped, because its name may come from a wrapper component.
- Severity: high for missing names, missing alt text, removed focus and dynamic code; medium for colour literals, positive tabindex and page structure; low for licence and an ignored `.kiro`; info for a missing `.kiro`.
- The command line `bin/crew-auditor.mjs` is the only part that writes files, and only the two reports. Exit code 0 means nothing at or above `--fail-on` (default high), 1 means findings at or above it, 2 means a usage error.
