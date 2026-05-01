/* ============================================================================
 * KeyPrompt — content.js
 * ----------------------------------------------------------------------------
 * Listens for Ctrl/Cmd + Click inside any editable field on any webpage.
 * Renders a Shadow-DOM-isolated floating modal near the cursor, lets the user
 * pick a saved snippet, and inserts it into the original field.
 *
 * MVP — single file, no build step. All CSS is inlined into the Shadow Root so
 * we can't be touched by host-page styles (and we can't leak into them either).
 * ========================================================================== */

(() => {
  'use strict';

  // Each injection of this script publishes its own token to the page. When
  // the extension is reloaded and the background re-injects content.js, the
  // OLD instance's listeners are still attached to `document` (we can't undo
  // them — we no longer have references), but they'll see a different token
  // and silently no-op. The newest instance is always authoritative.
  const INSTANCE = Symbol('keyprompt');
  const isCurrentInstance = () => window.__KEYPROMPT_ACTIVE === INSTANCE;
  window.__KEYPROMPT_ACTIVE = INSTANCE;

  // If a previous orphaned instance left a modal in the DOM, scrub it.
  const stale = document.getElementById('keyprompt-host');
  if (stale) stale.remove();

  // Cache the settings page URL while the runtime is alive. If the extension
  // is later reloaded and this content script becomes orphaned, this string
  // still works as a fallback so Manage can open a tab via window.open()
  // without needing to reach the (dead) background worker.
  const SETTINGS_URL = (() => {
    try { return chrome.runtime.getURL('popup.html'); } catch (_) { return null; }
  })();

  // ---------------------------------------------------------------------------
  // Default vault — used the first time the extension runs (or as a fallback
  // when chrome.storage isn't ready). Shape matches what's stored in
  // chrome.storage.sync under the key `keyprompt.vault`.
  // ---------------------------------------------------------------------------
  const DEFAULT_VAULT = {
    sections: [
      {
        id: 'personal',
        label: 'Personal Info',
        icon: '👤',
        items: [
          { id: 'p-name',   label: 'Full Name', value: 'Paul Goins' },
          { id: 'p-email',  label: 'Email',     value: 'paulgoinsdesign@gmail.com' },
          { id: 'p-phone',  label: 'Phone',     value: '+1 (555) 555-0123' },
          { id: 'p-addr',   label: 'Address',   value: '123 Main St, San Francisco, CA 94105' }
        ]
      },
      {
        id: 'work',
        label: 'Work',
        icon: '💼',
        items: [
          { id: 'w-title',   label: 'Job Title', value: 'Product Designer' },
          { id: 'w-company', label: 'Company',   value: 'KeyPrompt Labs' },
          { id: 'w-email',   label: 'Work Email', value: 'paul@keyprompt.app' }
        ]
      },
      {
        id: 'templates',
        label: 'Templates',
        icon: '📝',
        items: [
          {
            id: 't-thanks',
            label: 'Thank-you reply',
            value: 'Thanks so much for reaching out — really appreciate you taking the time. I’ll get back to you with details by end of week.'
          },
          {
            id: 't-intro',
            label: 'Quick intro',
            value: 'Hi, I’m Paul — designer & builder working on small, useful tools. Happy to chat anytime.'
          }
        ]
      }
    ]
  };

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  /** The DOM element the user Ctrl/Cmd-clicked. We insert into this on commit. */
  let targetField = null;
  /** Saved selection range for contenteditable targets. */
  let savedRange = null;
  /** The host element on the page that holds our shadow root. */
  let hostEl = null;
  /** The shadow root — all UI lives inside this. */
  let shadow = null;
  /** Currently rendered vault data. */
  let vault = DEFAULT_VAULT;
  /** Currently expanded section IDs (Set). All open by default. */
  let openSections = new Set(DEFAULT_VAULT.sections.map(s => s.id));
  /** Index of focused item in the flattened, filtered list. */
  let activeIndex = 0;
  /** Current search query. */
  let query = '';

  // ---------------------------------------------------------------------------
  // Storage helpers — chrome.storage.local. We use `local` (~10 MB) instead of
  // `sync` (8 KB per item) because long template snippets blow past sync's
  // per-item quota immediately. Cross-device sync is a future job for the
  // Supabase layer, where it can be done with client-side encryption.
  //
  // One-time migration: if local is empty but sync has a vault, pull it over.
  // ---------------------------------------------------------------------------
  const storage = {
    async load() {
      try {
        const out = await chrome.storage.local.get('keyprompt.vault');
        if (out && out['keyprompt.vault']) return out['keyprompt.vault'];
        // Migrate from sync if this is the first run after the switch.
        const synced = await chrome.storage.sync.get('keyprompt.vault');
        if (synced && synced['keyprompt.vault']) {
          await chrome.storage.local.set({ 'keyprompt.vault': synced['keyprompt.vault'] });
          return synced['keyprompt.vault'];
        }
      } catch (_) { /* extension context invalidated, etc. */ }
      return DEFAULT_VAULT;
    },
    async save(v) {
      try { await chrome.storage.local.set({ 'keyprompt.vault': v }); } catch (_) {}
    }
  };

  // Hot-reload the vault when the popup edits it.
  if (chrome?.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes['keyprompt.vault']) {
        vault = changes['keyprompt.vault'].newValue || DEFAULT_VAULT;
        if (isOpen()) render();
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Field detection — what counts as an "editable" field for our purposes.
  // ---------------------------------------------------------------------------
  const NON_TEXT_INPUT_TYPES = new Set([
    'checkbox', 'radio', 'button', 'submit', 'reset',
    'file', 'image', 'color', 'range', 'hidden'
  ]);

  function isEditableField(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.disabled || el.readOnly) return false;
    const tag = el.tagName;
    if (tag === 'TEXTAREA') return true;
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      return !NON_TEXT_INPUT_TYPES.has(type);
    }
    if (el.isContentEditable) return true;
    return false;
  }

  // ---------------------------------------------------------------------------
  // Click handler — entry point.
  // ---------------------------------------------------------------------------
  // The "speed shortcut" gesture is platform-specific:
  //   - Mac:  Cmd+Click  (Ctrl+Click on Mac is the OS-level right-click and
  //                       must stay free, so the user can hit our context-
  //                       menu entry.)
  //   - Win/Linux: Ctrl+Click
  const IS_MAC = /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
  const isSpeedGesture = (e) => IS_MAC ? e.metaKey : e.ctrlKey;

  // We use `mousedown` (capture phase) so we can preempt the page's own
  // handlers and prevent text-selection / focus jitter.
  document.addEventListener('mousedown', onMouseDown, true);

  // The right-click flow has two responsibilities:
  //  (a) On macOS Ctrl+Click — which the OS treats as right-click — suppress
  //      the native context menu so our modal opens cleanly.
  //  (b) On every other right-click inside an editable field, remember the
  //      cursor coords and the field. If the user then picks our context-
  //      menu entry, the background sends `context-menu:open` and we reuse
  //      those coords to position the modal exactly where the menu was.
  let lastRightClick = null; // { x, y, field } | null

  document.addEventListener('contextmenu', (e) => {
    if (!isCurrentInstance()) return;
    const path = e.composedPath ? e.composedPath() : [e.target];
    const field = path.find(isEditableField);

    // (a) Speed-shortcut gesture — suppress the OS menu so our modal opens
    // alone. (On Mac this is Cmd+Click; on Win/Linux, Ctrl+Click. Mac
    // Ctrl+Click intentionally falls through to the OS menu so users can
    // pick our "🔑 Insert with KeyPrompt" entry there.)
    if (isSpeedGesture(e) && field) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    // (b) Plain right-click — remember coords for the menu callback.
    if (field) {
      lastRightClick = { x: e.clientX, y: e.clientY, field };
    }
  }, true);

  // Background sends this when the user picks "🔑 Insert with KeyPrompt"
  // from the OS context menu.
  if (chrome?.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (!isCurrentInstance()) return;
      if (msg?.type !== 'context-menu:open') return;

      const ctx = lastRightClick;
      const field = ctx?.field || (isEditableField(document.activeElement) ? document.activeElement : null);
      if (!field) return;

      targetField = field;
      savedRange = captureSelection(field);

      // Prefer the remembered cursor position. Fall back to anchoring just
      // below the field if we somehow lost it.
      const coords = ctx
        ? { x: ctx.x, y: ctx.y }
        : (() => {
            const r = field.getBoundingClientRect();
            return { x: r.left, y: r.bottom + 4 };
          })();

      lastRightClick = null;
      openModal(coords);
    });
  }

  function onMouseDown(e) {
    // Bail if a newer instance of this script has taken over (e.g. after the
    // extension was reloaded and the background re-injected content.js).
    if (!isCurrentInstance()) return;
    if (!isSpeedGesture(e)) return;
    if (e.button !== 0) return; // left-click only

    // Walk up from the actual click target — sometimes you click a wrapper.
    const path = e.composedPath ? e.composedPath() : [e.target];
    const field = path.find(isEditableField);
    if (!field) return;

    // Don't trigger inside our own modal.
    if (hostEl && path.includes(hostEl)) return;

    e.preventDefault();
    e.stopPropagation();

    targetField = field;
    savedRange = captureSelection(field);
    openModal({ x: e.clientX, y: e.clientY });
  }

  // For contenteditable we need to remember where to insert when the user
  // commits a snippet, because focusing the modal's search input will blow
  // away the host page's selection.
  function captureSelection(field) {
    if (!field.isContentEditable) return null;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    // Only save the range if it's actually inside the field.
    if (!field.contains(range.startContainer)) return null;
    return range.cloneRange();
  }

  // ---------------------------------------------------------------------------
  // Modal lifecycle
  // ---------------------------------------------------------------------------
  function isOpen() {
    return !!hostEl && hostEl.isConnected;
  }

  async function openModal(coords) {
    // Lazy-load vault on first open. Subsequent opens use the cached copy.
    vault = await storage.load();
    openSections = new Set(vault.sections.map(s => s.id));
    activeIndex = 0;
    query = '';

    ensureHost();
    render();
    positionAt(coords);
    requestAnimationFrame(() => {
      // Guard: the modal may have been closed (outside click, Escape,
      // a synthetic event from a SPA) between scheduling this frame and
      // it firing.
      if (!shadow) return;
      const input = shadow.querySelector('.kc-search');
      input && input.focus({ preventScroll: true });
    });
  }

  function closeModal() {
    if (!hostEl) return;
    hostEl.remove();
    hostEl = null;
    shadow = null;
    targetField = null;
    savedRange = null;
    // Match the addEventListener calls in ensureHost — otherwise every
    // open/close cycle leaks a pair of document-level listeners.
    document.removeEventListener('mousedown', onOutsideClick, true);
    document.removeEventListener('keydown',   onGlobalKeyDown, true);
  }

  function ensureHost() {
    if (hostEl) return;
    hostEl = document.createElement('div');
    hostEl.id = 'keyprompt-host';
    // Reset every conceivable inherited property — websites do weird things.
    hostEl.style.cssText = `
      all: initial;
      position: fixed;
      top: 0; left: 0;
      width: 0; height: 0;
      z-index: 2147483647;
    `;
    shadow = hostEl.attachShadow({ mode: 'closed' });
    shadow.appendChild(buildStyleSheet());
    shadow.appendChild(document.createElement('div')).className = 'kc-root';
    document.documentElement.appendChild(hostEl);

    // Outside-click + Escape handlers (attached to document, not modal).
    document.addEventListener('mousedown', onOutsideClick, true);
    document.addEventListener('keydown', onGlobalKeyDown, true);
  }

  function onOutsideClick(e) {
    if (!isOpen()) return;
    const path = e.composedPath ? e.composedPath() : [e.target];
    if (path.includes(hostEl)) return;
    closeModal();
  }

  function onGlobalKeyDown(e) {
    if (!isOpen()) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeModal();
    }
  }

  // ---------------------------------------------------------------------------
  // Positioning — keep modal inside viewport.
  // ---------------------------------------------------------------------------
  const MODAL_W = 360;
  const MODAL_MAX_H = 480;
  const MARGIN = 12;

  function positionAt({ x, y }) {
    const root = shadow.querySelector('.kc-root');
    if (!root) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = x + 8;
    let top  = y + 8;

    if (left + MODAL_W + MARGIN > vw) left = vw - MODAL_W - MARGIN;
    if (top + MODAL_MAX_H + MARGIN > vh) top = Math.max(MARGIN, vh - MODAL_MAX_H - MARGIN);
    if (left < MARGIN) left = MARGIN;
    if (top  < MARGIN) top  = MARGIN;

    root.style.left = left + 'px';
    root.style.top  = top  + 'px';
  }

  // ---------------------------------------------------------------------------
  // Render — fully re-renders on every state change. The tree is small enough
  // (a handful of items) that diffing is overkill.
  // ---------------------------------------------------------------------------
  function render() {
    const root = shadow.querySelector('.kc-root');
    root.innerHTML = '';

    // Header / search bar
    const header = el('div', 'kc-header');
    const search = el('input', 'kc-search');
    search.type = 'text';
    search.placeholder = 'Search your vault…';
    search.value = query;
    search.spellcheck = false;
    search.autocomplete = 'off';
    search.addEventListener('input', () => {
      query = search.value;
      activeIndex = 0;
      // Open every section that has a match while filtering.
      if (query.trim()) {
        openSections = new Set(filteredSections().map(s => s.id));
      }
      renderBody();
    });
    search.addEventListener('keydown', onSearchKeyDown);
    header.appendChild(search);

    const hint = el('div', 'kc-hint');
    hint.textContent = '↑↓ navigate · ↵ insert · esc close';
    header.appendChild(hint);
    root.appendChild(header);

    // Body — accordion of sections
    const body = el('div', 'kc-body');
    body.setAttribute('data-role', 'body');
    root.appendChild(body);

    // Footer
    const footer = el('div', 'kc-footer');
    const brand = el('span', 'kc-brand');
    brand.textContent = '🔑 KeyPrompt';
    const manage = el('button', 'kc-manage');
    manage.type = 'button';
    manage.textContent = 'Manage';
    manage.addEventListener('click', (e) => {
      e.preventDefault();
      openSettings();
      closeModal();
    });
    footer.append(brand, manage);
    root.appendChild(footer);

    renderBody();
  }

  // Re-render only the items area (preserves search input focus).
  function renderBody() {
    const body = shadow.querySelector('[data-role="body"]');
    if (!body) return;
    body.innerHTML = '';

    const sections = filteredSections();
    if (sections.length === 0) {
      const empty = el('div', 'kc-empty');
      empty.textContent = 'No matches.';
      body.appendChild(empty);
      return;
    }

    // Build a flat list of items so arrow keys can hop sections.
    const flat = [];
    sections.forEach(section => {
      const sec = el('div', 'kc-section');
      const header = el('button', 'kc-sec-header');
      header.type = 'button';
      const isOpen = openSections.has(section.id);
      header.innerHTML = `
        <span class="kc-sec-caret">${isOpen ? '▾' : '▸'}</span>
        <span class="kc-sec-icon">${escapeHtml(section.icon || '•')}</span>
        <span class="kc-sec-label">${escapeHtml(section.label)}</span>
        <span class="kc-sec-count">${section.items.length}</span>
      `;
      header.addEventListener('click', () => {
        if (openSections.has(section.id)) openSections.delete(section.id);
        else openSections.add(section.id);
        renderBody();
      });
      sec.appendChild(header);

      if (isOpen) {
        const list = el('div', 'kc-items');
        section.items.forEach(item => {
          const idx = flat.length;
          flat.push(item);
          const row = el('button', 'kc-item');
          row.type = 'button';
          row.dataset.index = String(idx);
          row.innerHTML = `
            <span class="kc-item-label">${escapeHtml(item.label)}</span>
            <span class="kc-item-value">${escapeHtml(previewOf(item.value))}</span>
          `;
          row.addEventListener('click', () => commit(item));
          row.addEventListener('mousemove', () => {
            activeIndex = idx;
            highlightActive();
          });
          list.appendChild(row);
        });
        sec.appendChild(list);
      }

      body.appendChild(sec);
    });

    if (activeIndex >= flat.length) activeIndex = Math.max(0, flat.length - 1);
    highlightActive();
  }

  function highlightActive() {
    const items = shadow.querySelectorAll('.kc-item');
    items.forEach(node => {
      const idx = Number(node.dataset.index);
      node.classList.toggle('is-active', idx === activeIndex);
      if (idx === activeIndex) {
        node.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function onSearchKeyDown(e) {
    const flat = currentFlatItems();
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = Math.min(flat.length - 1, activeIndex + 1);
      highlightActive();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = Math.max(0, activeIndex - 1);
      highlightActive();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = flat[activeIndex];
      if (item) commit(item);
    } else if (e.key === 'Tab') {
      // Cycle sections open/closed on Tab — handy for keyboard-only users.
      e.preventDefault();
    }
  }

  function currentFlatItems() {
    const flat = [];
    filteredSections().forEach(section => {
      if (openSections.has(section.id)) flat.push(...section.items);
    });
    return flat;
  }

  function filteredSections() {
    const q = query.trim().toLowerCase();
    if (!q) return vault.sections;
    return vault.sections
      .map(section => ({
        ...section,
        items: section.items.filter(it =>
          it.label.toLowerCase().includes(q) ||
          it.value.toLowerCase().includes(q)
        )
      }))
      .filter(section => section.items.length > 0);
  }

  // ---------------------------------------------------------------------------
  // Insertion
  // ---------------------------------------------------------------------------
  function commit(item) {
    if (!targetField) { closeModal(); return; }
    insertIntoField(targetField, item.value, savedRange);
    closeModal();
  }

  function insertIntoField(field, value, range) {
    if (field.tagName === 'INPUT' || field.tagName === 'TEXTAREA') {
      // Use the native setter so React/Vue/etc. controlled inputs see the change.
      const proto = field.tagName === 'INPUT'
        ? window.HTMLInputElement.prototype
        : window.HTMLTextAreaElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;

      const start = field.selectionStart ?? field.value.length;
      const end   = field.selectionEnd   ?? field.value.length;
      const before = field.value.slice(0, start);
      const after  = field.value.slice(end);
      const next = before + value + after;

      setter.call(field, next);
      const caret = (before + value).length;
      try { field.setSelectionRange(caret, caret); } catch (_) {}
    } else if (field.isContentEditable) {
      field.focus();
      const sel = window.getSelection();
      sel.removeAllRanges();
      if (range) sel.addRange(range);
      // execCommand is deprecated but is still the most reliable way to
      // insert text into a contenteditable while preserving undo history.
      const ok = document.execCommand && document.execCommand('insertText', false, value);
      if (!ok) {
        // Fallback: raw range insertion.
        const r = sel.rangeCount ? sel.getRangeAt(0) : null;
        if (r) {
          r.deleteContents();
          r.insertNode(document.createTextNode(value));
          r.collapse(false);
        }
      }
    }

    // Notify frameworks listening for value changes.
    field.dispatchEvent(new Event('input',  { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // ---------------------------------------------------------------------------
  // Settings opener — opens popup.html in a new tab.
  //
  // We open the tab synchronously inside the click handler, using the URL we
  // cached at script load. This is critical: doing the open inside an async
  // callback (e.g. after a sendMessage round-trip) loses the user-gesture
  // token, and any popup blocker silently drops the new window.
  //
  // popup.html is listed in web_accessible_resources so it loads from a
  // content-script context. If the cached URL is missing (rare — would mean
  // the runtime was already dead at script load), we fall back to asking
  // the background worker.
  // ---------------------------------------------------------------------------
  function openSettings() {
    if (SETTINGS_URL) {
      window.open(SETTINGS_URL, '_blank', 'noopener');
      return;
    }
    try {
      chrome.runtime.sendMessage({ type: 'manage:open' });
    } catch (_) {
      console.warn('[KeyPrompt] Could not open settings — please refresh ' +
        'this page (the extension was reloaded since this page loaded).');
    }
  }

  // ---------------------------------------------------------------------------
  // Tiny helpers
  // ---------------------------------------------------------------------------
  function el(tag, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function previewOf(value) {
    const trimmed = String(value).replace(/\s+/g, ' ').trim();
    return trimmed.length > 64 ? trimmed.slice(0, 61) + '…' : trimmed;
  }

  // ---------------------------------------------------------------------------
  // Stylesheet — Tailwind-flavored hand-written CSS, scoped to the shadow root.
  // No build step required.
  // ---------------------------------------------------------------------------
  function buildStyleSheet() {
    const style = document.createElement('style');
    style.textContent = `
      :host, :root { all: initial; }

      .kc-root {
        position: fixed;
        width: ${MODAL_W}px;
        max-height: ${MODAL_MAX_H}px;
        display: flex;
        flex-direction: column;
        background: rgba(17, 24, 39, 0.96);
        color: #e5e7eb;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto,
                     "Helvetica Neue", Arial, sans-serif;
        font-size: 13px;
        line-height: 1.4;
        border: 1px solid rgba(255,255,255,0.08);
        border-radius: 14px;
        box-shadow:
          0 20px 50px -10px rgba(0,0,0,0.6),
          0 0 0 1px rgba(255,255,255,0.04) inset;
        overflow: hidden;
        backdrop-filter: blur(20px) saturate(140%);
        -webkit-backdrop-filter: blur(20px) saturate(140%);
        animation: kc-pop 120ms ease-out;
      }

      @keyframes kc-pop {
        from { opacity: 0; transform: translateY(-4px) scale(0.98); }
        to   { opacity: 1; transform: translateY(0)    scale(1); }
      }

      .kc-header {
        padding: 10px 12px 8px;
        border-bottom: 1px solid rgba(255,255,255,0.06);
      }

      .kc-search {
        all: unset;
        box-sizing: border-box;
        display: block;
        width: 100%;
        padding: 8px 10px;
        background: rgba(255,255,255,0.05);
        border: 1px solid rgba(255,255,255,0.08);
        border-radius: 8px;
        color: #f3f4f6;
        font: inherit;
        transition: border-color 120ms, background 120ms;
      }
      .kc-search:focus {
        background: rgba(255,255,255,0.08);
        border-color: rgba(99, 102, 241, 0.6);
      }
      .kc-search::placeholder { color: #6b7280; }

      .kc-hint {
        margin-top: 6px;
        font-size: 11px;
        color: #6b7280;
        letter-spacing: 0.02em;
      }

      .kc-body {
        flex: 1 1 auto;
        overflow-y: auto;
        padding: 6px 6px 8px;
        scrollbar-width: thin;
        scrollbar-color: rgba(255,255,255,0.15) transparent;
      }
      .kc-body::-webkit-scrollbar { width: 8px; }
      .kc-body::-webkit-scrollbar-thumb {
        background: rgba(255,255,255,0.12);
        border-radius: 4px;
      }

      .kc-section { margin: 4px 0; }

      .kc-sec-header {
        all: unset;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        padding: 6px 8px;
        border-radius: 6px;
        cursor: pointer;
        color: #9ca3af;
        font-size: 11px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        user-select: none;
      }
      .kc-sec-header:hover { background: rgba(255,255,255,0.04); color: #d1d5db; }
      .kc-sec-caret { width: 10px; opacity: 0.7; }
      .kc-sec-icon  { font-size: 13px; }
      .kc-sec-label { flex: 1; }
      .kc-sec-count {
        font-size: 10px;
        background: rgba(255,255,255,0.06);
        padding: 1px 6px;
        border-radius: 999px;
        color: #9ca3af;
        text-transform: none;
        letter-spacing: 0;
      }

      .kc-items {
        padding: 2px 4px 6px;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }

      .kc-item {
        all: unset;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding: 8px 10px;
        border-radius: 8px;
        cursor: pointer;
        transition: background 80ms;
      }
      .kc-item:hover, .kc-item.is-active {
        background: linear-gradient(180deg,
          rgba(99,102,241,0.18),
          rgba(99,102,241,0.10));
        outline: 1px solid rgba(99,102,241,0.35);
        outline-offset: -1px;
      }
      .kc-item-label {
        font-weight: 500;
        color: #f3f4f6;
      }
      .kc-item-value {
        color: #9ca3af;
        font-size: 12px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .kc-empty {
        padding: 24px 12px;
        text-align: center;
        color: #6b7280;
        font-style: italic;
      }

      .kc-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 8px 12px;
        border-top: 1px solid rgba(255,255,255,0.06);
        background: rgba(0,0,0,0.15);
      }
      .kc-brand { font-size: 11px; color: #9ca3af; letter-spacing: 0.04em; }
      .kc-manage {
        all: unset;
        cursor: pointer;
        font-size: 11px;
        color: #818cf8;
        padding: 4px 8px;
        border-radius: 6px;
      }
      .kc-manage:hover { background: rgba(129,140,248,0.12); }
    `;
    return style;
  }
})();
