# Codex + Blender MCP workflow

This guide connects Codex to Blender for interactive scene reconstruction work in Real2Sim. It uses the external [blender-chatgpt-mcp](https://github.com/bakaroart/blender-chatgpt-mcp) project as a local tool bridge. Real2Sim remains the owner of reconstruction inputs, artifacts, manifests, and downstream simulation contracts.

## Compatibility

- Target Blender version for this project: **5.3.1**.
- The bridge project states Blender 5.1+ support and reports testing with 5.1.2. Blender 5.3.1 is therefore the intended target here, but this exact combination has not yet been validated by Real2Sim.
- Install Node.js 20 or newer and Codex.

## Install and connect

1. Clone `bakaroart/blender-chatgpt-mcp` separately from Real2Sim. Follow its current README to install dependencies, build the add-on, install it in Blender, and start the local bridge and MCP server.
2. Set the add-on's Project Root to a dedicated local Real2Sim run or scratch directory. Keep it inside the allowed project root and avoid pointing it at a directory containing unrelated files.
3. Generate the bridge token in Blender and place it only in the MCP project's local `.env` as `BLENDER_BRIDGE_TOKEN`. Do not commit `.env`, the token, or account credentials.
4. Start Blender and the bridge, then start the MCP server. The expected local endpoint is `http://127.0.0.1:3000/mcp`.
5. Start a fresh Codex session rooted in this Real2Sim checkout. The project config in `.codex/config.toml` registers that endpoint.
6. In Codex, inspect the scene first. Use `blender_save_copy` to make a named `.blend` checkpoint before substantial edits.

The local MCP project does not need an OpenAI API key. Keep MCP tool approval in prompt mode while getting familiar with scene changes.

## Current tool boundary

The bridge provides typed scene inspection and editing tools, previews, and safe `.blend` copies. Its documented tool set does not provide generic Python execution or a direct Real2Sim manifest, mesh-export, or MuJoCo conversion tool. Use Blender's normal export workflow for downstream mesh files, then record the exported asset and its metadata under the Real2Sim data contract. Do not treat an interactive Codex-edited scene as a reproducible pipeline stage until an automated adapter and validation checks exist.

## Real2Sim handoff

For each reconstruction checkpoint, preserve:

- source observation IDs and input package reference;
- Blender version and bridge revision;
- units, axis convention, origin, scale, and relevant transforms;
- the `.blend` checkpoint and any exported mesh files;
- whether geometry was measured, reconstructed, manually authored, or inferred;
- export warnings and downstream mesh validation results.

Keep large source data and generated binaries out of normal Git history. Store artifacts in the project's approved run storage and commit only small fixtures and documentation.

## First validation slice

Before relying on Blender 5.3.1 for project work, validate the local setup manually: connect Codex, inspect an empty scene, create a simple correctly scaled primitive, save a `.blend` copy, reopen it in Blender, and confirm the scene and metadata are intact. Separately verify the normal Blender export path and that the exported asset opens in the chosen downstream tool. Record the Blender and bridge versions with the results. This is a manual compatibility check, not a claim that the full Real2Sim pipeline is automated.
