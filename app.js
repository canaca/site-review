{
"use strict";
/* ---------- Setup ---------- */
const $ = id => document.getElementById(id);
const VIEWS = {desktop:{name:'Desktop',w:1440,shot:1.5}, tablet:{name:'Tablet',w:768,maxH:1024,shot:1.75}, mobile:{name:'Mobile',w:390,maxH:844,shot:2}};
const ENGINE = ['https://cdn.jsdelivr.net/npm/modern-screenshot@4.7.0/dist/index.js', 'https://unpkg.com/modern-screenshot@4.7.0/dist/index.js'];
const ENGINE_HASH = 'sha384-5Ua3TI0kiMYH8QdNy+vc5IWS3MTa2DzQEm/uKFDQ+/biJctek9hiSP6moIm2PVog';
const NOTE_MAX = 20000;
const TALL_DEFAULT = 20000, TALL_MIN = 2400, TALL_MAX = 60000, TALL_STEP = 4000;
const uid = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in e ? e[k] = v : e.setAttribute(k, v);
  e.append(...kids.filter(k => k != null && k !== false));
  return e;
};
const icon = n => { const t = document.createElement('template'); t.innerHTML = `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`; return t.content.firstChild; };
const phone = () => innerWidth <= 760;

/* ---------- Saving ---------- */
const store = {
  db: null,
  open() {
    return new Promise((ok, bad) => {
      const r = indexedDB.open('simple-solutions-site-review', 2);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('sites')) db.createObjectStore('sites', {keyPath:'id'});
        if (!db.objectStoreNames.contains('notes')) db.createObjectStore('notes', {keyPath:'id'});
        if (!db.objectStoreNames.contains('gone')) db.createObjectStore('gone', {keyPath:'id'});
      };
      r.onsuccess = () => { this.db = r.result; ok(); };
      r.onerror = () => bad(r.error);
    });
  },
  all(name) { return new Promise((ok, bad) => { const r = this.db.transaction(name).objectStore(name).getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); }); },
  get(name, id) { return new Promise((ok, bad) => { const r = this.db.transaction(name).objectStore(name).get(id); r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); }); },
  write(name, fn) {
    if (!this.db) return Promise.resolve();
    return new Promise((ok, bad) => {
      try {
        const t = this.db.transaction(name, 'readwrite'); fn(t.objectStore(name));
        t.oncomplete = () => { ok(); syncBump(); };
        t.onerror = t.onabort = () => { toast('Could not save. Your browser storage may be full. Export your review to keep it.'); bad(t.error); };
      } catch (e) { toast('Could not save. Export your review to keep it.'); bad(e); }
    });
  },
  put(name, ...rows) { return this.write(name, s => rows.forEach(r => s.put(r))); },
  del(name, ...ids) { return this.write(name, s => ids.forEach(i => s.delete(i))); },
  nextNum(siteId) {
    return new Promise((ok, bad) => {
      const t = this.db.transaction(['notes', 'sites'], 'readwrite');
      const notes = t.objectStore('notes'), sites = t.objectStore('sites');
      const req = notes.getAll();
      req.onsuccess = () => {
        const site = this._sites?.find(s => s.id === siteId);
        const used = req.result.filter(n => n.siteId === siteId).map(n => n.num);
        const max = used.reduce((m, n) => Math.max(m, n), 0);
        const next = Math.max(max, site?.nextNum || 0) + 1;
        if (site) { site.nextNum = next; sites.put(site); }
        t._next = next;
      };
      t.oncomplete = () => { syncBump(); ok(t._next); };
      t.onerror = () => bad(t.error);
    });
  }
};
const prefs = {siteId:null, view: phone() ? 'mobile' : 'desktop', reviewer:'', side:innerWidth > 760, filter:'all', hideDone:false};
let prefsSaved = false;
try { const raw = localStorage.getItem('ssr-prefs'); if (raw) { Object.assign(prefs, JSON.parse(raw)); prefsSaved = true; } } catch {}
if (!VIEWS[prefs.view]) prefs.view = phone() ? 'mobile' : 'desktop';
if (!prefsSaved && phone()) prefs.view = 'mobile';
const savePrefs = () => { try { localStorage.setItem('ssr-prefs', JSON.stringify(prefs)); } catch {} };

let sites = [], notes = [], gone = [], mode = 'browse', selected = null;
const site = () => sites.find(s => s.id === prefs.siteId);
const mine = () => notes.filter(n => n.siteId === prefs.siteId).sort((a, b) => a.num - b.num);
store._sites = sites;

const migrateNote = (n, s) => {
  if (!n.anchor) {
    if (n.sel) n.anchor = 'element';
    else if (n.tall) n.anchor = 'page';
    else if (s?.kind === 'url') { n.anchor = 'screen'; n.needsReattach = true; }
    else n.anchor = 'page';
  }
  if (n.anchor === 'screen') n.needsReattach = true;
  n.rev = n.rev || 1;
  return n;
};
const migrateSite = s => {
  if (s.kind === 'url' && s.tall == null) s.tall = true;
  if (s.kind === 'url' && !s.tallH) s.tallH = TALL_DEFAULT;
  if (!s.nextNum) s.nextNum = notes.filter(n => n.siteId === s.id).reduce((m, n) => Math.max(m, n.num), 0);
  return s;
};

/* ---------- Messages ---------- */
const toast = (msg, action, fn, ms) => {
  const box = $('toasts');
  const t = h('div', {className:'toast'}, h('span', {textContent:msg}), action && h('button', {textContent:action, onclick() { t.remove(); fn(); }}));
  while (box.children.length > 2) box.firstChild.remove();
  box.append(t);
  try { box.hidePopover(); } catch {} try { box.showPopover(); } catch {}
  setTimeout(() => t.remove(), ms || (action ? 9000 : 3200));
};
const ask = (title, text, yes) => new Promise(done => {
  const d = $('ask'); d.querySelector('h2').textContent = title; d.querySelector('p').textContent = text;
  d.querySelector('.main').textContent = yes; d.returnValue = 'no';
  d.onclose = () => done(d.returnValue === 'ok'); d.showModal();
});

/* ---------- Cross-tab sync ---------- */
let syncing = false;
const chan = 'BroadcastChannel' in window ? new BroadcastChannel('ssr-sync') : null;
const syncBump = () => { try { chan?.postMessage({ t: Date.now() }); } catch {} };
const reloadFromDb = async () => {
  if (!store.db || syncing) return;
  syncing = true;
  try {
    const [s, n, g] = await Promise.all([store.all('sites'), store.all('notes'), store.all('gone')]);
    sites = s; notes = n; gone = g; store._sites = sites;
    sites.forEach(migrateSite);
    notes.forEach(n => migrateNote(n, sites.find(s => s.id === n.siteId)));
    if (pop && !pop.isNew && pop.note && pop.text) {
      const fresh = notes.find(x => x.id === pop.note.id);
      if (fresh && fresh.updatedAt > pop.openedAt && pop.text.value.trim() === pop.note.text) {
        pop.note = fresh; pop.text.value = fresh.text; pop.status = fresh.status; pop.openedAt = fresh.updatedAt;
      }
    }
    drawTabs(); drawList(); sendNotes();
  } finally { syncing = false; }
};
chan && (chan.onmessage = () => reloadFromDb());
addEventListener('focus', () => reloadFromDb());
document.addEventListener('visibilitychange', () => { if (!document.hidden) reloadFromDb(); });

/* ---------- Preview frame ---------- */
let video = null, frame = null, scale = 1, frameW = 1440, frameH = 900, cross = false, stream = null, frameBlocked = false;
let bridgeReady = false, pinLayout = new Map(), hoverBox = null, pending = new Map(), engineSource = '';
const foundLost = new Map();

const cleanUrl = u => { u = String(u || '').trim(); if (!u) return ''; if (!/^[a-z][\w+.-]*:/i.test(u)) u = 'https://' + u; try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
const withBase = s => {
  if (!s.base || /<base\s[^>]*href/i.test(s.html)) return s.html;
  const tag = `<base href="${s.base.replace(/"/g, '%22')}">`;
  const at = s.html.match(/<head(\s[^>]*)?>/i) || s.html.match(/<html(\s[^>]*)?>/i) || s.html.match(/<!doctype[^>]*>/i);
  return at ? s.html.slice(0, at.index + at[0].length) + tag + s.html.slice(at.index + at[0].length) : tag + s.html;
};
const previewHtml = s => {
  let html = withBase(s).replace(/<meta[^>]+http-equiv=["']?Content-Security-Policy["']?[^>]*>/gi, '');
  const src = new URL('preview-bridge.js', location.href).href;
  const tag = `<script src="${src}"><\/script>`;
  return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, tag + '</body>') : html + tag;
};
const relatives = s => s.kind === 'html' && !s.base && !/<base\s[^>]*href/i.test(s.html)
  ? (s.html.match(/<(?:img|script|source|video)\b[^>]*?\ssrc=["']?(?![a-z][\w+.-]*:|\/\/|#|["'\s>])[^"'\s>]+|<link\b[^>]*?\shref=["']?(?![a-z][\w+.-]*:|\/\/|#|["'\s>])[^"'\s>]+/gi) || []).length : 0;

const bridge = (op, extra = {}) => new Promise((ok, bad) => {
  if (!frame?.contentWindow) return bad(Error('The preview is not ready.'));
  const id = uid();
  pending.set(id, { ok, bad, t: setTimeout(() => { pending.delete(id); bad(Error('The preview did not answer.')); }, 12000) });
  frame.contentWindow.postMessage({ ssr: 1, op, id, ...extra }, '*');
});
const sendNotes = () => {
  if (!bridgeReady || !frame?.contentWindow) return;
  frame.contentWindow.postMessage({ ssr: 1, op: 'notes', notes: mine().concat(pop?.isNew ? [pop.note] : []) }, '*');
};
const helloBridge = () => {
  if (!frame?.contentWindow) return;
  frame.contentWindow.postMessage({ ssr: 1, op: 'hello', mode, notes: mine() }, '*');
  if (engineSource) frame.contentWindow.postMessage({ ssr: 1, op: 'engine', source: engineSource }, '*');
};

addEventListener('message', e => {
  if (!frame || e.source !== frame.contentWindow || !e.data || e.data.ssr !== 1) return;
  const m = e.data;
  if (m.id && pending.has(m.id) && (m.type === 'placed' || m.type === 'revealed' || m.type === 'sections' || m.type === 'captured')) {
    const p = pending.get(m.id); pending.delete(m.id); clearTimeout(p.t);
    m.error ? p.bad(Error(m.error)) : p.ok(m);
  }
  if (m.type === 'boot' || m.type === 'ready') { bridgeReady = true; helloBridge(); }
  if (m.type === 'pins') {
    pinLayout = new Map((m.pins || []).map(p => [p.id, p]));
    hoverBox = m.hover;
    for (const p of m.pins || []) foundLost.set(p.id, p);
  }
  if (m.type === 'place') onBridgePlace(m);
  if (m.type === 'browseDown') closePop();
  if (m.type === 'link') {
    const s = site(), abs = /^(https?:)?\/\//i.test(m.raw) || s?.base || s?.url;
    if (abs) window.open(m.href, '_blank', 'noopener'); else toast('That link goes to another page. Add that page as its own site to review it.');
  }
  if (m.type === 'form') toast('Forms do not send from the preview.');
  if (m.type === 'key') keys({ key: m.key, metaKey: m.meta, ctrlKey: m.ctrl, altKey: m.alt, target: { closest: () => m.editable }, preventDefault() {} });
});

const loadSite = () => {
  closePop(true); frame?.remove(); pinLayout.clear(); foundLost.clear();
  frame = null; cross = false; frameBlocked = false; bridgeReady = false; hoverBox = null; $('hl').hidden = true; selected = null;
  const s = site();
  $('empty').hidden = !!s; $('view').hidden = !s;
  if (s) {
    migrateSite(s);
    const f = frame = h('iframe', { title: 'Preview of ' + s.name });
    let loads = 0;
    if (s.kind === 'html') {
      f.setAttribute('sandbox', 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals');
      f.srcdoc = previewHtml(s);
      f.onload = () => {
        if (f !== frame) return;
        helloBridge();
        setTimeout(() => { if (f === frame && !bridgeReady && ++loads < 3) { toast('That link left the page, so the preview was reloaded.'); f.srcdoc = previewHtml(s) + ' '; } }, 700);
      };
    } else {
      cross = true; f.src = s.url; f.referrerPolicy = 'no-referrer-when-downgrade';
      f.onload = () => {
        if (f !== frame) return;
        try { if (/^http/.test(f.contentWindow.location.href)) { cross = false; } } catch { cross = true; }
        notice(); setMode(mode);
      };
    }
    $('canvas').prepend(f);
  }
  layout(); setMode(mode); drawTabs(); drawList(); notice();
};

const layout = () => {
  const s = site(); if (!s || !frame) { $('zoom').textContent = ''; return; }
  const v = VIEWS[prefs.view], st = $('stage'), pad = prefs.view === 'desktop' ? 0 : 16;
  const aw = st.clientWidth - pad * 2, ah = st.clientHeight - pad * 2;
  if (aw < 40 || ah < 40) return;
  scale = Math.min(1, aw / v.w); frameW = v.w;
  frameH = Math.round(Math.min(v.maxH || 1e9, ah / scale));
  const tall = cross && s.tall, inner = tall ? (s.tallH || TALL_DEFAULT) : frameH, view = $('view'), c = $('canvas');
  view.className = (tall ? 'tall ' : '') + (pad || aw > v.w ? 'framed' : '');
  view.style.width = v.w * scale + 'px'; view.style.height = frameH * scale + 'px';
  c.style.width = v.w * scale + 'px'; c.style.height = inner * scale + 'px';
  Object.assign(frame.style, { width: v.w + 'px', height: inner + 'px', transform: `scale(${scale})` });
  $('zoom').textContent = `${v.w}px at ${Math.round(scale * 100)}%`;
  for (const b of $('views').children) b.setAttribute('aria-pressed', b.dataset.v === prefs.view);
};

const setMode = m => {
  mode = m; hoverBox = null;
  for (const b of $('modes').children) b.setAttribute('aria-pressed', b.dataset.m === m);
  $('shield').hidden = !(m === 'note' && cross && site());
  if (bridgeReady) frame?.contentWindow?.postMessage({ ssr: 1, op: 'mode', mode }, '*');
};
const setView = v => { prefs.view = v; savePrefs(); layout(); };

const spot = n => {
  if (n.needsReattach || n.anchor === 'screen') return { x: 0, y: 0, hidden: true, screen: true };
  if (!cross) {
    const p = pinLayout.get(n.id);
    if (p) return p;
    const last = foundLost.get(n.id);
    if (last) return last;
    return { x: 0, y: 0, hidden: true };
  }
  if (n.anchor === 'page' || n.tall) {
    const y = n.py - ($('view').scrollTop / scale);
    return { x: n.px * frameW, y: n.py, hidden: false, page: true };
  }
  return { x: n.px * frameW, y: n.py, hidden: true, screen: true };
};

/* ---------- Placing notes ---------- */
let placeLock = 0, placing = null, lastFocus = null;
const newNote = extra => ({
  id: uid(), siteId: prefs.siteId, num: 0, text: '', status: 'open', reviewer: prefs.reviewer, viewport: prefs.view,
  width: frameW, height: frameH, sel: '', tag: '', snippet: '', section: '', label: '', fx: 0, fy: 0, px: 0, py: 0,
  tall: false, anchor: 'element', needsReattach: false, rev: 1,
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...extra
});
const assignNum = async n => { if (!n.num) n.num = await store.nextNum(n.siteId); return n; };

const finishPlace = async info => {
  if (Date.now() < placeLock) return;
  if (placing) {
    const n = placing; placing = null;
    Object.assign(n, info, { needsReattach: false, tall: !!info.tall, updatedAt: new Date().toISOString(), rev: (n.rev || 1) + 1 });
    const i = notes.findIndex(x => x.id === n.id); if (i >= 0) notes[i] = n; else notes.push(n);
    await store.put('notes', n); sendNotes(); drawList(); toast(`Note ${n.num} reattached.`);
    return;
  }
  if (!closePop()) return;
  const n = newNote(info);
  openPop(n, true);
};
const onBridgePlace = m => finishPlace({
  sel: m.sel, tag: m.tag, snippet: m.snippet, section: m.section, label: m.label,
  fx: m.fx, fy: m.fy, px: m.px, py: m.py, anchor: 'element', tall: false
});

$('shield').onpointerup = e => {
  if (mode !== 'note' || Date.now() < placeLock) return;
  if (e.pointerType === 'touch') e.preventDefault();
  const r = $('canvas').getBoundingClientRect(), s = site();
  const px = (e.clientX - r.left) / r.width;
  const py = s.tall ? (e.clientY - r.top) / scale : (e.clientY - r.top) / scale;
  if (!s.tall) { toast('This live page is at screen height, so a pin cannot follow the content. Stretch the page or upload the HTML.'); return; }
  finishPlace({ px, py, tall: true, anchor: 'page', sel: '', label: 'Spot on live page' });
};

const startReattach = n => { placing = n; setMode('note'); toast(`Click the new spot for note ${n.num}.`); };

/* ---------- Note popover ---------- */
let pop = null;
const draftKey = 'ssr-draft';
const saveDraft = () => {
  if (!pop) { try { localStorage.removeItem(draftKey); } catch {} return; }
  try { localStorage.setItem(draftKey, JSON.stringify({ note: pop.note, isNew: pop.isNew, text: pop.text.value, status: pop.status, openedAt: pop.openedAt })); } catch {}
  $('savestate').textContent = 'Draft saved';
};
const clearDraft = () => { try { localStorage.removeItem(draftKey); } catch {} };
let draftTimer = 0;
const queueDraft = () => { $('savestate').textContent = 'Saving…'; clearTimeout(draftTimer); saveDraft(); draftTimer = setTimeout(() => { if (pop && !pop.isNew) commit(true); }, 400); };

const openPop = (n, isNew) => {
  if (pop && !closePop()) return;
  lastFocus = document.activeElement;
  pop = { note: n, isNew, openedAt: n.updatedAt, status: n.status };
  selected = n.id;
  if (phone()) prefs.side = false;
  const text = h('textarea', { id: 'poptext', rows: phone() ? 3 : 4, value: n.text, placeholder: 'What should change here?', maxLength: NOTE_MAX });
  text.setAttribute('aria-label', 'Requested edit'); text.setAttribute('dir', 'auto');
  const count = h('div', { id: 'popcount', className: 'hint' });
  const syncCount = () => { const left = NOTE_MAX - text.value.length; count.textContent = text.value.length > NOTE_MAX - 400 ? `${text.value.length} / ${NOTE_MAX}` : ''; count.hidden = !count.textContent; };
  text.oninput = () => { syncCount(); queueDraft(); };
  const name = !prefs.reviewer && isNew ? h('input', { id: 'popname', placeholder: 'Your name', oninput() { prefs.reviewer = $('reviewer').value = this.value; savePrefs(); } }) : null;
  name?.setAttribute('aria-label', 'Your name');
  const status = h('div', { className: 'seg' }, ...['open', 'done'].map(k => { const b = h('button', { textContent: k === 'open' ? 'Open' : 'Done', onclick() { pop.status = k; for (const x of status.children) x.setAttribute('aria-pressed', x === b); queueDraft(); } }); b.setAttribute('aria-pressed', n.status === k); return b; }));
  pop.text = text;
  const act = fn => async e => { const b = e.currentTarget; const saved = await commit(); if (saved) await busy(b, () => fn(saved)); };
  const title = n.label || n.sel || (n.anchor === 'page' ? 'Spot on stretched page' : 'Spot on live page');
  $('pop').replaceChildren(
    h('header', {}, h('span', { className: 'num' + (n.status === 'done' ? ' done' : ''), textContent: n.num || '·' }), h('code', { textContent: title, title: n.sel || title }), Object.assign(h('button', { className: 'quiet icon', onclick: () => closePop() }, icon('x')), { title: 'Close', ariaLabel: 'Close' })),
    text, count, ...(name ? [name] : []),
    h('div', { className: 'hint', id: 'savestate', textContent: 'Esc saves' }),
    h('div', { className: 'end' }, status, h('div', { className: 'row' },
      !isNew && h('button', { className: 'quiet', textContent: 'Cancel changes', onclick: () => closePop(false, true) }),
      h('button', { id: 'popdrop', className: 'quiet danger', textContent: isNew ? 'Discard' : 'Delete', onclick() { const saved = !pop.isNew; closePop(false, true); if (saved) removeNote(n); } }),
      h('button', { textContent: 'Save', onclick: async () => { if (await commit()) { placeLock = Date.now() + 450; closePop(false, true); } } }),
      h('button', { textContent: 'Save and next', onclick: async () => { const saved = await commit(); if (!saved) return; placeLock = Date.now() + 450; closePop(false, true); stepNote(1); } })
    )),
    h('div', { className: 'acts' },
      h('button', { className: 'main', onclick: act(x => shoot(x, 'copy')) }, icon('cam'), 'Screenshot & Copy'),
      h('div', { className: 'two' }, h('button', { onclick: act(copyNote) }, icon('copy'), 'Copy Text for Claude'), h('button', { onclick: act(x => shoot(x, 'save')) }, icon('down'), 'Download PNG')),
      h('button', { className: 'quiet', textContent: 'Move pin', onclick: () => { startReattach(n); closePop(true); } })
    )
  );
  text.onkeydown = e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commit().then(ok => { if (ok) { placeLock = Date.now() + 450; closePop(false, true); } }); } };
  $('pop').hidden = false; $('pop').classList.toggle('sheet', phone()); $('pop').scrollTop = 0;
  $('pop').style.pointerEvents = 'none'; setTimeout(() => { $('pop').style.pointerEvents = ''; }, 400);
  syncCount(); sendNotes(); tick(true); drawList(); (isNew || !n.text) && text.focus({ preventScroll: true });
  saveDraft();
};

const commit = async (quiet) => {
  if (!pop) return null;
  const n = pop.note, t = pop.text.value.trim();
  if (!t) { if (!quiet) { pop.text.focus(); toast('Type the edit you want first.'); } return null; }
  if (t.length > NOTE_MAX) { toast(`Notes can be up to ${NOTE_MAX} characters.`); return null; }
  const stored = n.id ? await store.get('notes', n.id) : null;
  if (!pop || pop.note !== n) return notes.find(x => x.id === n.id) || null;
  if (stored && stored.updatedAt > pop.openedAt && stored.text !== n.text && stored.text !== t) {
    const keep = await ask('This note changed in another tab', 'Another tab saved a newer version. Keep the text you just typed?', 'Keep my text');
    if (!pop || pop.note !== n) return stored;
    if (!keep) { pop.note = stored; pop.text.value = stored.text; pop.status = stored.status; pop.openedAt = stored.updatedAt; notes = notes.map(x => x.id === stored.id ? stored : x); drawList(); return stored; }
  }
  if (pop.isNew || t !== n.text || pop.status !== n.status) {
    Object.assign(n, { text: t, status: pop.status, updatedAt: new Date().toISOString(), rev: (n.rev || 1) + 1 });
    if (pop.isNew) { n.reviewer = prefs.reviewer.trim(); await assignNum(n); if (!notes.some(x => x.id === n.id)) notes.push(n); if (pop) pop.isNew = false; $('popdrop') && ($('popdrop').textContent = 'Delete'); }
    await store.put('notes', n); if (pop && pop.note === n) pop.openedAt = n.updatedAt; drawList(); drawTabs(); sendNotes();
    if (!quiet) {
      const hidden = prefs.filter !== 'all' && n.status !== prefs.filter;
      toast(`Note ${n.num} saved.`, hidden ? 'Show note' : null, hidden ? () => { prefs.filter = 'all'; savePrefs(); drawList(); pick(n); } : null);
    } else $('savestate').textContent = 'Saved';
  }
  saveDraft();
  return n;
};
const closePop = (quiet, discard) => {
  if (!pop) return true;
  if (!discard && pop.text.value.trim()) commit(true);
  const restore = lastFocus;
  pop = null; $('pop').hidden = true; $('pop').classList.remove('sheet'); clearDraft();
  if (!quiet) drawList();
  if (restore && restore.isConnected) try { restore.focus({ preventScroll: true }); } catch {}
  return true;
};
const removeNote = n => {
  notes = notes.filter(x => x !== n); store.del('notes', n.id);
  const rec = { id: n.id, siteId: n.siteId, num: n.num, deletedAt: new Date().toISOString() };
  gone = gone.filter(g => g.id !== n.id).concat(rec); store.put('gone', rec);
  if (selected === n.id) selected = null; drawList(); drawTabs(); sendNotes();
  toast(`Deleted note ${n.num}.`, 'Undo', async () => {
    if (!sites.some(s => s.id === n.siteId)) { toast('That site was deleted, so the note cannot be restored.'); return; }
    if (notes.some(x => x.siteId === n.siteId && x.num === n.num)) n.num = await store.nextNum(n.siteId);
    notes.push(n); gone = gone.filter(g => g.id !== n.id); store.del('gone', n.id); store.put('notes', n); drawList(); drawTabs(); sendNotes();
  });
};

/* ---------- Pins ---------- */
const pinEls = new Map();
let drag = null;
const tick = once => {
  if (!once) requestAnimationFrame(() => tick());
  const list = frame ? mine().filter(n => !(prefs.hideDone && n.status === 'done')) : [];
  if (pop?.isNew) list.push(pop.note);
  const live = new Set();
  for (const n of list) {
    let s; try { s = spot(n); } catch { continue; }
    if (s.hidden) continue;
    live.add(n.id);
    let p = pinEls.get(n.id);
    if (!p) {
      p = h('button', { className: 'pin' });
      p.addEventListener('pointerdown', ev => startDrag(ev, n.id));
      p.addEventListener('mouseenter', () => showTip(n.id));
      p.addEventListener('mouseleave', hideTip);
      p.addEventListener('focus', () => showTip(n.id));
      p.addEventListener('blur', hideTip);
      pinEls.set(n.id, p); $('pins').append(p);
    }
    const cls = 'pin' + (n.status === 'done' ? ' done' : '') + (n.viewport !== prefs.view ? ' other' : '') + (selected === n.id ? ' sel' : '') + (s.lost || s.ambiguous ? ' lost' : '');
    if (p.className !== cls) p.className = cls;
    if (p.textContent !== String(n.num || '·')) { p.textContent = n.num || '·'; p.setAttribute('aria-label', 'Note ' + (n.num || 'new')); }
    const at = `translate(${(s.x * scale).toFixed(1)}px,${(s.y * scale).toFixed(1)}px)`;
    if (p._at !== at) { p.style.transform = at; p._at = at; }
    if (pop?.note === n) placePop(s);
  }
  for (const [id, p] of pinEls) if (!live.has(id)) { p.remove(); pinEls.delete(id); }
  const hl = $('hl'), r = mode === 'note' && !pop && hoverBox;
  hl.hidden = !r;
  if (r) Object.assign(hl.style, { transform: `translate(${r.x * scale}px,${r.y * scale}px)`, width: r.w * scale + 'px', height: r.h * scale + 'px' });
};
const placePop = s => {
  const p = $('pop'), st = $('stage').getBoundingClientRect(), c = $('canvas').getBoundingClientRect();
  if (phone()) { p.style.transform = 'none'; p._at = 'sheet'; return; }
  const viewShift = ($('view').classList.contains('tall') ? $('view').scrollTop : 0);
  const x = c.left - st.left + s.x * scale, y = c.top - st.top + s.y * scale - viewShift, w = p.offsetWidth, H = p.offsetHeight;
  let left = x + 24; if (left + w > st.width - 8) left = x - w - 24;
  left = clamp(left, 8, Math.max(8, st.width - w - 8));
  let top = y - 30;
  if (left < x + 16 && left + w > x - 16) top = y + 24 + H < st.height ? y + 24 : y - H - 24;
  const at = `translate(${Math.round(left)}px,${Math.round(clamp(top, 8, Math.max(8, st.height - H - 8)))}px)`;
  if (p._at !== at) { p.style.transform = at; p._at = at; }
};
const showTip = id => {
  const n = notes.find(x => x.id === id) || (pop?.note.id === id ? pop.note : null); if (!n) return;
  const tip = $('tip'); tip.hidden = false; tip.textContent = n.text || 'Empty note';
  const pin = pinEls.get(id); if (!pin) return;
  const r = pin.getBoundingClientRect(), st = $('stage').getBoundingClientRect();
  tip.style.transform = `translate(${clamp(r.left - st.left + 18, 8, st.width - 240)}px,${clamp(r.top - st.top - 8, 8, st.height - 60)}px)`;
};
const hideTip = () => { $('tip').hidden = true; };

const startDrag = (ev, id) => {
  if (ev.button) return;
  const n = notes.find(x => x.id === id); if (!n) return;
  drag = { id, x: ev.clientX, y: ev.clientY, moved: false };
  ev.currentTarget.setPointerCapture(ev.pointerId);
};
$('pins').addEventListener('pointermove', ev => {
  if (!drag) return;
  if (Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) > 5) drag.moved = true;
});
$('pins').addEventListener('pointerup', async ev => {
  if (!drag) return;
  const n = notes.find(x => x.id === drag.id), moved = drag.moved; drag = null;
  if (!n) return;
  if (!moved) { openPop(n); return; }
  const prev = { fx: n.fx, fy: n.fy, px: n.px, py: n.py, sel: n.sel, tag: n.tag, snippet: n.snippet, section: n.section, label: n.label, anchor: n.anchor };
  const canvas = $('canvas').getBoundingClientRect();
  const x = (ev.clientX - canvas.left) / scale, y = (ev.clientY - canvas.top) / scale;
  try {
    if (!cross) {
      const info = await bridge('placeAt', { x, y });
      Object.assign(n, { sel: info.sel, tag: info.tag, snippet: info.snippet, section: info.section, label: info.label, fx: info.fx, fy: info.fy, px: info.px, py: info.py, anchor: 'element', needsReattach: false });
    } else if (site().tall) {
      n.px = x / frameW; n.py = y; n.anchor = 'page'; n.tall = true;
    }
    n.updatedAt = new Date().toISOString(); n.rev = (n.rev || 1) + 1;
    await store.put('notes', n); sendNotes(); drawList();
    toast(`Moved note ${n.num}.`, 'Undo', async () => { Object.assign(n, prev, { updatedAt: new Date().toISOString() }); await store.put('notes', n); sendNotes(); drawList(); });
  } catch { toast('The pin could not be moved.'); }
});

const reveal = async n => {
  let moved = false;
  if (prefs.view !== n.viewport) { setView(n.viewport); moved = true; await sleep(350); }
  const s = site();
  if (cross) {
    if (n.anchor === 'page' || n.tall) { if (!s.tall) { s.tall = true; store.put('sites', s); layout(); notice(); } $('view').scrollTo({ top: n.py * scale - $('view').clientHeight / 2, behavior: 'instant' }); }
    return moved;
  }
  if (!bridgeReady) { for (let i = 0; i < 50 && !bridgeReady; i++) await sleep(100); if (!bridgeReady) throw Error('The page is still loading. Try again in a moment.'); }
  const res = await bridge('reveal', { note: n });
  return moved || res;
};
const pick = async n => {
  closePop(true); selected = null; tick(true); selected = n.id; drawList();
  try {
    await reveal(n);
    const s = spot(n);
    if (n.needsReattach) toast('This note only stored a screen position. Reattach it so the pin can follow the page.');
    else if (s.lost) toast('The original element is gone. The pin is using the last known page position.');
    else if (s.hidden) toast('That part of the page is hidden right now. Open it in Browse mode to see the pin.');
  } catch (e) { toast(e.message); }
};
const stepNote = dir => {
  const list = mine().filter(n => prefs.filter === 'all' || n.status === prefs.filter);
  if (!list.length) return;
  const i = Math.max(0, list.findIndex(n => n.id === selected));
  const n = list[(i + dir + list.length) % list.length];
  pick(n);
};

/* ---------- Sidebar ---------- */
const when = d => new Date(d).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const busy = async (b, fn) => { b.disabled = true; try { return await fn(); } finally { b.disabled = false; } };
const drawList = () => {
  const all = mine(), open = all.filter(n => n.status === 'open'), done = all.filter(n => n.status === 'done');
  const shown = { all, open, done }[prefs.filter] || all;
  $('filters').replaceChildren(...[['all', 'All', all], ['open', 'Open', open], ['done', 'Done', done]].map(([k, t, a]) => { const b = h('button', { textContent: `${t} ${a.length}`, onclick() { prefs.filter = k; savePrefs(); drawList(); } }); b.setAttribute('aria-pressed', prefs.filter === k); return b; }));
  $('copyall').disabled = !open.length; $('export').disabled = !sites.length;
  $('side').hidden = !prefs.side; $('sidebtn').setAttribute('aria-expanded', prefs.side);
  const top = $('list').scrollTop;
  $('list').replaceChildren(...(shown.length ? shown.map(n => {
    const flags = [n.needsReattach && 'Screen only', (foundLost.get(n.id)?.lost) && 'Element missing', foundLost.get(n.id)?.ambiguous && 'Needs reattach', foundLost.get(n.id)?.textChanged && 'Text changed'].filter(Boolean);
    const menu = h('details', { className: 'more' }, h('summary', { textContent: 'More' }),
      h('div', { className: 'menu' },
        h('button', { onclick(e) { closePop(); busy(e.currentTarget, () => shoot(n, 'copy')); } }, icon('cam'), 'Screenshot'),
        h('button', { onclick: () => copyNote(n) }, icon('copy'), 'Copy text'),
        h('button', { onclick(e) { closePop(); busy(e.currentTarget, () => shoot(n, 'save')); } }, icon('down'), 'PNG'),
        h('button', { textContent: 'Move pin', onclick: () => startReattach(n) }),
        n.needsReattach && h('button', { textContent: 'Reattach', onclick: () => startReattach(n) })
      ));
    return h('li', { className: (n.status === 'done' ? 'done ' : '') + (selected === n.id ? 'sel' : ''), id: 'n-' + n.id },
      h('button', { className: 'go', onclick: () => pick(n) }, h('span', { className: 'num', textContent: n.num }), h('span', {}, h('span', { className: 'txt', dir: 'auto', textContent: n.text }), h('small', { textContent: [n.reviewer || 'No name', VIEWS[n.viewport].name, when(n.createdAt)].join(', ') }), h('small', { textContent: (n.label || (n.snippet ? n.snippet.slice(0, 48) : n.sel) || 'Spot on live page') + (flags.length ? ' · ' + flags.join(', ') : '') }))),
      h('div', { className: 'lnk' },
        h('button', { className: 'quiet', textContent: n.status === 'open' ? 'Mark done' : 'Reopen', onclick: async () => {
          closePop();
          const stored = await store.get('notes', n.id);
          if (stored && stored.updatedAt > n.updatedAt) { Object.assign(n, stored); }
          n.status = n.status === 'open' ? 'done' : 'open'; n.updatedAt = new Date().toISOString(); n.rev = (n.rev || 1) + 1;
          await store.put('notes', n); drawList(); drawTabs(); sendNotes();
        } }),
        h('span', {}, h('button', { className: 'quiet', textContent: 'Edit', async onclick() { await pick(n); openPop(n); pop?.text.focus(); } }), h('button', { className: 'quiet', textContent: 'Delete', onclick() { closePop(false, pop?.note === n); removeNote(n); } }), menu)
      ));
  }) : [h('p', { id: 'none', textContent: !site() ? 'Notes show up here once you add a site.' : all.length ? `No ${prefs.filter} notes.` : 'No notes yet. Pick Add Note, then click any spot on the site.' })]));
  $('list').scrollTop = top;
  if (selected) $('n-' + selected)?.scrollIntoView({ block: 'nearest' });
};
const drawTabs = () => {
  $('tablist').replaceChildren(...sites.map(s => {
    const on = s.id === prefs.siteId, c = notes.filter(n => n.siteId === s.id && n.status === 'open').length;
    const b = h('button', { title: s.name, onclick() { if (!on) { prefs.siteId = s.id; savePrefs(); loadSite(); } } }, h('span', { textContent: s.name }), c ? h('b', { textContent: c, title: c + ' open' }) : null);
    if (on) b.setAttribute('aria-current', 'page');
    const g = on && h('button', { className: 'icon', title: 'Site settings', onclick: openSettings }, icon('gear')); if (g) g.setAttribute('aria-label', 'Site settings');
    return h('div', { className: 'tab' + (on ? ' on' : '') }, b, g);
  }));
  $('tablist').querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
};
const notice = () => {
  const s = site(), box = $('notice'), kids = [];
  const say = t => kids.push(h('p', { textContent: t })), btn = (t, f) => kids.push(h('button', { textContent: t, onclick: f }));
  if (s && frameBlocked) { say('This live URL is blocked here. Open the site in a new tab, or upload its HTML file.'); btn('Upload HTML instead', () => openAdd('file')); btn('Open in new tab', () => window.open(s.url, '_blank', 'noopener')); }
  else if (s && cross) {
    const screenNotes = mine().filter(n => n.needsReattach).length;
    say(s.tall
      ? 'This live site cannot be read from here, so pins follow the stretched page. If the site scrolls inside the frame, upload the HTML for pins that stay on the content. Page height is ' + (s.tallH || TALL_DEFAULT) + ' px.'
      : 'Pins mark the screen, not the page. Stretch the page or upload the HTML so pins stay on the content.');
    btn(s.tall ? 'Use normal height' : 'Stretch page to hold pins', () => { closePop(); s.tall = !s.tall; store.put('sites', s); layout(); notice(); });
    if (s.tall) {
      btn('Taller', () => { s.tallH = Math.min(TALL_MAX, (s.tallH || TALL_DEFAULT) + TALL_STEP); store.put('sites', s); layout(); notice(); });
      btn('Shorter', () => { s.tallH = Math.max(TALL_MIN, (s.tallH || TALL_DEFAULT) - TALL_STEP); store.put('sites', s); layout(); notice(); });
    }
    if (screenNotes) say(`${screenNotes} older ${screenNotes === 1 ? 'note needs' : 'notes need'} reattaching because only a screen position was saved.`);
    btn('Upload HTML instead', () => openAdd('file'));
    btn('Open in new tab', () => window.open(s.url, '_blank', 'noopener'));
  } else if (s && relatives(s)) { const c = relatives(s); say(`${c} ${c === 1 ? 'file' : 'files'} this page uses did not come with it, so some images or styles may be missing.`); btn('Fix', openSettings); }
  if (stream) btn('Stop screen sharing', stopStream);
  box.hidden = !kids.length; box.replaceChildren(...kids);
};

/* ---------- Text briefs ---------- */
const brief = (n, head) => {
  const s = sites.find(x => x.id === n.siteId), L = [head || `Website edit request (note ${n.num})`, ''];
  L.push(`Site: ${s.name}${s.url ? ` (${s.url})` : s.file ? ` (${s.file})` : ''}`, `Viewport: ${VIEWS[n.viewport].name}, ${n.width}px wide`);
  if (n.sel) L.push(`Element: ${n.sel}`, `Element text: ${n.snippet ? `<${n.tag}> "${n.snippet}"` : `<${n.tag}>`}`);
  else L.push(`Element: not readable on a live URL. Spot is ${Math.round(n.px * 100)}% across and ${Math.round(n.py)}px down${n.anchor === 'page' || n.tall ? ' the page' : ' the visible screen'}.`);
  if (n.section && n.section !== n.snippet) L.push(`Section heading: "${n.section}"`);
  L.push(`Reviewer: ${n.reviewer || 'Not given'}`, `Requested change: ${n.text}`);
  return L.join('\n');
};
const copyText = async (t, msg) => {
  let ok = false;
  try { await navigator.clipboard.writeText(t); ok = true; } catch {
    const a = h('textarea', { value: t, style: 'position:fixed;opacity:0' }); document.body.append(a); a.select(); try { ok = document.execCommand('copy'); } catch {} a.remove();
  }
  toast(ok ? msg : 'Your browser blocked copying. Allow clipboard access and try again.');
};
const copyNote = n => copyText(brief(n), 'Copied text for Claude!');
$('copyall').onclick = () => {
  closePop(); const a = mine().filter(n => n.status === 'open'); if (!a.length) return;
  copyText(`Please make these ${a.length === 1 ? 'edits' : a.length + ' edits'} to "${site().name}". Change only what each note asks for and leave the rest as it is.\n\n` + a.map(n => brief(n, `Edit ${n.num}`).replace('\n\n', '\n')).join('\n\n'), `Copied ${a.length} open ${a.length === 1 ? 'note' : 'notes'}!`);
};

/* ---------- Screenshots ---------- */
let engine = null;
const loadEngine = () => engine ||= (async () => {
  for (const src of ENGINE) {
    const ok = await new Promise(r => { const s = h('script', { src, integrity: ENGINE_HASH, crossOrigin: 'anonymous' }); s.onload = () => r(!!window.modernScreenshot); s.onerror = () => r(false); document.head.append(s); });
    if (ok) {
      try { engineSource = await (await fetch(src)).text(); } catch {}
      if (bridgeReady && engineSource) frame?.contentWindow?.postMessage({ ssr: 1, op: 'engine', source: engineSource }, '*');
      return window.modernScreenshot;
    }
  }
  document.head.append(h('script', { textContent: $('engine').textContent }));
  engineSource = $('engine').textContent;
  if (bridgeReady) frame?.contentWindow?.postMessage({ ssr: 1, op: 'engine', source: engineSource }, '*');
  if (window.modernScreenshot) return window.modernScreenshot;
  engine = null; throw Error('The screenshot tool could not load.');
})();

const captureDom = async n => {
  await loadEngine();
  if (bridgeReady && engineSource) frame.contentWindow.postMessage({ ssr: 1, op: 'engine', source: engineSource }, '*');
  await reveal(n); await sleep(80);
  const res = await bridge('capture', { note: n, shot: VIEWS[n.viewport].shot });
  const img = new Image(); img.src = res.shot.dataUrl; await img.decode();
  const canvas = h('canvas', { width: img.width, height: img.height }); canvas.getContext('2d').drawImage(img, 0, 0);
  return { ...res.shot, canvas };
};

const stopStream = () => { stream?.getTracks().forEach(t => t.stop()); stream = null; video?.remove(); video = null; notice(); };
const startStream = async why => {
  if (stream?.getVideoTracks()[0]?.readyState === 'live') return true;
  if (!navigator.mediaDevices?.getDisplayMedia) { toast('This browser cannot capture the screen here. Upload the HTML file for instant screenshots.', 'Upload', () => openAdd('file')); return false; }
  if (!await ask('Capture this screen', why + ' Press Capture, then choose this tab. For instant section screenshots next time, upload the HTML file.', 'Capture')) return false;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'browser', frameRate: 30 }, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude' });
  } catch (e) { toast(e.name === 'NotAllowedError' ? 'Screen capture was not allowed, so no screenshot was taken.' : 'Screen capture is not available here. Upload the HTML file instead.'); return false; }
  stream.getVideoTracks()[0].onended = stopStream;
  video = h('video', { muted: true, playsInline: true, autoplay: true, srcObject: stream, style: 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none' });
  document.body.append(video); video.play().catch(() => {});
  notice(); return true;
};
const captureScreen = async n => {
  await reveal(n); $('ask').close();
  document.body.classList.add('shooting');
  const v = video;
  const dot = h('i', { style: 'position:fixed;right:0;top:0;width:2px;height:2px;z-index:99' }); document.body.append(dot);
  const blink = setInterval(() => dot.style.background = dot.style.background === 'red' ? 'blue' : 'red', 30);
  try {
    await sleep(500);
    for (let i = 0; i < 40 && !v.videoWidth; i++) await sleep(100);
    if (!v.videoWidth) { stopStream(); throw Error('The screen capture sent no picture. Try again.'); }
    if (v.requestVideoFrameCallback) await Promise.race([new Promise(r => v.requestVideoFrameCallback(r)), sleep(400)]);
    const a = $('view').getBoundingClientRect(), b = $('stage').getBoundingClientRect();
    const L = Math.max(a.left, b.left), T = Math.max(a.top, b.top), R = Math.min(a.right, b.right), B = Math.min(a.bottom, b.bottom);
    const kind = stream.getVideoTracks()[0].getSettings().displaySurface;
    let ox = 0, oy = 0, vw = innerWidth, vh = innerHeight;
    if (kind === 'window') { ox = (outerWidth - innerWidth) / 2; oy = outerHeight - innerHeight - ox; vw = outerWidth; vh = outerHeight; }
    if (kind === 'monitor') { ox = screenX - (screen.availLeft || 0) + (outerWidth - innerWidth) / 2; oy = screenY + outerHeight - innerHeight; vw = screen.width; vh = screen.height; }
    if (kind !== 'monitor' && Math.abs(v.videoWidth / v.videoHeight - vw / vh) > .04) { stopStream(); throw Error('That was a different tab. Try again and choose this tab.'); }
    const q = v.videoWidth / vw, qy = v.videoHeight / vh, w = R - L, H = B - T;
    const canvas = h('canvas', { width: Math.round(w * q), height: Math.round(H * qy) });
    canvas.getContext('2d').drawImage(v, (L + ox) * q, (T + oy) * qy, w * q, H * qy, 0, 0, canvas.width, canvas.height);
    const c = $('canvas').getBoundingClientRect(), p = spot(n);
    const y = (n.anchor === 'page' || n.tall) ? n.py * scale - $('view').scrollTop : p.y * scale;
    return { canvas, k: q, x: c.left + p.x * scale - L, y: c.top + y - T, box: null, failed: 0 };
  } finally { clearInterval(blink); dot.remove(); document.body.classList.remove('shooting'); }
};

const compose = async (shot, n) => {
  const { canvas: src, k } = shot, W = src.width, s = sites.find(x => x.id === n.siteId);
  await document.fonts?.load('700 20px "Schibsted Grotesk"').catch(() => {});
  const out = h('canvas'), g = out.getContext('2d'), F = '"Schibsted Grotesk",system-ui,-apple-system,"Segoe UI",sans-serif';
  const u = Math.max(13.5 * k, (13.5 + W / k * .006) * k), pad = u * 1.1, badge = u * 2, tx = pad + badge + u * .8, tw = W - tx - pad;
  const wrap = (text, font, max) => {
    g.font = font; const lines = [];
    for (const para of text.split('\n')) {
      let line = '';
      for (let w of para.split(/\s+/)) {
        while (g.measureText(w).width > tw) { let i = w.length; while (i > 1 && g.measureText(w.slice(0, i)).width > tw) i--; if (line) { lines.push(line); line = ''; } lines.push(w.slice(0, i)); w = w.slice(i); }
        const t = line ? line + ' ' + w : w; if (g.measureText(t).width > tw) { lines.push(line); line = w; } else line = t;
      }
      lines.push(line);
    }
    if (lines.length > max) { lines.length = max; lines[max - 1] += '…'; }
    return lines;
  };
  const big = `600 ${u * 1.12}px ${F}`, small = `400 ${u * .82}px ${F}`;
  const text = wrap(n.text, big, 22), meta = wrap([s.name, `${VIEWS[n.viewport].name} ${n.width}px`, n.reviewer && 'from ' + n.reviewer, n.status === 'done' && 'Done'].filter(Boolean).join('  |  ') + (n.sel ? '\n' + n.sel : ''), small, 5);
  const lh = u * 1.5, ml = u * 1.2, bh = Math.round(pad * 2 + Math.max(badge, text.length * lh + u * .35 + meta.length * ml));
  out.width = W; out.height = bh + src.height;
  g.fillStyle = '#171513'; g.fillRect(0, 0, W, bh);
  const color = n.status === 'done' ? '#2f6b46' : '#c8371e';
  const dot = (x, y, r, ring) => {
    if (ring) { g.save(); g.shadowColor = '#0009'; g.shadowBlur = r * .6; g.shadowOffsetY = r * .15; g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, r * 1.16, 0, 7); g.fill(); g.restore(); }
    g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.font = `700 ${r * (n.num > 99 ? .8 : 1.05)}px ${F}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(n.num, x, y + r * .06); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  };
  dot(pad + badge / 2, pad + badge / 2, badge / 2);
  let y = pad + lh * .74; g.font = big; g.fillStyle = '#fff'; for (const l of text) { g.fillText(l, tx, y); y += lh; }
  y += u * .1; g.font = small; g.fillStyle = '#c9c1b8'; for (const l of meta) { g.fillText(l, tx, y); y += ml; }
  g.drawImage(src, 0, bh);
  g.save(); g.beginPath(); g.rect(0, bh, W, src.height); g.clip();
  if (shot.box) { const b = shot.box, o = 4 * k; g.lineWidth = 2 * k; g.strokeStyle = color; g.setLineDash([7 * k, 5 * k]); g.strokeRect(Math.max(k, b.x * k - o), bh + b.y * k - o, Math.min(W - 2 * k, b.w * k + o * 2), b.h * k + o * 2); g.setLineDash([]); }
  const r = u * .95; dot(clamp(shot.x * k, r * 1.3, W - r * 1.3), bh + clamp(shot.y * k, r * 1.3, src.height - r * 1.3), r, true);
  g.restore();
  return new Promise((ok, bad) => out.toBlob(b => b ? ok(b) : bad(Error('The screenshot came out empty.')), 'image/png'));
};

const saveFile = async (blob, name) => {
  let d = null; if (window.claude?.use) try { d = await Promise.race([window.claude.use('downloads'), sleep(3000)]); } catch {}
  if (d) { await d.save({ filename: name, data: blob }); return; }
  const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
};
const slug = t => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'site';
let shooting = false;
const shoot = async (n, how, screen) => {
  if (shooting) return; shooting = true;
  const name = `${slug(site().name)}-note-${n.num}-${n.viewport}.png`;
  let failed = 0;
  const retry = () => shoot(n, how, true);
  const save = async (b, msg) => { try { await saveFile(b, name); toast(msg); } catch { toast('The download was cancelled or blocked.'); } };
  try {
    const useScreen = screen || cross;
    if (useScreen && !await startStream(screen ? 'This uses a picture of your screen instead.' : 'This is a live site on another domain, so the browser will not let this app read it.')) return;
    selected = n.id;
    const slow = setTimeout(() => toast('Taking the screenshot…'), 900);
    const made = (async () => { const shot = useScreen ? await captureScreen(n) : await captureDom(n); failed = shot.failed; return compose(shot, n); })();
    made.catch(() => {}).then(() => clearTimeout(slow));
    if (how === 'save') { await save(await made, 'Downloaded PNG!'); }
    else {
      let ok = false;
      try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': made })]); ok = true; } catch {}
      if (!ok) { const b = await made; try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]); ok = true; } catch { await save(b, 'Copying was blocked, so the PNG was downloaded instead.'); } }
      if (ok) { $('toasts').replaceChildren(); toast('Copied screenshot!'); }
    }
    if (failed) toast(`${failed} ${failed === 1 ? 'image' : 'images'} could not be read from another site and show as gray.`, 'Use screen capture', retry);
  } catch (e) {
    console.error(e);
    if (!cross && !screen) toast(e?.message && e.name === 'Error' ? e.message : 'This section could not be captured.', 'Use screen capture', retry); else toast(e?.message || 'The screenshot did not work.');
  } finally { shooting = false; drawList(); }
};

/* ---------- Adding sites ---------- */
const addSite = s => { const x = migrateSite({ id: uid(), name: 'Site', kind: 'html', html: '', url: '', base: '', file: '', tall: s.kind === 'url', tallH: TALL_DEFAULT, nextNum: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), htmlAt: new Date().toISOString(), ...s }); sites.push(x); store._sites = sites; store.put('sites', x); prefs.siteId = x.id; savePrefs(); loadSite(); return x; };
const titleOf = (html, alt) => (new DOMParser().parseFromString(html, 'text/html').title || alt || 'Untitled site').trim().slice(0, 80);
const read = (f, as) => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => bad(r.error); r[as](f); });
const bundle = async (html, extra) => {
  const esc = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), names = f => `(?:${esc(f.name)}|${esc(encodeURI(f.name))})`;
  const css = extra.filter(f => /\.css$/i.test(f.name)), js = extra.filter(f => /\.m?js$/i.test(f.name)), media = extra.filter(f => !css.includes(f) && !js.includes(f));
  const urls = await Promise.all(media.map(async f => [f, await read(f, 'readAsDataURL')]));
  const fold = t => { for (const [f, u] of urls) t = t.replace(new RegExp(`(["'(,\\s])(?!https?:|//|data:)[^"'()\\s,]*?(?<![\\w-])${names(f)}(?:[?#][^"'()\\s,]*)?(?=["'),\\s])`, 'g'), (m, q) => q + u); return t; };
  html = fold(html);
  for (const f of css) { const t = fold(await read(f, 'readAsText')).replace(/<\/style/gi, '<\\/style'); html = html.replace(new RegExp(`<link\\b[^>]*href=["']?(?!https?:|//)[^"'>\\s]*?(?<![\\w-])${names(f)}[^>]*>`, 'gi'), () => `<style>\n${t}\n</style>`); }
  for (const f of js) { const u = 'data:text/javascript;base64,' + (await read(f, 'readAsDataURL')).split(',')[1]; html = html.replace(new RegExp(`(<script\\b[^>]*\\ssrc=)["']?(?!https?:|//)[^"'>\\s]*?(?<![\\w-])${names(f)}[^"'>\\s]*["']?`, 'gi'), (m, a) => `${a}"${u}"`); }
  return html;
};
let replacing = null;
const takeFiles = async list => {
  const files = [...list], pages = files.filter(f => /\.html?$/i.test(f.name) || f.type === 'text/html'), json = files.filter(f => /\.json$/i.test(f.name)), rest = files.filter(f => !pages.includes(f) && !json.includes(f));
  const target = replacing; replacing = null;
  if (!pages.length) { if (json.length) return importJson(json[0]); toast('Pick an HTML file. CSS and images can come with it, but not on their own.'); return; }
  $('addDlg').close(); $('setDlg').close();
  try {
    if (target) {
      const html = await bundle(await read(pages[0], 'readAsText'), rest);
      Object.assign(target, { html, kind: 'html', file: pages[0].name, htmlAt: new Date().toISOString(), updatedAt: new Date().toISOString() }); store.put('sites', target); loadSite(); toast('New version loaded. Your notes are still here.'); return;
    }
    for (const p of pages) { const html = await bundle(await read(p, 'readAsText'), rest); addSite({ html, name: titleOf(html, p.name.replace(/\.html?$/i, '')), file: p.name }); }
  } catch { toast('That file could not be read. Try again.'); }
};
const pickFiles = () => { $('files').value = ''; $('files').click(); };
$('files').onchange = e => takeFiles(e.target.files);

const openAdd = k => {
  const d = $('addDlg'); if (!d.open) { $('rawhtml').value = $('siteurl').value = $('sitename').value = ''; d.showModal(); }
  d.dataset.k = k; replacing = null;
  for (const b of $('kinds').children) b.setAttribute('aria-pressed', b.dataset.k === k);
  for (const p of d.querySelectorAll('[data-p]')) p.hidden = !p.dataset.p.split(' ').includes(k);
  ({ paste: $('rawhtml'), url: $('siteurl') })[k]?.focus();
};
const goAdd = async () => {
  const k = $('addDlg').dataset.k, name = $('sitename').value.trim();
  if (k === 'paste') { const html = $('rawhtml').value; if (!html.trim()) { toast('Paste the HTML code first.'); return; } $('addDlg').close(); addSite({ html, name: name || titleOf(html, 'Pasted site') }); return; }
  const url = cleanUrl($('siteurl').value); if (!url) { toast('Enter a full web address, like https://example.com.'); return; }
  await busy($('addgo'), async () => {
    let html = '';
    try { const r = await fetch(url, { signal: AbortSignal.timeout(5000) }); if (r.ok && /html/.test(r.headers.get('content-type') || '')) html = await r.text(); } catch {}
    const words = html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    $('addDlg').close();
    if (words.length > 300) { addSite({ html, url, base: url, name: name || titleOf(html, new URL(url).hostname) }); toast('This site allowed a full copy, so pins stay on the content and section screenshots work.'); }
    else addSite({ kind: 'url', url, name: name || new URL(url).hostname.replace(/^www\./, ''), tall: true, tallH: TALL_DEFAULT });
  });
};
$('addgo').onclick = goAdd;
$('addDlg').querySelector('form').onsubmit = e => { if (e.submitter?.value !== 'no') { e.preventDefault(); goAdd(); } };
for (const id of ['siteurl', 'sitename']) $(id).onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); goAdd(); } };
for (const b of $('kinds').children) b.onclick = () => openAdd(b.dataset.k);
$('add').onclick = () => { closePop(); openAdd('file'); };
$('pick1').onclick = $('pick2').onclick = pickFiles; $('paste1').onclick = () => openAdd('paste'); $('url1').onclick = () => openAdd('url');

const openSettings = () => {
  closePop(); const s = site(), html = s.kind === 'html';
  $('setname').value = s.name; $('setbase').value = s.base; $('seturl').value = s.url; $('setbaseL').hidden = !html; $('seturlL').hidden = html;
  $('replace').textContent = html ? 'Upload a new version' : 'Upload the HTML file'; $('setDlg').returnValue = 'no'; $('setDlg').showModal();
};
$('setDlg').onclose = () => {
  if ($('setDlg').returnValue !== 'ok') return; const s = site(); if (!s) return;
  const was = s.base + s.url; s.name = $('setname').value.trim() || s.name;
  if (s.kind === 'html') { const b = cleanUrl($('setbase').value); if ($('setbase').value.trim() && !b) toast('That web address did not look right, so it was not saved.'); else s.base = b; } else s.url = cleanUrl($('seturl').value) || s.url;
  s.updatedAt = new Date().toISOString(); store.put('sites', s); was !== s.base + s.url ? loadSite() : drawTabs();
};
$('replace').onclick = () => { replacing = site(); pickFiles(); };
$('delsite').onclick = async () => {
  const s = site(), c = mine().length; $('setDlg').close('no');
  if (!await ask(`Delete ${s.name}?`, `This removes the site${c ? ` and its ${c} ${c === 1 ? 'note' : 'notes'}` : ''} from this browser. You cannot undo it. Export first if you want a copy.`, 'Delete site')) return;
  store.del('notes', ...mine().map(n => n.id)); store.del('sites', s.id);
  notes = notes.filter(n => n.siteId !== s.id); sites = sites.filter(x => x !== s); store._sites = sites; prefs.siteId = sites[0]?.id || null; savePrefs(); loadSite();
  $('toasts').replaceChildren();
};

/* ---------- Sharing ---------- */
$('export').onclick = async () => {
  closePop();
  const data = { app: 'simple-solutions-site-review', version: 2, exportedAt: new Date().toISOString(), exportedBy: prefs.reviewer, sites, notes, gone };
  const d = new Date(), day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-');
  try { await saveFile(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }), `site-review-${day}${prefs.reviewer ? '-' + slug(prefs.reviewer) : ''}.json`); toast(`Exported ${sites.length} ${sites.length === 1 ? 'site' : 'sites'} and ${notes.length} ${notes.length === 1 ? 'note' : 'notes'}.`); } catch { toast('The export was cancelled or blocked.'); }
};
$('import').onclick = $('import1').onclick = () => { $('jsonfile').value = ''; $('jsonfile').click(); };
$('jsonfile').onchange = e => e.target.files[0] && importJson(e.target.files[0]);
const importJson = async file => {
  closePop();
  let d; try { d = JSON.parse(await read(file, 'readAsText')); if (d.app !== 'simple-solutions-site-review' || !Array.isArray(d.sites) || !Array.isArray(d.notes)) throw 0; } catch { toast('That is not a review file from this app.'); return; }
  const str = (v, m = NOTE_MAX) => typeof v === 'string' ? v.slice(0, m) : '', num = v => Number.isFinite(v) ? v : 0, date = v => isNaN(Date.parse(v)) ? new Date().toISOString() : new Date(v).toISOString();
  let truncated = 0;
  const map = new Map(); let ns = 0, nn = 0, up = 0, ver = 0, first = null, restored = 0;
  const incomingGone = new Set((d.gone || []).map(g => g.id));
  for (const r of d.sites) {
    if (!r || typeof r.id !== 'string') continue;
    const s = migrateSite({ id: str(r.id, 80), name: str(r.name, 80) || 'Untitled site', kind: r.kind === 'url' ? 'url' : 'html', html: str(r.html, 5e7), url: cleanUrl(r.url), base: cleanUrl(r.base), file: str(r.file, 200), tall: r.kind === 'url' ? r.tall !== false : !!r.tall, tallH: num(r.tallH) || TALL_DEFAULT, nextNum: num(r.nextNum), createdAt: date(r.createdAt), updatedAt: date(r.updatedAt), htmlAt: date(r.htmlAt) });
    if (s.kind === 'url' ? !s.url : !s.html) continue;
    const have = sites.find(x => x.id === s.id) || sites.find(x => x.kind === s.kind && (s.kind === 'url' ? x.url === s.url : x.html === s.html));
    if (have) { if (s.htmlAt > have.htmlAt && s.html !== have.html) { Object.assign(have, { html: s.html, kind: s.kind, file: s.file, base: s.base || have.base, htmlAt: s.htmlAt }); ver++; store.put('sites', have); } map.set(s.id, have.id); }
    else { sites.push(s); store.put('sites', s); map.set(s.id, s.id); ns++; }
    first ||= map.get(s.id);
  }
  const preview = [];
  for (const r of d.notes) {
    if (!r || typeof r.id !== 'string' || !map.has(r.siteId) || !str(r.text, NOTE_MAX + 1).trim()) continue;
    if (typeof r.text === 'string' && r.text.length > NOTE_MAX) truncated++;
    const n = migrateNote({ id: str(r.id, 80), siteId: map.get(r.siteId), num: Math.max(1, Math.round(num(r.num))), text: str(r.text), status: r.status === 'done' ? 'done' : 'open', reviewer: str(r.reviewer, 60), viewport: Object.hasOwn(VIEWS, r.viewport) ? r.viewport : 'desktop', width: num(r.width) || 1440, height: num(r.height) || 900, sel: str(r.sel, 1000), tag: /^[\w-]+$/.test(r.tag) ? r.tag : '', snippet: str(r.snippet, 200), section: str(r.section, 200), label: str(r.label, 120), fx: num(r.fx), fy: num(r.fy), px: num(r.px), py: num(r.py), tall: !!r.tall, anchor: r.anchor, needsReattach: !!r.needsReattach, rev: num(r.rev) || 1, createdAt: date(r.createdAt), updatedAt: date(r.updatedAt) }, sites.find(s => s.id === map.get(r.siteId)));
    const have = notes.find(x => x.id === n.id);
    const wasGone = gone.find(g => g.id === n.id);
    if (wasGone) { preview.push(`Restore deleted note ${n.num}`); restored++; }
    if (have) { if (n.updatedAt > have.updatedAt) { n.num = have.num; n.siteId = have.siteId; Object.assign(have, n); store.put('notes', have); up++; } continue; }
    if (notes.some(x => x.siteId === n.siteId && x.num === n.num)) n.num = (sites.find(s => s.id === n.siteId)?.nextNum || 0) + 1;
    notes.push(n); store.put('notes', n); nn++;
    if (wasGone) { gone = gone.filter(g => g.id !== n.id); store.del('gone', n.id); }
  }
  store._sites = sites;
  if (!site() || ns) prefs.siteId = first || prefs.siteId; savePrefs(); loadSite();
  const bits = [ns && `${ns} new ${ns === 1 ? 'site' : 'sites'}`, `${nn} new ${nn === 1 ? 'note' : 'notes'}`, up && `${up} updated`, ver && 'newer page version', restored && `${restored} previously deleted`, truncated && `${truncated} shortened to ${NOTE_MAX} characters`].filter(Boolean);
  toast(bits.join(', ') + ' imported.', null, null, 6000);
};

/* ---------- Keyboard placement ---------- */
const openKeyPlace = async () => {
  setMode('note');
  const box = $('keyplace'); box.hidden = false;
  if (cross) {
    box.replaceChildren(h('p', { textContent: 'This live page cannot list its sections. Press Enter to pin the center of the visible page, or upload the HTML.' }), h('button', { className: 'main', textContent: 'Pin center', onclick: () => { const r = $('canvas').getBoundingClientRect(); finishPlace({ px: 0.5, py: site().tall ? ($('view').scrollTop + r.height / 2) / scale : r.height / 2 / scale, tall: !!site().tall, anchor: site().tall ? 'page' : 'screen', label: 'Spot on live page' }); box.hidden = true; } }), h('button', { textContent: 'Close', onclick: () => box.hidden = true }));
    return;
  }
  try {
    const res = await bridge('sections');
    box.replaceChildren(h('p', { textContent: 'Choose a section to pin.' }), ...res.sections.map(s => h('button', { textContent: s.label, onclick: async () => { const info = await bridge('placeAt', { sel: s.sel }); finishPlace(info); box.hidden = true; } })), h('button', { textContent: 'Close', onclick: () => box.hidden = true }));
    box.querySelector('button')?.focus();
  } catch { box.replaceChildren(h('p', { textContent: 'The page is still loading.' }), h('button', { textContent: 'Close', onclick: () => box.hidden = true })); }
};

/* ---------- Controls ---------- */
for (const b of $('modes').children) b.onclick = () => { closePop(); setMode(b.dataset.m); };
for (const b of $('views').children) b.onclick = () => { closePop(); setView(b.dataset.v); };
$('reviewer').value = prefs.reviewer; $('reviewer').oninput = e => { prefs.reviewer = e.target.value; savePrefs(); };
$('sidebtn').onclick = () => { prefs.side = !prefs.side; savePrefs(); drawList(); };
$('prevnote').onclick = () => stepNote(-1);
$('nextnote').onclick = () => stepNote(1);
$('keybtn').onclick = () => openKeyPlace();
$('hidedone').onclick = () => { prefs.hideDone = !prefs.hideDone; savePrefs(); $('hidedone').setAttribute('aria-pressed', prefs.hideDone); };
$('hidedone').setAttribute('aria-pressed', !!prefs.hideDone);
const keys = e => {
  if (e.key === 'Escape' && !document.querySelector('dialog[open]')) { pop ? closePop() : ($('keyplace').hidden = true, setMode('browse')); return; }
  if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]') || e.target.closest?.('input,textarea,select,[contenteditable]')) return;
  if (e.key === 'n' || e.key === 'N') setMode('note');
  if (e.key === 'b' || e.key === 'B') { closePop(); setMode('browse'); }
  if (e.key === 'k' || e.key === 'K') openKeyPlace();
  if (e.key === '[') stepNote(-1);
  if (e.key === ']') stepNote(1);
};
addEventListener('keydown', keys);
let drags = 0; const over = on => { for (const i of ['drop1', 'drop2']) $(i).classList.toggle('over', on); if (frame) frame.style.pointerEvents = on ? 'none' : ''; };
addEventListener('dragenter', e => { if (e.dataTransfer?.types.includes('Files')) { drags++; over(true); } });
addEventListener('dragleave', () => { if (--drags <= 0) { drags = 0; over(false); } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); drags = 0; over(false); if (e.dataTransfer.files.length) takeFiles(e.dataTransfer.files); });
addEventListener('pagehide', () => { saveDraft(); });
addEventListener('beforeunload', e => { if (pop?.text.value.trim()) { saveDraft(); } });
document.addEventListener('securitypolicyviolation', e => { if (/^(frame|child|default)-src/.test(e.effectiveDirective) && cross) { frameBlocked = true; notice(); } });
const stageSize = new ResizeObserver(layout); stageSize.observe($('stage'));
$('view').addEventListener('scroll', () => tick(true));

/* ---------- Sample site ---------- */
const SAMPLE = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Oak Hollow Yards (sample)</title><style>
*{box-sizing:border-box}body{margin:0;font:17px/1.6 Georgia,serif;color:#20301f;background:#fbfaf5}h1,h2,h3{line-height:1.1;margin:0 0 14px}a{color:inherit}
.nav{position:sticky;top:0;background:#fbfaf5;display:flex;align-items:center;gap:26px;padding:16px 6vw;border-bottom:1px solid #d9dccb;z-index:2}.nav b{font-size:22px;margin-right:auto}.nav a{text-decoration:none}
.btn{background:#c9702b;color:#fff;border:0;padding:13px 22px;border-radius:4px;font:600 17px Georgia,serif;text-decoration:none;display:inline-block;cursor:pointer}
.hero{min-height:560px;display:grid;align-content:center;padding:70px 6vw;color:#fff;background:linear-gradient(#0000 55%,#22391f 55.2%),radial-gradient(circle at 78% 30%,#ffe9b0 0 60px,#0000 61px),linear-gradient(#6d9a9a,#dcc79a 55%)}.hero h1{font-size:clamp(38px,6vw,76px);max-width:12ch}.hero p{max-width:44ch;font-size:20px}
section{padding:80px 6vw}h2{font-size:clamp(30px,4vw,46px)}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:22px}.card{background:#fff;border:1px solid #d9dccb;border-radius:6px;overflow:hidden}.card div{padding:20px}.card svg{display:block;width:100%}
.steps{background:#22391f;color:#f3f1e2}.steps ol{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:30px;padding:0 0 0 20px;margin:0}form{display:grid;gap:12px;max-width:520px}input,textarea{font:inherit;padding:12px;border:1px solid #a9b096;border-radius:4px;width:100%}footer{background:#162514;color:#cfd6c0;padding:36px 6vw}
@media(max-width:700px){.nav a:not(.btn){display:none}section{padding:52px 6vw}}</style></head><body>
<header class="nav"><b>Oak Hollow Yards</b><a href="#services">Services</a><a href="#how">How it works</a><a class="btn" href="#quote">Get a quote</a></header>
<div class="hero"><h1>A yard you want to be in</h1><p>We plan, plant and look after outdoor spaces across the foothills.</p><p><a class="btn" href="#quote">Book a yard visit</a></p></div>
<section id="services"><h2>What we do</h2><div class="cards">
${[['Garden design', '#7d9b5a', '#b5c98d'], ['Patios and paths', '#a78a68', '#d9c6a7'], ['Watering systems', '#4f8088', '#a5c8c9']].map(([t, a, b]) => `<article class="card"><svg viewBox="0 0 300 150"><rect width="300" height="150" fill="${b}"/><path d="M0 110Q80 60 160 100T300 80V150H0Z" fill="${a}"/><circle cx="235" cy="42" r="17" fill="#fff8dd"/></svg><div><h3>${t}</h3><p>Clear plans, tidy work and plants that suit your soil and sun.</p><a href="#quote">Ask about this</a></div></article>`).join('')}</div></section>
<section class="steps" id="how"><h2>How it works</h2><ol><li><h3>Walk the yard</h3>We listen, measure and take photos.</li><li><h3>See the plan</h3>You get a drawing and a plant list.</li><li><h3>Watch it grow</h3>We build it and check back each season.</li></ol></section>
<section id="quote"><h2>Tell us about your yard</h2><form><input placeholder="Name" aria-label="Name"><input placeholder="Phone" aria-label="Phone"><textarea rows="4" placeholder="What would you like to change?" aria-label="Message"></textarea><button class="btn">Send request</button></form></section>
<footer>Oak Hollow Yards is a made-up business for trying this tool.</footer></body></html>`;
$('demo').onclick = async () => {
  const s = addSite({ html: SAMPLE, name: 'Oak Hollow Yards (sample)' });
  const base = { siteId: s.id, viewport: 'desktop', width: 1440, reviewer: 'Sample note', fx: .5, fy: .5, anchor: 'element' };
  const a = [
    newNote({ ...base, num: 1, sel: '.hero h1', tag: 'h1', snippet: 'A yard you want to be in', section: 'A yard you want to be in', label: 'Heading: A yard you want to be in', fx: .95, text: 'Make this headline name the service area so local homeowners know they are in the right place.' }),
    newNote({ ...base, num: 2, sel: '#services > div.cards > article.card:nth-of-type(2) h3', tag: 'h3', snippet: 'Patios and paths', section: 'What we do', label: 'Heading: Patios and paths', fx: .6, text: 'Swap the drawing for a real patio photo from a finished job.' })
  ];
  s.nextNum = 2; notes.push(...a); store.put('sites', s); store.put('notes', ...a); drawList(); drawTabs(); sendNotes();
};

/* ---------- Start ---------- */
(async () => {
  let warn = false;
  try {
    await store.open();
    [sites, notes, gone] = await Promise.all([store.all('sites'), store.all('notes'), store.all('gone')]);
    store._sites = sites;
    navigator.storage?.persist?.().catch(() => {});
  } catch { warn = true; }
  sites.forEach(migrateSite);
  notes.forEach(n => migrateNote(n, sites.find(s => s.id === n.siteId)));
  sites.sort((a, b) => a.createdAt < b.createdAt ? -1 : 1);
  if (!site()) prefs.siteId = sites[0]?.id || null;
  loadSite(); tick();
  try {
    const raw = localStorage.getItem(draftKey);
    if (raw) {
      const d = JSON.parse(raw);
      if (d?.note && d.text) {
        if (d.note.siteId && d.note.siteId !== prefs.siteId && sites.some(s => s.id === d.note.siteId)) { prefs.siteId = d.note.siteId; savePrefs(); loadSite(); }
        const existing = notes.find(n => n.id === d.note.id);
        const n = existing || d.note;
        openPop(n, !existing);
        pop.text.value = d.text; pop.status = d.status || n.status;
        toast('Restored the note you were writing.');
      }
    }
  } catch {}
  if (warn) toast('This browser is blocking storage, so work will not survive a reload. Export before you close.', null, null, 9000);
  (window.requestIdleCallback || setTimeout)(() => loadEngine().catch(() => {}));
})();
}
