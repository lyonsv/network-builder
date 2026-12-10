/* Network Builder popup: pairing, connection status and the queue of profiles waiting to be sent. */
const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);

function flash(kind, text) {
  const d = document.createElement('div');
  d.className = `msg ${kind}`;
  d.textContent = text;
  $('flash').replaceChildren(d);
}

function ago(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (!isFinite(s)) return '';
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

async function render() {
  const st = await send({ type: 'status' });
  const pill = $('pill');
  const kind = st.status?.kind;
  if (!st.paired) {
    pill.className = 'pill warn';
    pill.textContent = 'Not paired';
  } else if (kind === 'ok') {
    pill.className = 'pill ok';
    pill.textContent = 'Connected';
  } else if (kind === 'offline') {
    pill.className = 'pill warn';
    pill.textContent = 'App not running';
  } else if (kind) {
    pill.className = 'pill err';
    pill.textContent = kind === 'unpaired' ? 'Pairing rejected' : 'Problem';
  } else {
    pill.className = 'pill';
    pill.textContent = '';
  }
  $('pairSec').hidden = st.paired;
  $('connSec').hidden = !st.paired;
  if (st.paired) {
    $('where').textContent = st.url.replace('http://', '');
    const m = document.createElement('div');
    m.className = `msg ${kind === 'ok' ? 'ok' : kind === 'offline' ? 'warn' : kind ? 'err' : 'warn'}`;
    m.textContent = kind === 'ok' ? `Connected to Network Builder${st.status?.at ? ` (checked ${ago(st.status.at)})` : ''}.` : st.status?.message || 'Not checked yet — click Test connection.';
    $('connMsg').replaceChildren(m);
  }

  const q = st.queue || [];
  const box = $('queue');
  if (!q.length) {
    box.innerHTML = '<div class="empty">Nothing waiting — everything you added has been delivered.</div>';
  } else {
    box.replaceChildren(
      ...q.map((x) => {
        const d = document.createElement('div');
        d.className = `q ${x.state}`;
        const t = document.createElement('div');
        t.className = 't';
        const b = document.createElement('b');
        b.textContent = `${x.name}${x.account ? ` → ${x.account}` : ''}`;
        const when = document.createElement('span');
        when.className = 'muted';
        when.textContent = ago(x.queuedAt);
        const rm = document.createElement('button');
        rm.className = 'link';
        rm.textContent = 'Remove';
        rm.title = 'Discard this saved profile';
        rm.onclick = async () => {
          await send({ type: 'remove', id: x.id });
          render();
        };
        t.append(b, when, rm);
        if (x.state === 'failed') {
          const re = document.createElement('button');
          re.className = 'link';
          re.textContent = 'Retry';
          re.onclick = async () => {
            await send({ type: 'retry', id: x.id });
            render();
          };
          t.append(re);
        }
        const e = document.createElement('div');
        e.className = 'e muted';
        e.textContent = x.state === 'failed' ? `Couldn’t add: ${x.error}` : x.error ? `Waiting: ${x.error}` : 'Waiting to send';
        d.append(t, e);
        return d;
      }),
    );
  }
  $('queueActions').hidden = !q.length;
}

$('pairBtn').onclick = async () => {
  const r = await send({ type: 'pair', code: $('code').value });
  if (r && r.ok) {
    flash(r.connected ? 'ok' : 'warn', r.message);
    $('code').value = '';
  } else flash('err', (r && r.message) || 'Pairing failed.');
  render();
};
$('testBtn').onclick = async () => {
  $('testBtn').disabled = true;
  const r = await send({ type: 'test' });
  $('testBtn').disabled = false;
  flash(r.ok ? 'ok' : r.kind === 'offline' ? 'warn' : 'err', r.ok ? 'Connected — Network Builder is running.' : r.message);
  render();
};
$('repairBtn').onclick = () => {
  $('pairSec').hidden = false;
  $('code').focus();
};
$('unpairBtn').onclick = async () => {
  await send({ type: 'unpair' });
  flash('warn', 'Unpaired. Saved profiles stay here until you pair again.');
  render();
};
$('retryAll').onclick = async () => {
  const r = await send({ type: 'retry' });
  if (r && typeof r.sent === 'number') {
    flash(r.sent ? 'ok' : 'warn', r.sent ? `Sent ${r.sent}.` : 'Still waiting — see the message on each item.');
  }
  render();
};

render();
send({ type: 'test' }).then(render);

/* ---------- Your connections: export from LinkedIn's Connections page (connections.js) ---------- */
const CONNECTIONS_URL = 'https://www.linkedin.com/mynetwork/invite-connect/connections/';
const STALL_MS = 45000; // no heartbeat for this long while "running" = the LinkedIn tab stopped (closed, reloaded…)
let cxTab = null;
let cxOnPage = false; // set at popup open: tab URL if Chrome shows it, else the page's own answer
let cxSending = false;

const isConnectionsPage = (url) => /^https:\/\/www\.linkedin\.com\/mynetwork\/invite-connect\/connections/.test(url || '');
const cxStored = () => chrome.storage.local.get(['liexportState', 'liexportRows']);
const show = (el, on) => (el.hidden = !on);
const n = (x) => Number(x || 0).toLocaleString();

function deliveryText(d, count) {
  if (!d) return '';
  if (d.imported) {
    return `Sent ${n(count)} connections to Network Builder: ${n(d.added)} new, ${n(d.updated)} already there` +
      `${d.total ? ` (${n(d.total)} in your network)` : ''}. ${d.added ? 'Their headlines are being read in the app now.' : ''}`;
  }
  return `Couldn’t send them to Network Builder: ${d.message}` + (d.downloaded ? ' A CSV was downloaded instead. Start Network Builder and click “Send to Network Builder”, or import the CSV with File → Import Connections CSV…' : '');
}

function renderConnections({ liexportState: s, liexportRows: rows }) {
  rows = rows || [];
  s = s || null;
  const stalled = s && s.status === 'running' && Date.now() - (s.heartbeat || 0) > STALL_MS;
  const running = s && s.status === 'running' && !stalled;
  const onPage = cxOnPage;
  show($('cxAway'), !onPage && !rows.length && !running);
  show($('cxMain'), onPage || rows.length > 0 || running);

  const count = s ? s.collected || rows.length : 0;
  $('cxCount').textContent =
    (s && s.mode === 'new' ? 'New connections: ' : s ? 'Full export: ' : '') +
    (s && s.mode === 'new' && s.newFound != null ? `${n(s.newFound)} new · ${n(count)} read` : n(count));
  $('cxTotal').textContent = s && s.expectedTotal && s.newFound == null ? ` / ${n(s.expectedTotal)}` : '';
  $('cxBar').style.width = s && s.expectedTotal && s.newFound == null ? Math.min(100, (count / s.expectedTotal) * 100) + '%' : running ? '100%' : '0';
  $('cxPhase').textContent = cxSending ? 'Sending to Network Builder…' : stalled ? 'Stopped responding.' : s ? s.phase || '' : onPage ? 'Ready.' : 'Open your Connections page to export again.';

  let err = null;
  if (stalled) {
    err = `The export stopped responding (no update for ${Math.round((Date.now() - s.heartbeat) / 1000)}s): the LinkedIn tab was probably closed, reloaded or navigated away. ${n(rows.length)} connections were saved here.`;
  } else if (s && s.error && s.status !== 'running') err = s.error;
  const d = s && s.delivery;
  if (d && !d.imported && !running) err = (err ? err + ' ' : '') + deliveryText(d, rows.length);
  $('cxError').textContent = err || '';
  show($('cxError'), !!err);

  let ok = d && d.imported && !running ? deliveryText(d, rows.length) : s && s.status === 'done' && !d ? `Done: ${n(rows.length)} connections.` : '';
  if (ok && s && s.stoppedAtKnown) ok = `Found ${n(s.newFound)} new connection${s.newFound === 1 ? '' : 's'} (stopped at people you already have). ` + ok;
  $('cxOk').textContent = ok;
  show($('cxOk'), !!ok);

  const warnings = (s && s.warnings) || [];
  $('cxWarnings').replaceChildren(...warnings.map((w) => Object.assign(document.createElement('li'), { textContent: w })));
  show($('cxWarnings'), warnings.length > 0);

  show($('cxStart'), !running);
  show($('cxFull'), !running && onPage);
  $('cxStart').textContent = 'Get new connections';
  $('cxStart').disabled = !onPage;
  $('cxFull').disabled = !onPage;
  show($('cxStop'), running);
  show($('cxSend'), rows.length > 0 && !running && !(d && d.imported));
  $('cxSend').disabled = cxSending;
  show($('cxDownload'), rows.length > 0 && !running);
  show($('cxHint'), running || (onPage && !s));
  show($('cxDiag'), !!s && (s.status === 'error' || s.status === 'incomplete' || stalled || warnings.length > 0));

  const decision = running ? s.decision : null;
  show($('cxDecision'), !!decision);
  show($('cxWait'), decision === 'prompt');
  $('cxFinish').textContent = decision === 'countdown' ? 'Stop now and keep what’s collected' : 'Stop and keep what’s collected';
  if (!onPage && !running && rows.length) {
    // offer the way back to the page for the next run
    $('cxStart').disabled = false;
    $('cxStart').textContent = 'Open my Connections page';
    $('cxStart').dataset.open = '1';
  } else delete $('cxStart').dataset.open;
}

const cxRefresh = async () => renderConnections(await cxStored());

async function exportTabId() {
  const { liexportTabId } = await chrome.storage.local.get('liexportTabId');
  return liexportTabId || (cxTab && cxTab.id);
}
async function toExportTab(message) {
  return chrome.tabs.sendMessage(await exportTabId(), message);
}
function cxError(text) {
  $('cxError').textContent = text;
  show($('cxError'), true);
}
/** is the LinkedIn tab's connections script there? (missing when the tab was open before the extension was updated) */
async function pingConnections() {
  try {
    const r = await chrome.tabs.sendMessage(cxTab.id, { type: 'liexport:ping' });
    return r && r.ok ? r : null;
  } catch {
    return null;
  }
}
async function ensureConnectionsScript() {
  if (!(await pingConnections())) throw new Error('the LinkedIn tab needs a reload after the extension was installed or updated: reload it, then try again');
}
async function openConnectionsPage() {
  if (cxTab && (await pingConnections())) await chrome.tabs.update(cxTab.id, { url: CONNECTIONS_URL }); // a LinkedIn tab
  else await chrome.tabs.create({ url: CONNECTIONS_URL });
  window.close();
}

$('cxOpen').onclick = openConnectionsPage;
const startExport = async (mode) => {
  $('cxStart').disabled = true;
  $('cxFull').disabled = true;
  try {
    await ensureConnectionsScript();
    const r = await chrome.tabs.sendMessage(cxTab.id, { type: 'liexport:start', mode });
    if (!r || !r.ok) throw new Error((r && r.error) || 'The page did not respond.');
    await chrome.storage.local.set({ liexportTabId: cxTab.id });
  } catch (e) {
    cxError(`Couldn’t start the export: ${e.message}.`);
    $('cxStart').disabled = false;
    $('cxFull').disabled = false;
  }
};
$('cxStart').onclick = () => ($('cxStart').dataset.open ? openConnectionsPage() : startExport('new'));
$('cxFull').onclick = () => startExport('full');
$('cxStop').onclick = async () => {
  $('cxStop').disabled = true;
  $('cxPhase').textContent = 'Stopping…';
  // every LinkedIn tab's export script listens for this key, so it reaches the run wherever it is
  await chrome.storage.local.set({ liexportStop: Date.now() });
  toExportTab({ type: 'liexport:stop' }).catch(() => {});
  setTimeout(async () => {
    const { liexportState: s, liexportRows: rows } = await cxStored();
    if (s && s.status === 'running') {
      // nothing answered (tab closed, or a copy left over from before an extension update): end it here
      const n0 = (rows || []).length;
      await chrome.storage.local.set({
        liexportState: { ...s, status: 'cancelled', phase: 'Stopped.', decision: null, errorCode: 'CANCELLED',
          error: `Stopped. ${n0.toLocaleString()} connections were kept: “Send to Network Builder” or “Download CSV” to use them.` },
      });
    }
    $('cxStop').disabled = false;
  }, 4000);
};
const decide = async (action) => {
  try {
    const r = await toExportTab({ type: 'liexport:decision', action });
    if (!r || !r.ok) throw new Error((r && r.error) || 'The page did not respond.');
  } catch (e) {
    cxError(`Couldn’t reach the LinkedIn tab (${e.message}). Use the buttons on the LinkedIn page instead.`);
  }
};
$('cxWait').onclick = () => decide('wait');
$('cxFinish').onclick = () => decide('finish');
$('cxSend').onclick = async () => {
  const { liexportState: s, liexportRows: rows } = await cxStored();
  if (!rows || !rows.length) return;
  cxSending = true;
  await cxRefresh();
  const r = await LIExport.sendToNetworkBuilder(rows);
  cxSending = false;
  await chrome.storage.local.set({ liexportState: { ...(s || {}), delivery: r } });
  await cxRefresh();
  render(); // connection pill
};
$('cxDownload').onclick = async () => {
  const { liexportState: s, liexportRows: rows } = await cxStored();
  if (!rows || !rows.length) return;
  const partial = !s || s.status !== 'done';
  const url = URL.createObjectURL(new Blob([LIExport.toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `linkedin-connections-${LIExport.toIsoDate(new Date())}${partial ? '-PARTIAL' : ''}.csv` });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};
$('cxDiag').onclick = async () => {
  const { liexportState: s, liexportRows: rows } = await cxStored();
  const diag = { extensionVersion: chrome.runtime.getManifest().version, userAgent: navigator.userAgent, tabUrl: cxTab && cxTab.url, state: s, rowCount: (rows || []).length };
  await navigator.clipboard.writeText(JSON.stringify(diag, null, 2));
  $('cxDiag').textContent = 'Copied';
};

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.liexportState || changes.liexportRows)) cxRefresh();
});
(async () => {
  [cxTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  cxOnPage = Boolean(cxTab && (isConnectionsPage(cxTab.url) || (await pingConnections())?.onConnectionsPage));
  await cxRefresh();
  setInterval(cxRefresh, 5000); // so stall detection shows without storage changes
})();
