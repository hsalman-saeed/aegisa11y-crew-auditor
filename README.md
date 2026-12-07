# aegisa11y-crew-auditor

A read-only Kiro crew that triages accessibility and foundation-drift signals in any React or TypeScript project, and writes a report for a person to review.

Automated checks cover about 50–60% of accessibility requirements; manual testing is still needed.

It never edits the project it scans. It never commits, pushes, opens pull requests or merges. It has no runtime dependencies: plain Node 24.

## Why it exists

[AegisA11y Skeleton](https://github.com/hsalman-saeed/aegisa11y-skeleton) is a shared accessible foundation with a precise drift engine, but that engine is built around its own components. Most teams start from an existing codebase. This companion gives any React or TypeScript project a fast first triage with the same honest limits, so a team can see where it stands before adopting a foundation.

| | aegisa11y-skeleton drift engine | aegisa11y-crew-auditor |
|-|-|-|
| Works on | apps built on the skeleton's foundation | any React, TypeScript, HTML or CSS project |
| Method | syntax tree analysis with `@babel/parser` | lightweight pattern and tag reading, no dependencies |
| Strength | exact, catches copied components | fast, portable first look |
| Output | drift report and CI exit code | Markdown and JSON triage report and exit code |

## The crew

The crew is four stages in one pipeline (`src/auditor.ts`):

| Stage | Job |
|-|-|
| Scout | lists source files read-only, skipping dependencies, build output, minified files and tests |
| Inspector | runs the checks on each file and on the project as a whole |
| Triage lead | sorts findings by severity, then file and line, and removes duplicates |
| Reporter | writes `a11y-triage-report.md` and `a11y-triage-report.json` |

## What it checks

| Rule | Severity | WCAG 2.2 | Signal |
|-|-|-|-|
| `unlabelled-form-control` | high | 1.3.1, 3.3.2, 4.1.2 | `input`, `select` or `textarea` with no label, `aria-label` or `aria-labelledby` |
| `image-missing-alt` | high | 1.1.1 | `img` with no `alt` attribute |
| `focus-outline-removed` | high | 2.4.7, 2.4.11 | `outline: none` or `0` in CSS or inline styles, except under `:not(:focus-visible)` |
| `dynamic-code-execution` | high | n/a | dynamic evaluation, the Function constructor, raw HTML injection, document writing, string timers, HTML string assignment |
| `color-literal` | medium | 1.4.3, 1.4.11 | hex, `rgb()`, `hsl()` and similar colours outside CSS custom properties |
| `positive-tabindex` | medium | 2.4.3 | `tabindex` greater than 0 |
| `missing-main-landmark` | medium | 1.3.1, 2.4.1 | no `<main>` or `role="main"` anywhere |
| `missing-skip-link` | medium | 2.4.1 | no in-page link that skips to the content |
| `missing-page-language` | medium | 3.1.1 | `<html>` without `lang` |
| `missing-page-title` | medium | 2.4.2 | an HTML page without a non-empty `<title>` |
| `missing-licence` | low | n/a | no LICENSE file and no `license` in `package.json` |
| `kiro-folder-ignored` | low | n/a | `.gitignore` excludes `.kiro` |
| `missing-kiro-folder` | info | n/a | no `.kiro/specs`, `.kiro/steering` or `.kiro/hooks` |

A finding is a signal, not a verdict. A person decides whether it is a real failure.

## Usage

Requirements: Node.js 24.15 or later in the 24 line. No `npm install` is needed.

```bash
node bin/crew-auditor.mjs ../my-app --out ./crew-report
node bin/crew-auditor.mjs ../my-app --stdout              # Markdown to the terminal
node bin/crew-auditor.mjs ../my-app --stdout --format json
node bin/crew-auditor.mjs ../my-app --fail-on medium      # stricter exit code for CI
node bin/crew-auditor.mjs ../my-app --ignore src/legacy --include-tests
npm test
```

| Option | Default | Meaning |
|-|-|-|
| `--out <dir>` | current folder | where the two report files are written |
| `--format both\|md\|json` | `both` | which reports to write |
| `--stdout` | off | print instead of writing files |
| `--fail-on high\|medium\|low\|info\|none` | `high` | lowest severity that makes the exit code 1 |
| `--ignore <path>` | none | skip a folder or file, relative to the project; repeatable |
| `--include-tests` | off | also scan `*.test.*` and `*.spec.*` files |
| `--generated-at <iso>` | none | put a time stamp in the report; without it, reports are byte-identical for the same files |

Exit codes: 0 nothing at or above `--fail-on`, 1 findings at or above it, 2 usage error.

Example: run on AegisA11y Skeleton, the crew scans 156 source files and reports one high finding, the Function constructor in the Workbench sandbox runtime. That use is the project's single, deliberate exception, isolated in a sandboxed frame with no network, and a person can confirm it from the report.

## Kiro configuration

| File | Purpose |
|-|-|
| `.kiro/steering/crew.md` | always included: read-only rules, honest wording, determinism, no dependencies |
| `.kiro/steering/wcag.md` | included for `src/**`: the WCAG criteria each rule may cite |
| `.kiro/specs/crew-triage/` | requirements, design and tasks for the crew |
| `.kiro/hooks/crew-self-check.json` | two read-only hooks: run the tests after a source file is saved, and let the crew audit its own repository when an agent finishes a turn |

## Limits

- Pattern-based checks can miss problems and can flag code that is fine, for example a label set by a wrapper component the crew cannot see. Controls that receive spread props are skipped for that reason.
- It does not render pages, so it cannot measure contrast of rendered text, focus order, target size, reflow or screen reader output.
- Files over 512 KB and files with very long lines are treated as generated and skipped.
- Automated checks cover about 50–60% of accessibility requirements; manual testing is still needed.
- This tool is not legal advice and does not certify accessibility conformance.

## Licence

MIT. See [LICENSE](LICENSE).
