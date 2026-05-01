# Contributing to KeyPrompt

Thanks for taking the time to consider contributing — this is a small project
and small projects only stay healthy with a small number of focused changes.
A few notes to make that easier.

## Setting up

KeyPrompt has no build step. To work on it locally:

1. Clone the repo.
2. Open `chrome://extensions` in Chrome.
3. Toggle **Developer mode** (top-right).
4. Click **Load unpacked** and select the cloned folder.
5. Make changes to the source files. Hit **Reload** on the KeyPrompt card in
   `chrome://extensions` after each edit. Open tabs are auto-reinjected, so
   you don't need to manually refresh them.

For larger changes, run `./scripts/validate.sh` before opening a PR — it
parses the manifest, verifies referenced files exist, and runs `node --check`
on every JS file. There are no dependencies; just have `node` on your PATH.

## How to propose a change

For anything bigger than a one-line fix, **open an issue first** with a quick
description of what you want to change and why. This avoids the heartbreak of
a 400-line PR that gets closed because the direction was wrong.

For accepted changes:

1. Fork the repo, branch from `main`.
2. Keep PRs small and single-purpose. One concept per PR.
3. Run `./scripts/validate.sh` and confirm it passes.
4. Test manually on at least Gmail compose (a contenteditable) and any plain
   `<input>` form. These are the two main code paths.
5. Open the PR with a short description: what changed, why, and how you
   tested.

## Code style

- Plain JavaScript, no transpilers, no bundlers. The whole point is that the
  source you read is the source that runs.
- Comment the *why*, not the *what*. The code shows what; comments should
  add context the code can't.
- Prefer small, single-purpose functions. The biggest file in this repo is
  `content.js` and that's by design — keep it readable.
- Match the existing style for naming, indentation, and bracket placement.

## What's in scope

- Bug fixes — always welcome.
- Editor adapters for specific rich editors (Gmail, Notion, Slack, Lexical,
  ProseMirror, etc.) — very welcome.
- Better keyboard navigation, accessibility improvements.
- Docs improvements.
- New gestures or trigger options as opt-in alternatives.

## What's out of scope (for now)

- Build pipelines, bundlers, or framework rewrites.
- Telemetry, analytics, or remote config.
- Account systems or paid tiers (this may change once the Supabase sync layer
  lands, but only as opt-in).
- Anything that transmits user data off-device without explicit consent.

## Reporting bugs

Open an issue with:

- What you did (the steps).
- What you expected.
- What actually happened.
- Browser version + OS.
- A screenshot or short screen recording if there's anything visual.

For security-sensitive bugs, please email the maintainer directly instead of
opening a public issue.
