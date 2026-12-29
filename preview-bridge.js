/* Runs inside uploaded / copied page previews. The parent cannot read this frame. */
(() => {
  'use strict';
  if (window.__ssrBridge) return;
  window.__ssrBridge = true;

  const STATE = /^(is-|has-|js-)|active|open|visible|show|hidden|in-?view|animat|hover|focus|current|selected|loaded|reveal|scrolled/i;
  const found = new Map();
  let mode = 'browse', hover = null, notes = [], down = null, engine = null;
  const post = (msg) => parent.postMessage({ ssr: 1, ...msg }, '*');

  const words = (el, max = 90) => {
    const t = (el?.innerText || el?.getAttribute?.('alt') || el?.getAttribute?.('aria-label') || el?.getAttribute?.('placeholder') || el?.querySelector?.('[alt]')?.alt || '').replace(/\s+/g, ' ').trim();
    return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
  };
  const headingFor = el => {
    if (el?.matches?.('h1,h2,h3,h4,h5,h6')) return words(el, 80);
    const section = el?.closest?.('section,article,[role=region],header,footer,main,aside') || el?.parentElement;
    if (section) {
      const own = section.querySelector('h1,h2,h3,h4,h5,h6');
      if (own) return words(own, 80);
    }
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const t = e.querySelector?.('h1,h2,h3');
      if (t) return words(t, 80);
    }
    return '';
  };
  const labelFor = el => {
    if (!el?.tagName) return 'Page';
    const tag = el.localName;
    const kind = /^h[1-6]$/.test(tag) ? 'Heading' : tag === 'a' ? 'Link' : tag === 'button' ? 'Button' : tag === 'img' ? 'Image' : tag === 'p' ? 'Paragraph' : tag;
    const text = words(el, 48);
    return text ? `${kind}: ${text}` : kind;
  };
  const cssPath = el => {
    if (!el?.tagName) return '';
    const esc = s => CSS.escape(s), only = q => { try { return document.querySelectorAll(q).length === 1; } catch { return false; } };
    let path = '';
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      const tag = e.localName;
      if (tag === 'body') { path = path ? 'body > ' + path : 'body'; break; }
      if (e.id && !/\d{4,}|^[:_]/.test(e.id) && only('#' + esc(e.id))) { path = '#' + esc(e.id) + (path ? ' > ' + path : ''); break; }
      let part = esc(tag) + [...e.classList].filter(c => /^[a-z][\w-]*$/i.test(c) && !STATE.test(c)).slice(0, 2).map(c => '.' + esc(c)).join('');
      const sibs = [...(e.parentElement?.children || [])];
      if (sibs.filter(s => s.matches(part)).length > 1) part += `:nth-of-type(${sibs.filter(s => s.localName === tag).indexOf(e) + 1})`;
      path = part + (path ? ' > ' + path : '');
      if (only(path)) {
        const up = e.parentElement?.closest('[id]');
        if (up && up !== document.body && !/\d{4,}|^[:_]/.test(up.id) && only('#' + esc(up.id))) path = '#' + esc(up.id) + ' ' + path;
        break;
      }
    }
    return path;
  };
  const uniqueSel = sel => { try { return document.querySelectorAll(sel).length === 1; } catch { return false; } };
  const stableId = sel => /^#[\w-]+$/.test(sel || '');

  const locate = n => {
    let cached = found.get(n.id);
    if (cached?.el?.isConnected) return cached;
    if (cached === null) return { el: null, lost: true };
    let el = null;
    try { el = n.sel ? document.querySelector(n.sel) : null; } catch { el = null; }
    const info = { el, lost: false, ambiguous: false, textChanged: false };
    if (el) {
      const same = !n.snippet || words(el) === n.snippet;
      if (same || stableId(n.sel) || uniqueSel(n.sel)) {
        info.textChanged = !same;
        found.set(n.id, info);
        return info;
      }
    }
    if (n.snippet && n.tag) {
      const hits = [...document.getElementsByTagName(n.tag)].filter(e => words(e) === n.snippet);
      if (hits.length === 1) {
        info.el = hits[0];
        found.set(n.id, info);
        return info;
      }
      if (hits.length > 1) {
        info.el = el;
        info.ambiguous = true;
        info.lost = !el;
        found.set(n.id, info);
        return info;
      }
    }
    if (el) { found.set(n.id, info); return info; }
    found.set(n.id, null);
    setTimeout(() => found.get(n.id) === null && found.delete(n.id), 1500);
    return { el: null, lost: true };
  };

  const clipped = (el, x, y) => {
    if (x < -2 || y < -2 || x > innerWidth + 2 || y > innerHeight + 2) return true;
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      const c = getComputedStyle(e);
      const ox = c.overflowX, oy = c.overflowY;
      if (/(auto|scroll|hidden|clip)/.test(ox + oy) && e !== document.body && e !== document.documentElement) {
        const r = e.getBoundingClientRect();
        if (x < r.left - 1 || x > r.right + 1 || y < r.top - 1 || y > r.bottom + 1) return true;
      }
    }
    const top = document.elementFromPoint(Math.max(0, Math.min(innerWidth - 1, x)), Math.max(0, Math.min(innerHeight - 1, y)));
    if (!top) return true;
    if (el.contains(top) || top === el) return false;
    for (let e = top; e && e !== document.documentElement; e = e.parentElement) {
      const p = getComputedStyle(e).position;
      if ((p === 'fixed' || p === 'sticky') && !e.contains(el)) return true;
    }
    return false;
  };

  const spot = n => {
    if (n.anchor === 'page' || n.anchor === 'screen') {
      const y = n.anchor === 'page' ? n.py - scrollY : n.py;
      return { x: n.px * innerWidth, y, hidden: y < -20 || y > innerHeight + 20 };
    }
    const loc = locate(n);
    const el = loc.el;
    if (el) {
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) return { x: 0, y: 0, hidden: true, lost: loc.lost, ambiguous: loc.ambiguous, textChanged: loc.textChanged, label: labelFor(el) };
      const x = r.left + n.fx * r.width, y = r.top + n.fy * r.height;
      return { x, y, hidden: clipped(el, x, y), lost: false, ambiguous: loc.ambiguous, textChanged: loc.textChanged, label: labelFor(el), box: { x: r.left, y: r.top, w: r.width, h: r.height } };
    }
    const x = n.px * innerWidth, y = n.py - scrollY;
    return { x, y, hidden: y < -20 || y > innerHeight + 20, lost: true, label: n.sel || 'Original element missing' };
  };

  const elAt = (x, y) => {
    let e = document.elementFromPoint(x, y) || document.body;
    const svg = e?.closest?.('svg');
    return svg ? (svg.parentElement?.closest('svg') || svg) : e;
  };

  const describe = (el, x, y) => {
    const r = el.getBoundingClientRect();
    return {
      sel: cssPath(el), tag: el.localName, snippet: words(el), section: headingFor(el), label: labelFor(el),
      fx: r.width ? (x - r.left) / r.width : 0, fy: r.height ? (y - r.top) / r.height : 0,
      px: x / innerWidth, py: y + scrollY, anchor: 'element'
    };
  };

  const sections = () => {
    const seen = new Set(), out = [];
    for (const el of document.querySelectorAll('h1,h2,h3,section[id],article[id],main,header,footer,[role=region]')) {
      if (seen.has(el)) continue;
      seen.add(el);
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      out.push({ sel: cssPath(el), label: labelFor(el), tag: el.localName });
      if (out.length >= 40) break;
    }
    return out;
  };

  const applyMode = () => {
    let st = document.getElementById('ssr-style');
    if (!st) { st = document.createElement('style'); st.id = 'ssr-style'; document.documentElement.append(st); }
    st.textContent = mode === 'note' ? '*{cursor:crosshair!important}iframe,embed,object{pointer-events:none!important}' : '';
  };

  const report = () => {
    post({
      type: 'pins',
      scrollX, scrollY,
      width: innerWidth,
      height: innerHeight,
      pins: notes.map(n => ({ id: n.id, ...spot(n) })),
      hover: mode === 'note' && hover?.isConnected ? (() => { const r = hover.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, label: labelFor(hover) }; })() : null
    });
  };

  addEventListener('message', async e => {
    if (e.source !== parent || !e.data || e.data.ssr !== 1) return;
    const m = e.data;
    if (m.op === 'hello') { notes = m.notes || []; mode = m.mode || mode; applyMode(); post({ type: 'ready', title: document.title || '', sections: sections() }); report(); }
    if (m.op === 'notes') { notes = m.notes || []; found.clear(); report(); }
    if (m.op === 'mode') { mode = m.mode; hover = null; applyMode(); report(); }
    if (m.op === 'placeAt') {
      const el = m.sel ? (() => { try { return document.querySelector(m.sel); } catch { return null; } })() : elAt(m.x, m.y);
      if (!el) { post({ type: 'placed', id: m.id, error: 'That part of the page is not available.' }); return; }
      const r = el.getBoundingClientRect();
      const x = m.sel ? r.left + r.width / 2 : m.x, y = m.sel ? r.top + Math.min(18, r.height / 2) : m.y;
      post({ type: 'placed', id: m.id, ...describe(el, x, y) });
    }
    if (m.op === 'reveal') {
      const n = m.note, loc = n.anchor === 'element' ? locate(n) : { el: null };
      if (loc.el) loc.el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      const s = spot(n);
      if (!s.hidden && (s.y < 60 || s.y > innerHeight - 60 || s.x < 0 || s.x > innerWidth)) scrollBy({ top: s.y - innerHeight / 2, behavior: 'instant' });
      post({ type: 'revealed', id: m.id, hidden: !!spot(n).hidden, lost: !!s.lost });
    }
    if (m.op === 'sections') post({ type: 'sections', id: m.id, sections: sections() });
    if (m.op === 'capture') {
      try { post({ type: 'captured', id: m.id, shot: await captureDom(m.note, m.shot) }); }
      catch (err) { post({ type: 'captured', id: m.id, error: err.message || 'Capture failed' }); }
    }
    if (m.op === 'engine') engine = m.source;
  });

  addEventListener('click', e => {
    const a = e.target.closest?.('a[href],area[href]');
    if (!a || e.defaultPrevented || mode === 'note') return;
    const raw = a.getAttribute('href').trim();
    if (/^(javascript|mailto|tel|sms):/i.test(raw)) { if (!/^j/i.test(raw)) e.preventDefault(); return; }
    e.preventDefault();
    if (raw.startsWith('#')) {
      let id = raw.slice(1); try { id = decodeURIComponent(id); } catch {}
      const t = id && (document.getElementById(id) || document.getElementsByName(id)[0]);
      t ? t.scrollIntoView() : (!id || id === 'top') && scrollTo({ top: 0 });
      return;
    }
    post({ type: 'link', href: a.href, raw });
  });
  addEventListener('submit', e => { if (!e.defaultPrevented) { e.preventDefault(); post({ type: 'form' }); } }, true);

  const eat = e => { if (mode === 'note') { e.preventDefault(); e.stopImmediatePropagation(); } };
  for (const t of ['click', 'dblclick', 'auxclick', 'mousedown', 'mouseup', 'submit', 'contextmenu']) addEventListener(t, eat, true);
  addEventListener('pointerdown', e => { if (mode === 'note') { e.stopImmediatePropagation(); down = e.button ? null : [e.clientX, e.clientY, e.pointerType]; } }, true);
  addEventListener('pointercancel', () => down = null, true);
  addEventListener('pointerup', e => {
    if (mode !== 'note') return;
    e.stopImmediatePropagation();
    if (e.pointerType === 'touch') e.preventDefault();
    if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 8) {
      const el = elAt(e.clientX, e.clientY);
      post({ type: 'place', x: e.clientX, y: e.clientY, ...describe(el, e.clientX, e.clientY) });
    }
    down = null;
  }, true);
  addEventListener('touchend', e => { if (mode === 'note' && down) e.preventDefault(); }, { capture: true, passive: false });
  addEventListener('pointermove', e => { if (mode === 'note' && e.pointerType !== 'touch') { hover = elAt(e.clientX, e.clientY); report(); } }, { capture: true, passive: true });
  addEventListener('pointerleave', () => { hover = null; report(); });
  addEventListener('pointerdown', () => { if (mode === 'browse') post({ type: 'browseDown' }); });
  addEventListener('keydown', e => post({ type: 'key', key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, tag: e.target?.tagName, editable: !!e.target?.closest?.('input,textarea,select,[contenteditable]') }));
  addEventListener('scroll', report, true);
  addEventListener('resize', report);
  new MutationObserver(() => { found.clear(); report(); }).observe(document.documentElement, { childList: true, subtree: true, attributes: true });

  const loadEngine = async () => {
    if (window.modernScreenshot) return window.modernScreenshot;
    if (engine) {
      await new Promise((ok, bad) => {
        const s = document.createElement('script');
        s.textContent = engine;
        s.onload = ok; s.onerror = bad;
        document.documentElement.append(s);
        if (window.modernScreenshot) ok();
      });
      if (window.modernScreenshot) return window.modernScreenshot;
    }
    throw Error('The screenshot tool could not load.');
  };

  const captureDom = async (n, shotScale) => {
    const lib = await loadEngine(), root = document.documentElement;
    const loc = locate(n); const el = loc.el;
    await Promise.race([document.fonts?.ready, new Promise(r => setTimeout(r, 4000))]);
    let s = spot({ ...n });
    if (s.hidden && el) { el.scrollIntoView({ block: 'center', behavior: 'instant' }); s = spot(n); }
    if (s.hidden) throw Error('That part of the page is hidden right now. Open it in Browse mode, then try again.');
    const W = root.clientWidth, sy = scrollY, vh = innerHeight, docH = Math.max(root.scrollHeight, document.body.scrollHeight);
    const css = e => getComputedStyle(e);
    const cropFor = (node, y) => {
      const MAX = Math.max(760, Math.min(1100, vh * 1.1)), MIN = 300;
      let best = null;
      for (let e = node; e && e !== document.body && e !== root; e = e.parentElement) {
        const r = e.getBoundingClientRect(); if (r.width < W * .6 && !e.matches('section,header,footer,article')) continue;
        if (r.height < 40) continue;
        if (r.height <= MAX) { best = r; if (e.matches('section,footer,[role=region]') && r.height >= MIN) break; }
        else { if (!best) { const t = r.top + sy, b = r.bottom + sy, top = Math.max(t, Math.min(b - MAX, y - MAX / 2)); return { y: Math.max(0, Math.min(top, Math.max(0, docH - MAX))), h: Math.min(MAX, docH) }; } break; }
      }
      let top = best ? best.top + sy : y - 350, H = best ? best.height : 700;
      if (H < MIN) { top -= (420 - H) / 2; H = 420; }
      H = Math.min(H, docH); top = Math.max(0, Math.min(top, docH - H));
      if (y < top + 24) { const d = Math.min(top, top + 24 - y); top -= d; H += d; }
      if (y > top + H - 24) H = Math.min(docH - top, y - top + 24);
      return { y: Math.floor(top), h: Math.ceil(H) };
    };
    let float = null, inner = false;
    for (let e = el; e && e !== root; e = e.parentElement) {
      const c = css(e); if (/fixed|sticky/.test(c.position)) float = e;
      if (e !== document.body && (e.scrollTop || e.scrollLeft)) inner = true;
    }
    let shift = 0;
    if (float) {
      if (css(float).position === 'fixed') shift = sy;
      else { const a = float.getBoundingClientRect().top, was = float.style.cssText; float.style.setProperty('position', 'static', 'important'); const b = float.getBoundingClientRect().top; float.style.cssText = was; shift = a - b; if (Math.abs(shift) < 1) float = null; }
    }
    const crop = float ? (() => { const H = Math.min(vh, 640), y = Math.max(sy, Math.min(sy + vh - H, s.y + sy - H / 2)); return { y: Math.floor(y), h: Math.ceil(Math.min(H, docH - y)) }; })() : cropFor(el, s.y + sy);
    const pics = [...document.images].filter(i => { const r = i.getBoundingClientRect(); return !i.complete && r.bottom + sy > crop.y && r.top + sy < crop.y + crop.h; });
    if (pics.length) await Promise.race([Promise.all(pics.map(i => i.decode().catch(() => {}))), new Promise(r => setTimeout(r, 3000))]);
    const far = new Map(), top = crop.y - sy - 300, bot = crop.y - sy + crop.h + 300;
    const isFar = e => {
      if (far.has(e)) return far.get(e);
      let f = false;
      if (e.nodeType === 1 && e !== root && e !== document.body && el && !e.contains(el)) {
        const r = e.getBoundingClientRect(), c = css(e);
        if (r.width && !/inline$|contents|table/.test(c.display) && e.scrollHeight <= r.height + 40) {
          if (r.top > bot) f = true;
          else if (r.bottom < top) f = /flex|grid|flow-root/.test(c.display) || c.overflowY !== 'visible' || (parseFloat(c.paddingTop) > 0 && parseFloat(c.paddingBottom) > 0);
        }
      }
      far.set(e, f); return f;
    };
    let failed = 0;
    const near = new Set(), away = new Set();
    for (const i of document.images) { const b = i.getBoundingClientRect(); (b.bottom > top && b.top < bot ? near : away).add(i.currentSrc || i.src); }
    const GRAY = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    const grab = async url => {
      if (/^(data|blob):/.test(url)) return false;
      if (away.has(url) && !near.has(url)) return GRAY;
      for (const cache of ['default', 'reload']) try {
        const r = await fetch(url, { cache, signal: AbortSignal.timeout(8000) }); if (!r.ok) continue;
        const b = await r.blob(); return await new Promise((ok, bad) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = bad; f.readAsDataURL(b); });
      } catch {}
      failed++; return GRAY;
    };
    const bg = [css(document.body).backgroundColor, css(root).backgroundColor].find(c => !/^(transparent|rgba\(.*, 0\))$/.test(c)) || '#ffffff';
    if (float) float.setAttribute('data-ssr-float', '');
    let canvas;
    try {
      canvas = await lib.domToCanvas(root, {
        width: W, height: crop.h, scale: shotScale, backgroundColor: bg, timeout: 9000, fetchFn: grab,
        style: { height: docH + 'px', maxHeight: 'none', overflow: 'visible', transform: `translate(0px, ${-(crop.y - (inner ? sy : 0))}px)`, transformOrigin: '0 0', scrollBehavior: 'auto' },
        features: { restoreScrollPosition: inner, copyScrollbar: false },
        filter(x) {
          if (x.nodeType === 1) {
            if (/^(head|script|style|link|noscript|template)$/i.test(x.localName)) return false;
            if (x.id === 'ssr-style') return false;
            if (x !== float && css(x).position === 'fixed') { const r = x.getBoundingClientRect(); if (float || crop.y > 60 || r.top > 60 || r.height > vh * .5) return false; }
          }
          return !(x.parentElement && isFar(x.parentElement));
        },
        onCloneEachNode(c) { if (float && c.nodeType === 1 && c.hasAttribute('data-ssr-float')) { if (c.style.position === 'fixed') c.style.marginTop = (parseFloat(c.style.marginTop) || 0) + shift + 'px'; else { c.style.position = 'relative'; c.style.inset = 'auto'; c.style.top = shift + 'px'; } } }
      });
    } finally { float?.removeAttribute('data-ssr-float'); }
    s = spot(n);
    const r = s.box, y0 = crop.y - scrollY;
    return { dataUrl: canvas.toDataURL('image/png'), k: shotScale, x: s.x, y: s.y - y0, box: r && r.h < crop.h * .92 && r.w < W * .97 ? { x: r.x, y: r.y - y0, w: r.w, h: r.h } : null, failed };
  };

  post({ type: 'boot' });
  applyMode();
})();
