# @nesso-how/opencode-plugin

An [OpenCode Desktop](https://opencode.ai) plugin for working on [Nesso](https://github.com/nesso-how/nesso). The **Nesso** title bar button starts development previews and runs code checks for the Nesso checkout of the current local session.

- **Previews:** Web, Desktop, Mobile, and Site. Web and Site previews get a free port, so several checkouts can run them side by side.
- **Checks:** formatting, architecture, code analysis, type checking, and lint, with failure logs and a warning when the checkout changes after a run.

## Install

```sh
opencode plugin add @nesso-how/opencode-plugin
```

Enable the plugin in **Settings → Extensions → Plugins**, then open a local session in a Nesso checkout.

The plugin runs on macOS and Linux. It starts Node and pnpm through your login shell, so both must be on that shell's `PATH`.
