# Crew triage: requirements

## User stories

1. As a developer, I want a quick, read-only accessibility triage of any React or TypeScript project, so that I know where to look first.
2. As a reviewer, I want a report I can read and diff, so that I can decide what to fix myself.
3. As a team lead, I want the crew to run in Kiro without any risk to the code, so that I can leave it on.

## Acceptance criteria

- WHEN the crew scans a project THEN it SHALL NOT create, change or delete any file in that project.
- WHEN the crew finishes THEN it SHALL write a Markdown report and a JSON report only to the output folder.
- WHEN a form control has no label, aria-label or aria-labelledby THEN it SHALL report it with the file, line and column.
- WHEN a stylesheet or inline style uses a colour literal outside a custom property THEN it SHALL report it.
- WHEN a focus outline is removed outside a `:not(:focus-visible)` rule THEN it SHALL report it.
- WHEN no file renders a main landmark or a skip link THEN it SHALL report it once for the project.
- WHEN code uses dynamic evaluation, the Function constructor, raw HTML injection or document writing THEN it SHALL report it.
- WHEN the project has no licence or no `.kiro` folder, or ignores `.kiro` THEN it SHALL report it.
- WHEN the same project is scanned twice THEN both reports SHALL be identical.
- Every report SHALL include the sentence "Automated checks cover about 50–60% of accessibility requirements; manual testing is still needed."
