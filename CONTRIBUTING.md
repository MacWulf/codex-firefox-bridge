# Contributing

Thanks for contributing.

## Before you open a pull request

1. Keep changes scoped and well documented.
2. Preserve the extension/native-host contract unless the change intentionally updates both sides.
3. Avoid introducing remote hosted code, dynamic code loading, or secret-bearing test fixtures.

## Local setup

```powershell
npm install
npm.cmd run build
npm.cmd run build:extension
```

## Packaging

```powershell
npm.cmd run package:extension
npm.cmd run package:local-bridge
npm.cmd run package:source
```

## Pull request guidance

- Explain the user-facing behavior change.
- Call out permission, security, or packaging changes explicitly.
- Keep public documentation current when install or runtime behavior changes.
