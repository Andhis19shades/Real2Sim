# Contributing to Real2Sim

Thanks for contributing. The repository is organized around independently developed modules that connect through documented artifacts.

## 1. Choose a module

Before coding, read:
- [System architecture](docs/architecture.md)
- [Data contracts](docs/data-contracts.md)
- The README in the module you are changing

Keep changes inside your module unless a shared contract or integration change is required. Discuss cross-module changes before implementing them.

## 2. Branch workflow

Use a short descriptive branch name:

```text
feature/opencv-frame-ingestion
feature/blender-asset-export
feature/mujoco-scene-loader
fix/perception-coordinate-transform
docs/update-data-contracts
```

Typical workflow:

```bash
git clone https://github.com/Andhis19shades/Real2Sim.git
cd Real2Sim
git switch -c feature/your-module-change

# Make and test your changes
git status
git add <specific-files>
git commit -m "feat(opencv): add frame ingestion"
git push -u origin feature/your-module-change
```

Open a pull request into `main`. Avoid committing directly to `main`.

## 3. Pull request checklist

- [ ] The change has a clear purpose and module owner.
- [ ] Inputs and outputs are documented.
- [ ] Shared contracts are unchanged, or the change is explained.
- [ ] Tests or a reproducible manual verification are included.
- [ ] Setup instructions and dependencies are updated.
- [ ] No credentials, private datasets, local absolute paths, or generated caches are committed.
- [ ] Large files are stored using the agreed storage method.
- [ ] The PR explains any limitations or follow-up work.

## 4. Code and artifact conventions

- Prefer clear names and small modules with one responsibility.
- Keep configuration outside source code.
- Use paths relative to a configured project/run directory.
- Log stage name, run ID, status, and actionable error details.
- Preserve original source inputs; write generated data to a separate output location.
- Record units and coordinate frames for all physical measurements.
- Do not change a shared schema without coordinating with affected module owners.

## 5. Commit messages

Use a conventional, readable format:

```text
feat(capture): add video ingestion
feat(perception): export structured detections
feat(reconstruction): add mesh export manifest
feat(simulation): load scene assets
fix(integration): report failed stages
test(validation): add metric fixtures
docs(architecture): clarify coordinate frames
```

## 6. Dependencies and large files

Each module should list its own tested dependencies and versions. Avoid one oversized environment until the team has a concrete integration need.

Do not commit raw videos, large datasets, generated meshes, renders, caches, model weights, or machine-specific application files by default. Use Git LFS or an agreed external artifact store after the team decides on a policy.
