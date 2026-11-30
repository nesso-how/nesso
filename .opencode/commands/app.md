---
description: Open the app for review; pass "desktop" for the Electron app or "mobile" for the phone-sized window
---

Options: $ARGUMENTS

If the options include `mobile`, run `pnpm dev:mobile` from this worktree in the background, reusing its window if already running; it starts its own server on the first free port from 5173. Otherwise, start `pnpm dev --host 127.0.0.1 --port <port> --strictPort` from this worktree in the background on a free port, reusing it if already running. Open it in a browser tab, or, if the options include `desktop`, run `NESSO_DEV_PORT=<port> pnpm desktop:dev` in the background. Report the URL and how to stop it.
