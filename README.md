# Hytale UI VS Code Extension

A focused VS Code extension for Hytale `.ui` files with syntax highlighting, validation, and helpful editor tooling.

## Features

- Syntax highlighting for Hytale UI `.ui` files
- Diagnostics for common pitfalls (invalid group naming, unsupported attributes, missing imports, etc.)
- Import navigation (Ctrl/Cmd+Click on import paths)
- Asset indexing support to improve IntelliSense for custom UI projects

## Getting Started

1. Install the extension from the VS Code Marketplace.
2. Open any `.ui` file.
3. Enjoy syntax highlighting and diagnostics.

## Configuration

This extension exposes a few settings:

- `hytaleUi.unpackedAssetsRoot`
  - Path to your unpacked server assets root (relative to the workspace)
  - Default: `data/assets/Common`
- `hytaleUi.enableAssetsIndexing`
  - Enable indexing of unpacked assets for improved UI import resolution and IntelliSense
  - Default: `true`

## Development

- Package locally: `npx @vscode/vsce package`
- Publish: `npx @vscode/vsce publish -p <VSCE_PAT>`

The CI workflow will also package a `.vsix` and attach it to GitHub Releases, and publish to the Marketplace when `VSCE_PAT` is set in repo secrets.

## License

AGPL-3.0
