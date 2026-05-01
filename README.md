# 🔑 KeyPrompt

> Cmd-click any field on any website. Pick a saved snippet. It appears.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Version](https://img.shields.io/badge/version-0.1.0-brightgreen.svg)](./CHANGELOG.md)
[![Manifest V3](https://img.shields.io/badge/manifest-v3-orange.svg)](./manifest.json)
[![Sponsor](https://img.shields.io/badge/%E2%98%95-buy%20me%20a%20coffee-yellow.svg)](https://www.buymeacoffee.com/paulgoinsdesign)

KeyPrompt is a tiny Chrome extension that lives quietly in your toolbar until
you need it. **Cmd-click (Mac)** or **Ctrl-click (Win/Linux)** any text field
on any website and a small modal pops up with everything you reach for over
and over — your name, your work email, your address, that thank-you reply you
keep retyping. Pick one and it's in the field. No copy-paste, no flipping
between windows, no autofill warnings.

You can also right-click any field and pick **🔑 Insert with KeyPrompt** from
the OS context menu — same modal, more discoverable.

> **Screenshot / demo GIF coming soon** — record yourself Cmd+clicking a Gmail
> compose window, picking an item, and watching it insert. That 8-second loop
> sells the whole product.

---

## Why?

Every time you fill out the same form fields with the same answers, you're
losing seconds you'll never get back. KeyPrompt is for the people who notice
that. It's not a password manager — it's the lighter cousin: a personal
clipboard for your life.

## Features

- **Two ways to summon** — Cmd/Ctrl-Click for speed, right-click for
  discoverability.
- **Works on any text field** — `<input>`, `<textarea>`, `contenteditable`,
  even rich editors like Gmail compose.
- **Plays nice with React, Vue, Svelte** — uses the native value setter and
  fires `input` / `change` events, so controlled inputs see the change.
- **Search-as-you-type** with arrow-key navigation and ↵ to insert.
- **Shadow-DOM isolation** — host page styles can't touch the modal, the modal
  can't leak into the host page.
- **Local-first storage** — your snippets live in `chrome.storage.local` (~10 MB).
  No accounts, no servers, no analytics.
- **Manage UI** with full Import / Export of your vault as JSON.

## Install

### From the Chrome Web Store *(coming soon)*

A one-click install link will live here once the listing is live.

### Manual install (for now)

1. Clone or download this repo.
2. Open `chrome://extensions` in Chrome.
3. Toggle **Developer mode** (top-right).
4. Click **Load unpacked** and select the `KeyPrompt` folder.
5. Pin the 🔑 icon to your toolbar.

## Try it

1. Open any page with a form — Gmail compose, a signup screen, a Google Form.
2. **Cmd-Click** (Mac) or **Ctrl-Click** (Win/Linux) inside any text field, or
   right-click and pick "🔑 Insert with KeyPrompt".
3. Type to filter, arrow keys to navigate, ↵ to insert, Esc to dismiss.

## Editing your vault

Click the toolbar icon to open the settings panel, or pick **Manage** from
inside the in-page modal. Add or rename sections, add items, edit values.
Changes save automatically and the in-page modal picks them up live. Use
**Import / Export** to move your vault between machines.

## Privacy

Your data never leaves your browser. KeyPrompt makes zero network requests,
has no analytics, and uses no third-party SDKs. See [PRIVACY.md](./PRIVACY.md)
for the full policy and an explanation of why each Chrome permission is needed.

## Project layout

```
KeyPrompt/
├── manifest.json     — MV3 manifest
├── content.js        — the floating modal (the whole MVP, single file)
├── background.js     — service worker; menu, install hook, future auth
├── popup.html/js/css — vault management UI (also opens as the settings tab)
├── icons/            — 16/48/128 PNGs
├── LICENSE           — MIT
├── CHANGELOG.md
├── PRIVACY.md
└── README.md
```

## Roadmap

- Supabase auth + end-to-end encrypted cross-device sync.
- Smart suggestions (detect a "Phone" field → preselect your phone item).
- Per-site overrides + per-site disable.
- Import from 1Password / Bitwarden CSV.
- Optional global hotkey (`Ctrl+Shift+K`) as a third trigger.
- Master-passphrase encryption for sensitive vaults.

See [CHANGELOG.md](./CHANGELOG.md) for what's already shipped.

## Sponsor / coffee

KeyPrompt is built and maintained by [@themodernspirit](https://github.com/themodernspirit).
If it saves you time, the easiest way to say thanks is:

- ☕ [Buy me a coffee](https://www.buymeacoffee.com/paulgoinsdesign)
- 💖 [GitHub Sponsors](https://github.com/sponsors/themodernspirit)

Replace the placeholder handles before publishing.

## Contributing

Issues and pull requests welcome. Please keep PRs focused — small, single-purpose
changes are way more likely to land than sprawling refactors. For substantial
changes, open an issue first to discuss the direction.

## License

[MIT](./LICENSE) — do whatever you want with this, just keep the copyright
notice.
