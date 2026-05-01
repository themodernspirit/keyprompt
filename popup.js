/* ============================================================================
 * KeyPrompt — popup.js
 * ----------------------------------------------------------------------------
 * Lightweight management UI for the vault. Reads/writes chrome.storage.sync;
 * the content script picks up changes live via storage.onChanged.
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
        { id: 'p-email', label: 'Email',     value: 'you@example.com' }
      ]
    }
  ]
};

let vault = DEFAULT_VAULT;

// --- Storage --------------------------------------------------------------
// We store the vault in chrome.storage.local (~10 MB). chrome.storage.sync
// is too small (8 KB per item) for templates of any meaningful length.
// On first load, migrate any existing vault out of sync into local.
async function loadVault() {
  const out = await chrome.storage.local.get(VAULT_KEY);
  if (out[VAULT_KEY]) {
    vault = out[VAULT_KEY];
    return;
  }
  const synced = await chrome.storage.sync.get(VAULT_KEY);
  if (synced[VAULT_KEY]) {
    vault = synced[VAULT_KEY];
    await chrome.storage.local.set({ [VAULT_KEY]: vault });
    return;
  }
  vault = DEFAULT_VAULT;
}

// Debounced save — typing into an input fires per-keystroke.
let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    chrome.storage.local.set({ [VAULT_KEY]: vault }).catch(err => {
      console.error('[KeyPrompt] save failed:', err);
      alert(`Couldn't save your changes: ${err.message}`);
    });
  }, 200);
}

// --- ID helpers -----------------------------------------------------------
const newId = (prefix) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

// --- Render ---------------------------------------------------------------
function render() {
  const root = document.getElementById('sections');
  root.innerHTML = '';

  vault.sections.forEach((section, sIdx) => {
    const sec = document.createElement('div');
    sec.className = 'section';

    // Header
    const head = document.createElement('div');
    head.className = 'sec-head';

    const icon = document.createElement('input');
    icon.className = 'label';
    icon.style.maxWidth = '32px';
    icon.style.textAlign = 'center';
    icon.style.textTransform = 'none';
    icon.value = section.icon || '•';
    icon.title = 'Section icon (emoji)';
    icon.addEventListener('input', () => { section.icon = icon.value; scheduleSave(); });
    head.appendChild(icon);

    const label = document.createElement('input');
    label.className = 'label';
    label.value = section.label;
    label.addEventListener('input', () => { section.label = label.value; scheduleSave(); });
    head.appendChild(label);

    const actions = document.createElement('div');
    actions.className = 'sec-actions';

    const delSec = document.createElement('button');
    delSec.className = 'icon-btn danger';
    delSec.title = 'Delete section';
    delSec.textContent = '×';
    delSec.addEventListener('click', () => {
      if (!confirm(`Delete section "${section.label}"?`)) return;
      vault.sections.splice(sIdx, 1);
      scheduleSave();
      render();
    });
    actions.appendChild(delSec);
    head.appendChild(actions);

    sec.appendChild(head);

    // Items
    const list = document.createElement('div');
    list.className = 'items';

    section.items.forEach((item, iIdx) => {
      const row = document.createElement('div');
      row.className = 'item';

      const lbl = document.createElement('input');
      lbl.placeholder = 'Label';
      lbl.value = item.label;
      lbl.addEventListener('input', () => { item.label = lbl.value; scheduleSave(); });

      const val = document.createElement('input');
      val.placeholder = 'Value';
      val.value = item.value;
      val.addEventListener('input', () => { item.value = val.value; scheduleSave(); });

      const del = document.createElement('button');
      del.className = 'icon-btn danger';
      del.title = 'Delete';
      del.textContent = '×';
      del.addEventListener('click', () => {
        section.items.splice(iIdx, 1);
        scheduleSave();
        render();
      });

      row.append(lbl, val, del);
      list.appendChild(row);
    });

    const add = document.createElement('button');
    add.className = 'add-item';
    add.textContent = '+ Add item';
    add.addEventListener('click', () => {
      section.items.push({ id: newId('it'), label: 'New item', value: '' });
      scheduleSave();
      render();
    });
    list.appendChild(add);

    sec.appendChild(list);
    root.appendChild(sec);
  });
}

// --- Footer actions -------------------------------------------------------
document.getElementById('addSection').addEventListener('click', () => {
  vault.sections.push({
    id: newId('sec'),
    label: 'New Section',
    icon: '✨',
    items: []
  });
  scheduleSave();
  render();
});

// --- Import --------------------------------------------------------------
// "Import" is a thin wrapper that triggers a hidden <input type="file">.
// On selection we read the JSON, validate it has the right shape, ask the
// user to confirm, then replace the entire vault. Replace (not merge)
// keeps the model simple and matches what Export hands you.
const importBtn  = document.getElementById('importBtn');
const importFile = document.getElementById('importFile');

importBtn.addEventListener('click', async () => {
  // Toolbar popups auto-close the moment focus leaves them, which kills the
  // OS file picker before it can even appear. If we're in that context, kick
  // the user over to the full-tab settings page (same popup.html, but in a
  // real tab where file inputs behave normally).
  if (await isToolbarPopup()) {
    chrome.runtime.openOptionsPage();
    return;
  }
  importFile.click();
});

// `chrome.tabs.getCurrent()` returns the current tab when this page is
// running in one, and `undefined` when it's running as the toolbar popup.
// Doesn't require the `tabs` permission.
function isToolbarPopup() {
  return new Promise(resolve => {
    try {
      chrome.tabs.getCurrent(tab => resolve(!tab));
    } catch (_) {
      resolve(false);
    }
  });
}

importFile.addEventListener('change', async () => {
  const file = importFile.files && importFile.files[0];
  // Reset the input so picking the same file twice in a row still fires `change`.
  importFile.value = '';
  if (!file) return;

  let parsed;
  try {
    const text = await file.text();
    parsed = JSON.parse(text);
  } catch (err) {
    alert(`Couldn't read that file as JSON.\n\n${err.message}`);
    return;
  }

  const validation = validateVault(parsed);
  if (!validation.ok) {
    alert(`That file doesn't look like a KeyPrompt vault.\n\n${validation.error}`);
    return;
  }

  const sectionCount = parsed.sections.length;
  const itemCount = parsed.sections.reduce((n, s) => n + s.items.length, 0);
  const ok = confirm(
    `Import ${sectionCount} section${sectionCount === 1 ? '' : 's'} ` +
    `(${itemCount} item${itemCount === 1 ? '' : 's'})?\n\n` +
    `This REPLACES your current vault. Export first if you want a backup.`
  );
  if (!ok) return;

  vault = normalizeVault(parsed);
  try {
    await chrome.storage.local.set({ [VAULT_KEY]: vault });
  } catch (err) {
    alert(`Import failed while saving: ${err.message}`);
    return;
  }
  render();
});

// Lightweight schema check — strict enough to catch garbage, loose enough
// to forgive minor differences from hand-edited or older-format JSON.
function validateVault(v) {
  if (!v || typeof v !== 'object') return { ok: false, error: 'Not an object.' };
  if (!Array.isArray(v.sections)) return { ok: false, error: 'Missing `sections` array.' };
  for (const [i, sec] of v.sections.entries()) {
    if (!sec || typeof sec !== 'object')
      return { ok: false, error: `Section #${i + 1} is not an object.` };
    if (typeof sec.label !== 'string')
      return { ok: false, error: `Section #${i + 1} is missing a string \`label\`.` };
    if (!Array.isArray(sec.items))
      return { ok: false, error: `Section "${sec.label}" is missing an \`items\` array.` };
    for (const [j, it] of sec.items.entries()) {
      if (!it || typeof it !== 'object')
        return { ok: false, error: `Item #${j + 1} in "${sec.label}" is not an object.` };
      if (typeof it.label !== 'string' || typeof it.value !== 'string')
        return { ok: false, error: `Item #${j + 1} in "${sec.label}" needs string \`label\` and \`value\`.` };
    }
  }
  return { ok: true };
}

// Fill in any missing IDs / icons so imported data plays nicely with the rest
// of the app (which assumes every section + item has a stable ID).
function normalizeVault(v) {
  return {
    sections: v.sections.map(sec => ({
      id:    sec.id    || newId('sec'),
      icon:  sec.icon  || '✨',
      label: sec.label,
      items: sec.items.map(it => ({
        id:    it.id    || newId('it'),
        label: it.label,
        value: it.value
      }))
    }))
  };
}

document.getElementById('exportBtn').addEventListener('click', async () => {
  const blob = new Blob([JSON.stringify(vault, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `keyprompt-vault-${new Date().toISOString().slice(0,10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// --- Boot -----------------------------------------------------------------
(async () => {
  await loadVault();
  render();
})();
