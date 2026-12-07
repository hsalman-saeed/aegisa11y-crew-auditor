# Crew auditor rules

- The crew is read-only. It never edits, renames or deletes files in the project it scans. It never commits, pushes, opens pull requests or merges.
- The only files it writes are `a11y-triage-report.md` and `a11y-triage-report.json`, in the folder given with `--out`.
- Output is for a person to review. Every report states: "Automated checks cover about 50–60% of accessibility requirements; manual testing is still needed."
- Never claim a project is compliant, accessible or certified. Report signals, not verdicts.
- Reports are deterministic: the same files give the same report. No clock in the report unless `--generated-at` is given. Paths are relative with forward slashes; absolute paths never appear.
- No runtime dependencies. Plain Node 24 and TypeScript with erasable syntax only, so Node can run the source directly.
- Tests use the built-in Node test runner. Every new rule needs a planted regression with its exact line, and the compliant fixture must stay at zero findings.
- Patterns that would match the auditor's own source (dynamic evaluation, raw HTML) are assembled from parts so the crew can audit itself cleanly.
