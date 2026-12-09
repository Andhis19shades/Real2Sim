# Shared Schemas

Place versioned machine-readable contracts here once the team has agreed on them.

## Planned schema files

- `run-manifest.schema.json`
- `capture-manifest.schema.json`
- `perception-result.schema.json`
- `asset-manifest.schema.json`
- `simulation-result.schema.json`
- `validation-report.schema.json`

## Rules

- Every schema has a name and version.
- Include small valid and invalid example fixtures.
- Validate producer outputs before they are handed downstream.
- Validate consumer inputs before processing.
- Breaking changes require a major version change and a migration note.
- Keep project-wide coordinate and unit conventions in sync with [data contracts](../../docs/data-contracts.md).

No formal JSON Schema files are declared stable yet.
