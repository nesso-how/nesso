# Contributing to Nesso

Feedback from people learning with Nesso is what shapes the beta. Questions, experiences, and ideas you'd like to explore belong in [Discussions](https://github.com/nesso-how/nesso/discussions), while a reproducible bug or a concrete improvement deserves an [issue](https://github.com/nesso-how/nesso/issues/new/choose) with the matching template. Please report suspected vulnerabilities [privately](SECURITY.md).

External pull requests are welcome. For a change to behavior, describe the problem and agree on the intended outcome in the issue before building it. A small documentation correction can go straight to a pull request.

## Run the app locally

Clone the repository (fork it first if you need a place to push). Use Node.js 24 and the pnpm version in [`package.json`](package.json). From the checkout:

```sh
pnpm install
pnpm desktop
```

For live reload, run `pnpm dev --strictPort` in one terminal and `pnpm desktop:dev` in another. To use a port other than 5173, pass `--port <port>` to `pnpm dev` and set `NESSO_DEV_PORT=<port>` for `pnpm desktop:dev`. Both desktop commands use `.nesso-dev/` in the checkout, separate from the installed app. For the web demo alone, run `pnpm dev`.

OpenCode Desktop users on macOS and Linux can start previews and run checks from the **Nesso** title bar button:

```sh
opencode plugin add @nesso-how/opencode-plugin
```

Enable the plugin in **Settings → Extensions → Plugins**, then open a local session in the checkout.

## Send a change

1. Start a branch from the latest `main`, named for the change, such as `fix/map-selection`. The [architecture and package index](docs/architecture.md) can help you find the owning module.
2. Try the change in the app or through its public API, and extend a nearby test if there's behavior worth protecting. Before pushing, run the usual checks (`pnpm lint`, `pnpm format:check`, `pnpm build`, and `pnpm test`). For UI changes, inspect the affected scenes with `pnpm snap`.

   Prefer clear names and types. Use brief comments to explain a non-obvious decision, constraint, or workaround. Avoid restating what the code does.

   Run `pnpm check:architecture` while editing. It checks source rules in tracked files and untracked files that Git does not ignore. You can run it before staging or committing.

   Before opening the PR, run `pnpm pr:check`. It runs `pnpm check:architecture --git`, which also fetches `origin` and checks the branch name, commit subjects, and that the branch includes the latest `origin/main`. It also runs `pnpm test:e2e` and renders every `pnpm snap` scene in the default and compact layouts on desktop and static web, as CI does, unless the branch only changes `scripts/`, `.github/`, `.opencode/`, `docs/`, or Markdown files. After code changes, also run `pnpm analyze --summary` and look at what your branch introduced with `pnpm analyze audit --base origin/main`.

3. Push to your fork or branch and open a PR against `main`. Fill in the [PR template](.github/pull_request_template.md) with what changed and how you tested it. Link the issue when there is one.
4. Use a [Conventional Commit](https://www.conventionalcommits.org/) title such as `fix(maps): preserve selection after rename`. Squash merges turn the PR title into the changelog entry, so keep it under 72 characters and describe the result. The [title check](.github/workflows/pr-title.yml) lists the accepted types.

To try an existing pull request locally, `pnpm pr:checkout <number>` checks it out and installs its dependencies.

Maintainers develop Nesso with coding agents through an [OpenCode workflow](docs/development.md) for issues, reviews, and releases. You don't need it to contribute. Any editor or agent works, and agents that read [`AGENTS.md`](AGENTS.md) follow the project's rules. See [testing](docs/testing.md) for test levels and property tests, [profiling](docs/profiling.md) for performance work, [visual checks](docs/visual-checks.md) for inspecting UI changes, and [releases](docs/releases.md) for publishing.
