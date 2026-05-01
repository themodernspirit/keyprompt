/* ============================================================================
 * KeyPrompt — background.js (service worker, MV3)
 * ----------------------------------------------------------------------------
 * Today this is mostly a stub: it seeds the default vault on install and
 * routes a couple of messages between popup ↔ content. It's wired up so we
 * can drop in Supabase auth + sync without changing the manifest later.
 * ========================================================================== */

const VAULT_KEY = 'keyprompt.vault';

const DEFAULT_VAULT = {
  sections: [
    {
      id: 'personal',
      label: 'Personal Info',
      icon: '👤',
      items: [
        { id: 'p-name',  label: 'Full Name', value: 'Your Name' },
        { id: 'p-email', label: 'Email',     value: 'you@example.com' },
        { id: 'p-phone', label: 'Phone',     value: '+1 (555) 555-0123' }
      ]
    },
    {
      id: 'work',
      label: 'Work',
      icon: '💼',
      items: [
        { id: 'w-title',   label: 'Job Title', value: 'Your Role' },
        { id: 'w-company', label: 'Company',   value: 'Your Company' }
      ]
    },
    {
      id: 'templates',
      label: 'Templates',
      icon: '📝',
      items: [
        { id: 't-thanks', label: 'Thanks reply', value: 'Thanks so much for reaching out!' }
      ]
    }
  ]
};

// ----------------------------------------------------------------------------
// Install / upgrade — seed the vault if it's missing.
// We use chrome.storage.local (~10 MB) instead of sync (8 KB/item) so large
// templates don't hit the sync quota. If a vault was previously stored in
// sync, migrate it over on first run.
// ----------------------------------------------------------------------------
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  const existing = await chrome.storage.local.get(VAULT_KEY);
  if (!existing[VAULT_KEY]) {
    const synced = await chrome.storage.sync.get(VAULT_KEY);
    if (synced[VAULT_KEY]) {
      await chrome.storage.local.set({ [VAULT_KEY]: synced[VAULT_KEY] });
    } else {
      await chrome.storage.local.set({ [VAULT_KEY]: DEFAULT_VAULT });
    }
  }
  if (reason === 'install') {
    // Could open a welcome page here in the future.
    console.info('[KeyPrompt] installed.');
  }

  // Register the right-click menu entry. We removeAll first because
  // reinstalling the extension over an existing one would otherwise throw a
  // duplicate-id error. `contexts: ['editable']` scopes the menu item to
  // text fields, textareas, and contenteditable — exactly where it's useful.
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: 'keyprompt-insert',
    title: '🔑 Insert with KeyPrompt',
    contexts: ['editable']
  });

  // Auto-reinject content.js into every already-open tab. Without this, any
  // tab that was open before the install/update keeps running an orphaned
  // content script with a dead extension context — so Manage, the modal, and
  // the storage listener all stop working until you refresh that tab.
  await reinjectAllTabs();
});

// When the user picks our context-menu entry, message the right frame in the
// right tab so the content script can open its modal. We pass the click info
// through; content.js uses the frameId+coords it captured during the
// `contextmenu` event to position the modal correctly.
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'keyprompt-insert') return;
  if (!tab?.id) return;
  chrome.tabs.sendMessage(
    tab.id,
    { type: 'context-menu:open' },
    { frameId: info.frameId ?? 0 },
    () => void chrome.runtime.lastError // suppress "no receiver" log noise
  );
});

async function reinjectAllTabs() {
  let tabs;
  try {
    tabs = await chrome.tabs.query({});
  } catch (_) { return; }

  for (const tab of tabs) {
    // Skip pages chrome won't let us inject into.
    if (!tab.id || !tab.url) continue;
    if (!/^https?:|^file:/.test(tab.url)) continue;
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        files: ['content.js']
      });
    } catch (_) {
      // Ignore per-tab failures (e.g. chrome:// pages, web stores).
    }
  }
}

// ----------------------------------------------------------------------------
// Message routing — anything that needs to talk to a remote service goes here.
// Right now only `ping` is used, as a sanity check for the popup.
// ----------------------------------------------------------------------------
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  switch (msg?.type) {
    case 'ping':
      sendResponse({ ok: true, ts: Date.now() });
      return false;

    case 'manage:open':
      // Open the vault management UI in a new tab (content scripts can't
      // open the toolbar popup directly).
      chrome.runtime.openOptionsPage().then(
        () => sendResponse({ ok: true }),
        (err) => sendResponse({ ok: false, error: String(err) })
      );
      return true; // keep the message channel open for the async response

    case 'auth:status':
      // Future: check Supabase session here.
      sendResponse({ signedIn: false });
      return false;

    case 'auth:signIn':
      // Future: kick off Supabase OAuth via chrome.identity.launchWebAuthFlow.
      sendResponse({ ok: false, error: 'Not implemented yet' });
      return false;

    default:
      return false;
  }
});
