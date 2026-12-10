// Connections export (merged in from the former "LinkedIn Connections Exporter" extension).
// Loaded on LinkedIn pages but idle until the popup's Start export, on your own Connections page.
// Scrolls / clicks "Show more results" until the whole list is loaded, harvesting each connection card as it
// appears, then sends them to Network Builder (or downloads a CSV when it isn't paired or running).
(() => {
  'use strict';
  if (window.__liConnectionsExporterLoaded) return;
  window.__liConnectionsExporterLoaded = true;

  const L = globalThis.LIExport;

  // ---- Tunables -----------------------------------------------------------
  const FIRST_CARDS_TIMEOUT_MS = 20000; // wait for initial list to render
  const GROWTH_TIMEOUT_MS = 10000; // wait per page for new cards
  const MAX_NO_GROWTH_ATTEMPTS = 6; // consecutive attempts with no new cards
  const PERSIST_INTERVAL_MS = 2000;
  const HEARTBEAT_INTERVAL_MS = 3000;
  const STALL_PAUSE_SECONDS = 60; // "Pause & retry" length when loading stalls
  const PACE_STEP_MS = 1500; // extra delay between loads added after each stall (taper off)
  const MAX_PACE_MS = 8000;
  const KNOWN_RUN = 20; // "Get new connections" stops after this many people in a row already in Network Builder

  // Text on buttons/lines that is UI chrome, not a person's title.
  const NOISE_LINE =
    /^[\u00B7\u2022\s]*(message|more|more actions|remove connection|follow|following|connect|pending|send|\d+(st|nd|rd|th)\+?|(1st|2nd|3rd\+?)( degree connection)?|degree connection|status is .*|verified|open to work|hiring|premium|view .*profile.*|connected.*|)$/i;

  class ExportError extends Error {
    constructor(code, message, details) {
      super(message);
      this.code = code;
      this.details = details || {};
    }
  }

  let running = false;
  let cancelRequested = false;
  let userDecision = null; // 'wait' | 'finish', set from the popup or the in-page prompt
  const collected = new Map(); // profileUrl -> row
  let state = {};
  let lastPersist = 0;
  let lastHeartbeat = 0;

  // ---- Messaging ----------------------------------------------------------
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'liexport:ping') {
      sendResponse({ ok: true, running, onConnectionsPage: /\/mynetwork\/invite-connect\/connections/.test(location.pathname) });
    } else if (msg.type === 'liexport:start') {
      if (running) {
        sendResponse({ ok: false, error: 'An export is already running in this tab.' });
      } else {
        run({ mode: msg.mode === 'new' ? 'new' : 'full' });
        sendResponse({ ok: true });
      }
    } else if (msg.type === 'liexport:stop') {
      cancelRequested = true;
      sendResponse({ ok: true });
    } else if (msg.type === 'liexport:decision') {
      if (!running) {
        sendResponse({ ok: false, error: 'No export is running in this tab.' });
      } else {
        userDecision = msg.action === 'finish' ? 'finish' : 'wait';
        sendResponse({ ok: true });
      }
    }
  });

  // Stop from the popup reaches every LinkedIn tab this way, whichever one is running the export
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.liexportStop && running) cancelRequested = true;
    });
  } catch (e) {
    /* extension was reloaded: this copy is orphaned */
  }

  window.addEventListener('pagehide', () => {
    if (!running) return;
    // Best effort: the write may not finish before the page unloads; the
    // popup also detects a stale heartbeat and reports it.
    setState({
      status: 'error',
      errorCode: 'PAGE_UNLOADED',
      error:
        'The LinkedIn tab was closed, reloaded or navigated away while the export was running. ' +
        `${collected.size} connections were collected before it stopped \u2014 click the Network Builder icon to send or download them, then start again.`,
    }, true);
  });

  // ---- State persistence (read by the popup) ------------------------------
  function rowsArray() {
    return Array.from(collected.values());
  }

  function setState(patch, forcePersist = false) {
    state = { ...state, ...patch, collected: collected.size, heartbeat: Date.now() };
    const now = Date.now();
    if (forcePersist || now - lastPersist > PERSIST_INTERVAL_MS) {
      lastPersist = now;
      lastHeartbeat = now;
      return chrome.storage.local.set({ liexportState: state, liexportRows: rowsArray() }).catch(() => {});
    }
    if (now - lastHeartbeat > HEARTBEAT_INTERVAL_MS) {
      lastHeartbeat = now;
      return chrome.storage.local.set({ liexportState: state }).catch(() => {});
    }
    return Promise.resolve();
  }

  function addWarning(w) {
    const warnings = state.warnings || [];
    if (!warnings.includes(w)) setState({ warnings: [...warnings, w] }, true);
  }

  // ---- Utilities ----------------------------------------------------------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function clean(s) {
    return (s || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  }

  function lines(el) {
    const text = (el && (el.innerText || el.textContent)) || '';
    return text.split(/\n+/).map(clean).filter(Boolean);
  }

  function isVisible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  }

  function checkCancelled() {
    if (cancelRequested) throw new ExportError('CANCELLED', 'Export stopped by you.');
  }

  function checkStillOnPage() {
    const path = location.pathname;
    if (/\/(checkpoint|login|authwall|uas\/login)/.test(path)) {
      throw new ExportError(
        'LOGGED_OUT',
        'LinkedIn redirected to a login / security checkpoint page. Complete the check in this tab, ' +
          'go back to the connections page, and start the export again.'
      );
    }
    if (!/\/mynetwork\/invite-connect\/connections/.test(path)) {
      throw new ExportError(
        'NAVIGATED_AWAY',
        `The tab navigated away from the connections page (now at ${path}). ` +
          'Return to https://www.linkedin.com/mynetwork/invite-connect/connections/ and start again.'
      );
    }
  }

  function detectRateLimitOrErrorBanner() {
    const body = clean(document.body ? document.body.innerText.slice(0, 20000) : '');
    if (/too many requests|you('|\u2019)ve reached the (weekly|commercial) .*limit|unusual activity/i.test(body)) {
      return 'LinkedIn is showing a rate-limit / unusual-activity message.';
    }
    if (/something went wrong\.? (please )?(try again|reload)/i.test(body)) {
      return 'LinkedIn is showing a "Something went wrong" message.';
    }
    return null;
  }

  // ---- DOM discovery ------------------------------------------------------
  function listRoot() {
    return document.querySelector('main') || document.body;
  }

  /**
   * Walk up from a profile link to the element that represents one
   * connection "card": the nearest ancestor that contains "Connected ..."
   * text and links to exactly one person.
   */
  function findCardContainer(anchor, root) {
    const slug = L.normalizeProfileUrl(anchor.href);
    let el = anchor.parentElement;
    for (let depth = 0; el && depth < 15; depth++, el = el.parentElement) {
      if (/Connected/.test(el.textContent || '')) {
        const urls = new Set();
        for (const a of el.querySelectorAll('a[href*="/in/"]')) {
          const u = L.normalizeProfileUrl(a.href);
          if (u) urls.add(u);
          if (urls.size > 1) break;
        }
        return urls.size === 1 && urls.has(slug) ? el : null;
      }
      if (el === root) break;
    }
    return null;
  }

  function extractName(card, anchors) {
    // 1. Known (legacy) LinkedIn class names
    const known = card.querySelector('.mn-connection-card__name, [class*="connection-card__name"]');
    if (known && clean(known.innerText || known.textContent)) return clean(known.innerText || known.textContent);

    // 2. First line of a profile link's text (the name link)
    for (const a of anchors) {
      const first = lines(a)[0];
      if (first && !NOISE_LINE.test(first) && first.length < 120) return first;
    }
    // 3. aria-label such as "View Jane Doe\u2019s profile"
    for (const a of anchors) {
      const label = clean(a.getAttribute('aria-label'));
      const m = label.match(/^View (.+?)[\u2019']s? profile/i);
      if (m) return m[1];
    }
    // 4. Profile photo alt text
    const img = card.querySelector('img[alt]');
    if (img) {
      const alt = clean(img.alt).replace(/^(photo of|profile (photo|picture) of)\s+/i, '').replace(/[\u2019']s? profile (photo|picture)$/i, '');
      if (alt && !/^(profile|photo|image)$/i.test(alt)) return alt;
    }
    return '';
  }

  function extractTitle(card, name) {
    const known = card.querySelector('.mn-connection-card__occupation, [class*="connection-card__occupation"]');
    if (known && clean(known.innerText || known.textContent)) return clean(known.innerText || known.textContent);

    const candidates = lines(card).filter(
      (l) => l !== name && !l.startsWith(name + ' ') && !NOISE_LINE.test(l) && !/^(he|she|they)\/\w+$/i.test(l)
    );
    return candidates[0] || '';
  }

  function extractConnectedText(card) {
    const known = card.querySelector('.time-badge, time');
    if (known && /connected/i.test(known.textContent || '')) return clean(known.textContent);
    // Smallest element whose own text starts with "Connected" (avoids gluing
    // on neighbouring inline text such as a "Message" button label).
    let best = null;
    for (const el of card.querySelectorAll('*')) {
      const t = clean(el.textContent);
      if (/^Connected\b/.test(t) && (!best || t.length < best.length)) best = t;
    }
    if (best && best.length < 60) return best;
    const line = lines(card).find((l) => /^connected\b/i.test(l));
    if (line) return line;
    const m = clean(card.textContent).match(/Connected (on [A-Za-z]+\.? \d{1,2},? \d{4}|[^\u00B7\u2022|]{1,30}?ago|today|yesterday)/i);
    return m ? clean(m[0]) : '';
  }

  /** Read all currently-rendered cards into `collected`. Returns stats for diagnostics. */
  function harvest() {
    const root = listRoot();
    const anchors = root.querySelectorAll('a[href*="/in/"]');
    const groups = new Map(); // url -> { card, anchors[] }
    let profileLinks = 0;

    for (const a of anchors) {
      const url = L.normalizeProfileUrl(a.href);
      if (!url) continue;
      profileLinks++;
      const existing = collected.get(url);
      if (existing && existing.name && existing.connectedText) continue; // already complete
      let g = groups.get(url);
      if (!g) {
        const card = findCardContainer(a, root);
        if (!card) continue;
        g = { card, anchors: [] };
        groups.set(url, g);
      }
      g.anchors.push(a);
    }

    for (const [url, { card, anchors: as }] of groups) {
      const name = extractName(card, as);
      const title = extractTitle(card, name);
      const connectedText = extractConnectedText(card);
      const parsed = L.parseConnectedDate(connectedText);
      const prev = collected.get(url) || {};
      collected.set(url, {
        name: name || prev.name || '',
        title: title || prev.title || '',
        connectedText: connectedText || prev.connectedText || '',
        connectedDate: (parsed && parsed.iso) || prev.connectedDate || '',
        connectedDateApproximate: parsed ? parsed.approximate : prev.connectedDateApproximate || false,
        profileUrl: url,
      });
      if (!state.sampleCardHtml) state.sampleCardHtml = card.outerHTML.slice(0, 4000);
    }
    return { profileLinks, cardsThisPass: groups.size };
  }

  function readExpectedTotal() {
    const root = listRoot();
    const re = /^([\d.,\s]+)\s+connections?$/i;
    for (const el of root.querySelectorAll('h1, h2, h3, header, p, span, div')) {
      if (el.children.length > 3) continue;
      const t = clean(el.textContent);
      if (t.length > 40) continue;
      const m = t.match(re);
      if (m) {
        const n = parseInt(m[1].replace(/[^\d]/g, ''), 10);
        if (n > 0) return n;
      }
    }
    return null;
  }

  // Matches "Show more results", "Load more", "Load more connections", "See more", "View more people", etc.
  const LOAD_MORE_LABEL = /^(show|load|see|view)\s+(\d+\s+)?more(\s+[a-z]+){0,2}$/i;
  const CLICKABLE = 'button, [role="button"], a[role="button"]';

  function buttonLabel(b) {
    return clean(b.innerText || b.textContent) || clean(b.getAttribute('aria-label')) || clean(b.getAttribute('title'));
  }

  function findLoadMoreButton() {
    // Prefer buttons inside the list area; take the last one (the one below the list).
    for (const scope of [listRoot(), document]) {
      const matches = Array.from(scope.querySelectorAll(CLICKABLE)).filter((b) => {
        const labels = [clean(b.innerText || b.textContent), clean(b.getAttribute('aria-label'))];
        return (
          labels.some((t) => t && t.length < 50 && LOAD_MORE_LABEL.test(t)) &&
          !b.disabled &&
          b.getAttribute('aria-disabled') !== 'true' &&
          isVisible(b)
        );
      });
      if (matches.length) return matches[matches.length - 1];
    }
    return null;
  }

  /** For diagnostics: labels of clickable things near the bottom of the list. */
  function bottomButtonLabels() {
    const all = Array.from(listRoot().querySelectorAll(CLICKABLE)).filter(isVisible);
    return all.slice(-8).map(buttonLabel).filter(Boolean);
  }

  function getScrollParent(el) {
    for (let p = el && el.parentElement; p && p !== document.body; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight + 10) return p;
    }
    return document.scrollingElement || document.documentElement;
  }

  function lastCardElement() {
    const anchors = listRoot().querySelectorAll('a[href*="/in/"]');
    return anchors.length ? anchors[anchors.length - 1] : null;
  }

  function loadMore(nudge) {
    const btn = findLoadMoreButton();
    if (btn) {
      btn.scrollIntoView({ block: 'center' });
      btn.click();
      return 'clicked "' + buttonLabel(btn) + '"';
    }
    const last = lastCardElement();
    const scroller = getScrollParent(last);
    if (nudge) {
      // Scrolling up a bit and back down re-triggers lazy-load observers.
      scroller.scrollTop = Math.max(0, scroller.scrollTop - 1500);
    }
    setTimeout(() => {
      if (last) last.scrollIntoView({ block: 'end' });
      scroller.scrollTop = scroller.scrollHeight;
      window.scrollTo(0, document.body.scrollHeight);
    }, nudge ? 400 : 0);
    return 'scrolled';
  }

  async function waitFor(predicate, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      checkCancelled();
      if (predicate()) return true;
      await sleep(500);
      setState({});
    }
    return predicate();
  }

  // ---- Stall prompt (in-page banner; the popup shows the same choice) -------
  const BANNER_ID = 'liexport-stall-banner';

  function showBanner(text, buttons) {
    let el = document.getElementById(BANNER_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = BANNER_ID;
      el.style.cssText =
        'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;max-width:520px;' +
        'background:#fff;color:#1d2226;border:2px solid #0a66c2;border-radius:10px;padding:14px 16px;' +
        'box-shadow:0 6px 24px rgba(0,0,0,.25);font:14px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;';
      document.body.appendChild(el);
    }
    el.replaceChildren();
    const title = document.createElement('div');
    title.style.cssText = 'font-weight:600;margin-bottom:4px';
    title.textContent = 'Network Builder: exporting connections';
    const p = document.createElement('div');
    p.textContent = text;
    el.append(title, p);
    if (buttons.length) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:8px;margin-top:10px';
      buttons.forEach(([label, action, primary]) => {
        const b = document.createElement('button');
        b.textContent = label;
        b.style.cssText =
          'font:inherit;font-weight:600;padding:6px 14px;border-radius:16px;cursor:pointer;border:1px solid #0a66c2;' +
          (primary ? 'background:#0a66c2;color:#fff' : 'background:#fff;color:#0a66c2');
        b.addEventListener('click', () => (userDecision = action));
        row.appendChild(b);
      });
      el.appendChild(row);
    }
  }

  function hideBanner() {
    const el = document.getElementById(BANNER_ID);
    if (el) el.remove();
  }

  /**
   * Loading has stalled before the end. Ask the user whether to pause 60s and
   * retry, or stop and download what we have. Returns 'retry' or 'finish'.
   */
  async function promptStalled(expectedTotal) {
    const progress = expectedTotal
      ? `${collected.size.toLocaleString()} of ${expectedTotal.toLocaleString()}`
      : collected.size.toLocaleString();
    const question =
      `Loading has stalled at ${progress} connections. LinkedIn often slows down or stops loading ` +
      'around 1,900 connections. Pause for 60 seconds and try again, or stop and keep what has been collected so far?';

    userDecision = null;
    setState({ decision: 'prompt', phase: question }, true);
    showBanner(question, [
      ['Pause 60s & retry', 'wait', true],
      ['Stop and keep what\u2019s collected', 'finish', false],
    ]);
    while (!userDecision) {
      checkCancelled();
      await sleep(500);
      setState({});
    }
    let action = userDecision;
    userDecision = null;

    if (action === 'wait') {
      for (let s = STALL_PAUSE_SECONDS; s > 0 && action === 'wait'; s--) {
        checkCancelled();
        const msg = `Paused to let LinkedIn catch up — retrying in ${s}s (${collected.size.toLocaleString()} collected so far).`;
        setState({ decision: 'countdown', phase: msg });
        showBanner(msg, [['Stop now and keep what\u2019s collected', 'finish', false]]);
        await sleep(1000);
        if (userDecision === 'finish') action = 'finish';
      }
      userDecision = null;
    }
    hideBanner();
    setState({ decision: null, phase: action === 'finish' ? 'Finishing…' : 'Retrying…' }, true);
    return action === 'finish' ? 'finish' : 'retry';
  }

  // LinkedIn's header count often includes a few deactivated/hidden members, so allow a small gap.
  function toleranceFor(expectedTotal) {
    return expectedTotal ? Math.max(3, Math.ceil(expectedTotal * 0.01)) : 0;
  }

  /** True when a stall is just the natural end of the list (nothing to retry). */
  function looksComplete(expectedTotal) {
    if (detectRateLimitOrErrorBanner() || findLoadMoreButton()) return false;
    return !expectedTotal || collected.size >= expectedTotal - toleranceFor(expectedTotal);
  }

  async function waitWhileHidden() {
    if (!document.hidden) return;
    const prevPhase = state.phase;
    setState({ phase: 'Paused \u2014 Chrome slows down background tabs. Switch back to the LinkedIn tab to continue.' }, true);
    while (document.hidden) {
      checkCancelled();
      await sleep(1000);
      setState({});
    }
    setState({ phase: prevPhase }, true);
  }

  // ---- Post-run quality checks --------------------------------------------
  function qualityWarnings(rows) {
    const warnings = [];
    if (!rows.length) return warnings;
    const pct = (n) => Math.round((n / rows.length) * 100);
    const noName = rows.filter((r) => !r.name).length;
    const noDate = rows.filter((r) => !r.connectedText).length;
    const unparsedDate = rows.filter((r) => r.connectedText && !r.connectedDate).length;
    const noTitle = rows.filter((r) => !r.title).length;
    if (noName / rows.length > 0.05)
      warnings.push(`${pct(noName)}% of rows have no name \u2014 LinkedIn's HTML for the name may have changed.`);
    if (noDate / rows.length > 0.05)
      warnings.push(`${pct(noDate)}% of rows have no connection date \u2014 LinkedIn's HTML for the "Connected \u2026" text may have changed.`);
    if (unparsedDate / rows.length > 0.05)
      warnings.push(
        `${pct(unparsedDate)}% of connection dates couldn't be converted to a date (raw text is still in the "Connected (as shown)" column). ` +
          `Example: "${rows.find((r) => r.connectedText && !r.connectedDate).connectedText}".`
      );
    if (noTitle / rows.length > 0.3)
      warnings.push(`${pct(noTitle)}% of rows have no title \u2014 LinkedIn's HTML for the headline may have changed.`);
    if (rows.some((r) => r.connectedDateApproximate))
      warnings.push('Some dates were shown as relative ("3 weeks ago") and are approximate.');
    return warnings;
  }

  /** Send to Network Builder; if that isn't possible, download the CSV instead so nothing is lost. */
  async function deliver(rows, partial) {
    setState({ phase: 'Sending to Network Builder…' }, true);
    const r = await L.sendToNetworkBuilder(rows, (i, n) => setState({ phase: `Sending to Network Builder… ${i.toLocaleString()} / ${n.toLocaleString()}` }));
    if (r.imported) return r;
    downloadCsv(rows, partial);
    return { ...r, downloaded: true };
  }

  function downloadCsv(rows, partial) {
    const csv = L.toCsv(rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `linkedin-connections-${L.toIsoDate(new Date())}${partial ? '-PARTIAL' : ''}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // ---- Main --------------------------------------------------------------
  /** LinkedIn's Sort by (the list must be newest first for "Get new connections"); '' if not shown */
  function readSort() {
    const m = clean((listRoot().innerText || '').slice(0, 5000)).match(/Sort by:?\s*(Recently added|First name|Last name)/i);
    return m ? m[1] : '';
  }

  /** "Get new connections": the people Network Builder already has (slugs), or null (→ a full export) if it can't say */
  async function loadKnown() {
    let r;
    try {
      r = await chrome.runtime.sendMessage({ type: 'knownConnections' });
    } catch (e) {
      r = { ok: false, message: (e && e.message) || String(e) };
    }
    if (!r || !r.ok) {
      // not paired / app not running (e.g. first-time setup): read the whole list instead, which is always correct
      addWarning(`Couldn't ask Network Builder who you already have (${(r && r.message) || 'no answer'}), so this read your whole list.`);
      return null;
    }
    return new Set(r.data.slugs || []);
  }

  async function run({ mode = 'full' } = {}) {
    running = true;
    cancelRequested = false;
    collected.clear();
    userDecision = null;
    state = { status: 'running', phase: 'Starting\u2026', startedAt: Date.now(), warnings: [], error: null, errorCode: null, expectedTotal: null, decision: null, delivery: null, mode, newFound: null };
    await setState({}, true);
    let known = null; // Set of slugs, in "new" mode
    let knownEnd = -1;

    try {
      checkStillOnPage();
      if (mode === 'new') {
        setState({ phase: 'Asking Network Builder who you already have\u2026' }, true);
        known = await loadKnown();
        if (known && !known.size) known = null; // nobody yet: the whole list is new, same as a full export
      }

      // 1. Wait for the first cards to render.
      setState({ phase: 'Waiting for the connections list to load\u2026' }, true);
      let stats = { profileLinks: 0, cardsThisPass: 0 };
      const found = await waitFor(() => {
        stats = harvest();
        return collected.size > 0;
      }, FIRST_CARDS_TIMEOUT_MS);

      if (!found) {
        const banner = detectRateLimitOrErrorBanner();
        throw new ExportError(
          'NO_CARDS_FOUND',
          banner
            ? `${banner} No connections could be read. Wait a while, reload the page, and try again.`
            : 'Could not find any connection cards on the page. LinkedIn has probably changed its page structure ' +
                '(or the page is not in English \u2014 the exporter looks for the "Connected \u2026" label on each card). ' +
                `Diagnostics: ${stats.profileLinks} profile links found on the page, but none sat inside a card containing "Connected" text.`,
          { profileLinks: stats.profileLinks }
        );
      }

      const expectedTotal = readExpectedTotal();
      setState({ expectedTotal }, true);
      if (known) {
        const sort = readSort();
        if (sort && !/recently added/i.test(sort)) {
          throw new ExportError(
            'WRONG_SORT',
            `The list is sorted by ${sort}. "Get new connections" needs the newest first: set Sort by to "Recently added" and start again.`
          );
        }
      }
      const newCount = () => rowsArray().filter((r) => !known.has(L.profileSlug(r.profileUrl))).length;
      const reachedKnown = () => {
        if (!known) return false;
        knownEnd = L.knownRunEnd(rowsArray(), known, KNOWN_RUN);
        if (knownEnd < 0) return false;
        state.stoppedAtKnown = true;
        return true;
      };
      if (!expectedTotal) {
        addWarning(
          'Could not read the total connection count from the page header, so the exporter cannot verify it reached the end of the list.'
        );
      }

      // 2. Paginate.
      let noGrowth = 0;
      let lastAction = '';
      let paceMs = 0; // grows after each stall so we taper off instead of hammering LinkedIn
      let stalls = 0;
      while (true) {
        checkCancelled();
        checkStillOnPage();
        await waitWhileHidden();

        if (expectedTotal && collected.size >= expectedTotal) break;
        if (reachedKnown()) break;
        if (known) setState({ newFound: newCount() });

        if (paceMs) {
          setState({ phase: `Slowing down to avoid LinkedIn throttling (${(paceMs / 1000).toFixed(1)}s between loads)…` });
          await sleep(paceMs);
          checkCancelled();
        }

        const before = collected.size;
        lastAction = loadMore(noGrowth > 0);
        setState({
          phase:
            noGrowth === 0
              ? `Loading more connections (${lastAction})\u2026`
              : `No new connections yet \u2014 retrying (${noGrowth}/${MAX_NO_GROWTH_ATTEMPTS})\u2026`,
        });

        const grew = await waitFor(() => {
          harvest();
          return collected.size > before;
        }, GROWTH_TIMEOUT_MS + noGrowth * 3000);

        if (grew) {
          noGrowth = 0;
          // Let any remaining cards in this batch render before the next request.
          await sleep(600);
          harvest();
        } else if (document.hidden) {
          continue; // don't count throttled background-tab time as a failure
        } else {
          noGrowth++;
          if (noGrowth >= MAX_NO_GROWTH_ATTEMPTS) {
            if (looksComplete(expectedTotal)) break;
            const choice = await promptStalled(expectedTotal);
            if (choice === 'finish') {
              state.userStoppedAfterStall = true;
              break;
            }
            stalls++;
            noGrowth = 0;
            paceMs = Math.min(MAX_PACE_MS, stalls * PACE_STEP_MS);
            continue;
          }
        }
        setState({});
      }

      // 3. Decide whether we really reached the end.
      harvest();
      if (known) {
        reachedKnown();
        setState({ newFound: newCount() }, true);
      }
      // "new" mode: send only up to the run of known people (they're refreshed too; the rest are unchanged)
      const rows = state.stoppedAtKnown && knownEnd > 0 ? rowsArray().slice(0, knownEnd) : rowsArray();
      const warnings = [...(state.warnings || []), ...qualityWarnings(rows)];
      let status = 'done';
      let error = null;
      let errorCode = null;

      const banner = detectRateLimitOrErrorBanner();
      const moreBtn = findLoadMoreButton();
      const stillHasButton = !!moreBtn;
      const buttonHint = stillHasButton
        ? `The "${buttonLabel(moreBtn)}" button is still on the page but stopped loading new people (LinkedIn may be throttling requests). `
        : 'No new connections loaded after several scroll attempts, and no "Show more"-style button was recognised ' +
          `(buttons near the bottom of the page: ${bottomButtonLabels().map((t) => `"${t}"`).join(', ') || 'none'}). ` +
          'If one of those loads more connections, LinkedIn has renamed it — please report it. ';
      const tolerance = toleranceFor(expectedTotal);
      const byChoice = state.userStoppedAfterStall
        ? 'You chose to stop after loading stalled. '
        : '';

      if (state.stoppedAtKnown) {
        // reached people Network Builder already has: complete by design, not short of the header count
      } else if (expectedTotal && rows.length < expectedTotal - tolerance) {
        status = 'incomplete';
        errorCode = 'STOPPED_EARLY';
        error =
          byChoice +
          `Pagination stopped early: collected ${rows.length} of ${expectedTotal} connections ` +
          `(${Math.round((rows.length / expectedTotal) * 100)}%). ` +
          (banner ? banner + ' ' : buttonHint) +
          'What was collected has been saved (see below). Wait a few minutes and try again.';
      } else if (!expectedTotal && (stillHasButton || banner)) {
        status = 'incomplete';
        errorCode = 'STOPPED_EARLY';
        error =
          byChoice +
          `Stopped after ${rows.length} connections but the list may not be finished. ` +
          (banner || buttonHint.trim()) +
          ' What was collected has been saved (see below).';
      } else if (expectedTotal && rows.length < expectedTotal && !known) {
        warnings.push(
          `Collected ${rows.length} of ${expectedTotal} \u2014 the small difference is normal (LinkedIn's count includes deactivated or hidden members).`
        );
      }

      const delivery = await deliver(rows, status !== 'done');
      setState({ status, error, errorCode, warnings, delivery, phase: status === 'done' ? 'Finished.' : 'Stopped early.', finishedAt: Date.now() }, true);
    } catch (err) {
      const rows = rowsArray();
      if (err instanceof ExportError && err.code === 'CANCELLED') {
        setState({ status: 'cancelled', phase: 'Stopped.', error: `Stopped by you after ${rows.length} connections. Use "Send to Network Builder" or "Download CSV" to keep them.`, errorCode: 'CANCELLED' }, true);
      } else {
        const isKnown = err instanceof ExportError;
        setState({
          status: 'error',
          phase: 'Failed.',
          errorCode: isKnown ? err.code : 'UNEXPECTED',
          error:
            (isKnown ? err.message : `Unexpected error: ${err && err.message}. This usually means LinkedIn changed its page structure.`) +
            (rows.length ? ` ${rows.length} connections were collected before the failure and have been saved (see below).` : ''),
          errorStack: err && err.stack ? String(err.stack).slice(0, 2000) : null,
          errorDetails: (err && err.details) || null,
        }, true);
        if (rows.length) setState({ delivery: await deliver(rows, true) }, true);
      }
    } finally {
      hideBanner();
      running = false;
    }
  }
})();
