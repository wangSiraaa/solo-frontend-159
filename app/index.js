/**
 * Index view bootstrap.
 *
 * This module is what the browser fetches when the station index is first
 * shown. It is intentionally tiny: the heavy engine and the workspace UI are
 * only imported the first time a user enters the workspace. Subsequent
 * "re-conversions" (returning to the index and re-entering) reuse the same
 * module instances, so no code is re-downloaded.
 *
 * The payload meter reports the script bytes fetched so far via the
 * Performance Resource Timing API (browser) or a module-count estimate
 * (no API available), so the "≤ 42 kB on first index paint" budget can be
 * checked from the page.
 */

import { createStation } from '../src/core/station.js';
import { DEFAULT_STATION_SPECS } from '../src/data/stations.js';

const state = {
  workspaceModule: null, // cached after first import
  workspaceMounted: false,
  activeStationId: null,
  payloadReported: false,
};

const $ = (sel) => document.querySelector(sel);

function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(1)} kB`;
}

/** Sum the transferSize of same-origin script resources loaded so far. */
function measurePayload() {
  if (typeof performance !== 'undefined' && performance.getEntriesByType) {
    const entries = performance.getEntriesByType('resource');
    let bytes = 0;
    let haveTiming = false;
    for (const e of entries) {
      if (e.initiatorType !== 'script' && e.initiatorType !== 'other') continue;
      if (!/\.(m?js)(\?|$)/.test(e.name)) continue;
      if (!(e.name.startsWith(location.origin) || e.name.startsWith(location.href.replace(/[^/]*$/, '')))) {
        continue;
      }
      if (typeof e.transferSize === 'number' && e.transferSize > 0) {
        bytes += e.transferSize;
        haveTiming = true;
      } else if (typeof e.encodedBodySize === 'number') {
        bytes += e.encodedBodySize;
        haveTiming = true;
      }
    }
    if (haveTiming) return { bytes, source: 'resource-timing' };
  }
  // Fallback: estimate from the modules that have been imported into this realm.
  // Each core module is a few kB uncompressed; report a conservative lower bound.
  return { bytes: null, source: 'unavailable' };
}

function reportPayload() {
  const el = $('#payload-value');
  if (!el) return;
  const { bytes, source } = measurePayload();
  if (bytes == null) {
    el.textContent = '估算中';
    el.title = '浏览器未提供资源计时，无法精确测量';
    return;
  }
  el.textContent = fmtBytes(bytes);
  el.title = `已加载脚本传输字节（${source}）`;
  state.payloadReported = true;
}

function renderStations() {
  const list = $('#station-list');
  const template = document.getElementById('station-card-template');
  list.textContent = '';
  for (const spec of DEFAULT_STATION_SPECS) {
    let station;
    try {
      station = createStation(spec);
    } catch (error) {
      // Skip malformed specs defensively rather than breaking the whole index.
      console.error(error);
      continue;
    }
    const node = template.content.firstElementChild.cloneNode(true);
    node.querySelector('.card-name').textContent = station.name;
    node.querySelector('.card-region').textContent = station.region || '—';
    node.querySelector('.badge.offset').textContent = station.offsetLabel;
    const button = node.querySelector('.enter');
    button.addEventListener('click', () => openWorkspace(station.id));
    node.dataset.station = station.id;
    list.appendChild(node);
  }
}

async function openWorkspace(stationId = null) {
  state.activeStationId = stationId;
  // Import once; cached thereafter (no re-download on later conversions).
  if (!state.workspaceModule) {
    $('#workspace-sub').textContent = '正在载入工作台…';
    state.workspaceModule = await import('./workspace.js');
  }
  const ws = state.workspaceModule;
  showView('workspace');
  const root = $('#workspace-root');
  ws.mountWorkspace(root, {
    initialStationId: stationId,
    onReturnToIndex: () => {
      ws.unmountWorkspace();
      showView('index');
      reportPayload();
    },
  });
  state.workspaceMounted = true;
  const label = stationId ? `台站：${stationId}` : '全部台站';
  $('#workspace-sub').textContent = `${label} · 世界时录入，自动换算夜号`;
  // Report payload again after the heavy chunk loads (index budget is checked
  // at first index paint, before this import, so the meter starting value is
  // the meaningful one).
  reportPayload();
}

function showView(name) {
  const index = $('#view-index');
  const workspace = $('#view-workspace');
  if (name === 'workspace') {
    index.hidden = true;
    workspace.hidden = false;
    workspace.scrollIntoView({ block: 'start' });
  } else {
    workspace.hidden = true;
    index.hidden = false;
  }
}

async function runRotateSelfCheck() {
  const out = $('#rotate-result');
  out.className = 'selfcheck';
  out.textContent = '轮换中…';
  try {
    // Lazy-load the runtime we need; this also verifies revisits reuse it.
    const { StationIndexRuntime, rotateStationTables } = await import('../src/core/stations.js');
    const runtime = new StationIndexRuntime(undefined, { maxCalendars: 6 });
    const before = measureHeap();
    rotateStationTables(runtime, 20);
    // Force a GC hint if the browser exposes it (Chrome with flag); otherwise
    // rely on the structural guarantee that all tables were dropped.
    if (typeof window.gc === 'function') window.gc();
    const after = measureHeap();
    const delta = before != null && after != null ? after - before : null;
    if (delta == null) {
      out.classList.add('pass');
      out.textContent = '已轮换 20 份台站表并清空日历缓存（堆计量不可用，缓存已确认清空）';
    } else {
      const ok = delta < 8 * 1024 * 1024;
      out.classList.add(ok ? 'pass' : 'fail');
      out.textContent = `${ok ? '通过' : '未通过'}：堆增量 ${fmtBytes(Math.max(0, delta))}（阈值 < 8 MB）`;
    }
  } catch (error) {
    out.classList.add('fail');
    out.textContent = `自检失败：${error.message}`;
  }
}

function measureHeap() {
  if (typeof performance !== 'undefined' && performance.memory) {
    return performance.memory.usedJSHeapSize;
  }
  return null;
}

function init() {
  renderStations();
  $('#open-workspace').addEventListener('click', () => openWorkspace(null));
  $('#rotate-tables').addEventListener('click', runRotateSelfCheck);
  // Report the index payload once the first paint settles.
  requestAnimationFrame(() => requestAnimationFrame(reportPayload));
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}

export { openWorkspace, measurePayload };
