# Installing and distributing `latch-plugin`

The plugin lives in `plugin/latch-plugin/`. Its source, the `latch` tool, stays in this repo
(`agent/`), pinned to a commit in `plugin.yaml` (`build.source_commit`).

## Install it

Anyone can install it straight from this repo. Nothing has to be listed anywhere first.

**Claude Code**

```bash
/plugin marketplace add sollid-web/latch
/plugin install latch-plugin@latch
```

**npx skills** (works with any agent that reads a SKILL.md)

```bash
npx skills add sollid-web/latch --skill latch-plugin
```

The marketplace entry is `.claude-plugin/marketplace.json` at the root of this repo.

## About the OKX Plugin Store

This plugin was written to the OKX Plugin Store's format, and earlier versions of this file
explained how to submit it by forking `okx/plugin-store` and opening a pull request. **That route
is closed.** As of 6 December 2026 the `okx/plugin-store` README states:

> External submissions from independent developers are not accepted at this time. Popular plugins
> are proactively curated and added by our team.

The repository's Pull requests tab is not available either, so a pull request cannot be opened at
all. (OKX's own Learn article at `web3.okx.com/learn/web3-plugins` still describes the pull-request
route; it predates the change.)

Two things would need to be true before `latch-plugin` could be listed there:

1. OKX would have to reopen submissions to independent developers.
2. Latch's vault contracts would have to be on OKX's approved protocol whitelist. The Onchain OS
   plugin documentation requires that "any on-chain contracts a Plugin interacts with must be
   within the platform's approved protocol whitelist", and plugins must pass a security review
   covering code security, permission compliance and behavioural consistency.

Neither is in this project's hands today, so the plugin is distributed from this repo instead, with
the two commands above. The format is kept as OKX expects it, so nothing has to be rewritten if the
store reopens.
