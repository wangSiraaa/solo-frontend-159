/**
 * Workspace view: the note-entry desk.
 *
 * Mounted on demand by the index bootstrap and cached, so returning to the
 * index and re-entering reuses this module (the browser never re-downloads it).
 * All night arithmetic is delegated to the core engine, which never consults
 * the host timezone.
 *
 * Two calendar usages are supported and can be switched live:
 *   - "lazy": convert each note's instant on the spot (no resident calendar;
 *     pays the civil-date arithmetic per submission; trivial to add stations).
 *   - "table": consult per-station, per-season noon-boundary tables built the
 *     first time a new season is seen (cheaper for dense submission bursts).
 * Editorial deadlines ("close night") apply identically in both modes.
 */

import {
  formatUtcInstant,
  parseUtcInstant,
  daysFromCivil,
} from '../src/core/time.js';
import { createStation } from '../src/core/station.js';
import { CalendarCache } from '../src/core/calendar-cache.js';
import { SubmissionDesk, RESOLVE_MODES } from '../src/core/desk.js';
import { DEFAULT_STATION_SPECS } from '../src/data/stations.js';
import { resolveNightOnTheFly } from '../src/core/night.js';

const MAX_CALENDARS = 8;

const ui = {
  root: null,
  stations: [],
  desk: null,
  calendars: null,
  onReturnToIndex: null,
  mode: RESOLVE_MODES.LAZY,
  selectedStationId: null,
  lastPreview: null,
  els: {},
};

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (v != null) node.setAttribute(k, v);
  }
  for (const child of [].concat(children)) {
    if (child == null) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function buildStations() {
  return DEFAULT_STATION_SPECS.map((s) => createStation(s));
}

function stationLabel(station) {
  return `${station.name}（${station.id} · ${station.offsetLabel}）`;
}

function mount(root, options = {}) {
  ui.root = root;
  ui.onReturnToIndex = options.onReturnToIndex || null;
  if (!ui.stations.length) ui.stations = buildStations();
  if (!ui.calendars) ui.calendars = new CalendarCache({ maxEntries: MAX_CALENDARS });
  if (!ui.desk) ui.desk = new SubmissionDesk({ calendars: ui.calendars });
  ui.selectedStationId =
    options.initialStationId && ui.stations.some((s) => s.id === options.initialStationId)
      ? options.initialStationId
      : ui.stations[0].id;
  if (!ui.els.utcValue) ui.els.utcValue = defaultInstantString();

  render();
  refreshAll();
  // Test/instance hook: lets automated checks inspect cache churn and dispose
  // behavior. Not used by the UI itself.
  if (typeof window !== 'undefined') window.__nightWs = { ui };
}

function unmount() {
  if (ui.root) ui.root.textContent = '';
  // Return-to-index cleanup: drop the big per-station calendar tables. Accepted
  // notes stay in the desk (small, and must be preserved), but their notes do
  // not pin the calendar arrays.
  if (ui.calendars) ui.calendars.dispose();
}

function render() {
  const root = ui.root;
  root.textContent = '';
  const grid = el('div', { class: 'workspace-grid' });

  grid.appendChild(renderEntryPanel());

  const rightCol = el('div', {}, [
    renderStationBoardPanel(),
    renderSubmissionPanel(),
    renderVerifierPanel(),
  ]);
  grid.appendChild(rightCol);

  root.appendChild(grid);
  root.appendChild(renderFooter());
}

function renderEntryPanel() {
  const panel = el('section', { class: 'panel', 'aria-labelledby': 'entry-title' }, [
    el('h3', { id: 'entry-title', text: '录入游记' }),
  ]);

  // calendar-usage toggle
  const modeRow = el('div', { class: 'radio-row', role: 'radiogroup', 'aria-label': '日历用法' });
  for (const [value, label, hint] of [
    [RESOLVE_MODES.LAZY, '现场换算', '每篇按时刻现算，省常驻日历，便增站'],
    [RESOLVE_MODES.TABLE, '季节查表', '按站整季正午交界预表，密集投件更快'],
  ]) {
    const id = `mode-${value}`;
    const input = el('input', { type: 'radio', name: 'mode', id, value });
    if (ui.mode === value) input.checked = true;
    input.addEventListener('change', () => {
      if (input.checked) {
        ui.mode = value;
        refreshAll();
      }
    });
    modeRow.appendChild(el('label', { for: id, title: hint }, [input, label]));
  }
  panel.appendChild(el('div', { class: 'field' }, [el('label', { text: '日历用法' }), modeRow]));

  // station select
  const stationSelect = el('select', { id: 'station-select' });
  for (const s of ui.stations) {
    const opt = el('option', { value: s.id, text: stationLabel(s) });
    if (s.id === ui.selectedStationId) opt.selected = true;
    stationSelect.appendChild(opt);
  }
  stationSelect.addEventListener('change', () => {
    ui.selectedStationId = stationSelect.value;
    refreshAll();
  });
  ui.els.stationSelect = stationSelect;
  panel.appendChild(
    el('div', { class: 'field' }, [
      el('label', { for: 'station-select', text: '台站（固定时差，不用夏令时）' }),
      stationSelect,
    ]),
  );

  // world-time input
  const timeInput = el('input', {
    type: 'text',
    id: 'utc-input',
    placeholder: '世界时，例如 2024-02-29T11:30:00Z 或 epoch 毫秒',
    autocomplete: 'off',
    spellcheck: 'false',
    value: ui.els.utcValue,
  });
  timeInput.addEventListener('input', () => {
    ui.els.utcValue = timeInput.value;
    refreshAll();
  });
  ui.els.timeInput = timeInput;

  const nowBtn = el('button', { type: 'button', class: 'btn small ghost', text: '填入当前世界时' });
  nowBtn.addEventListener('click', () => {
    timeInput.value = new Date().toISOString();
    ui.els.utcValue = timeInput.value;
    refreshAll();
  });
  panel.appendChild(
    el('div', { class: 'field' }, [
      el('label', { for: 'utc-input', text: '世界时时刻（始终按 UTC 解释，与浏览器时区无关）' }),
      timeInput,
      el('span', { class: 'sub', text: '可填纯数字 epoch 毫秒；带 Z 或无时区均按 UTC。' }),
      nowBtn,
    ]),
  );

  // preview for the selected station
  const preview = el('div', { class: 'preview', id: 'preview', 'aria-live': 'polite' });
  ui.els.preview = preview;
  panel.appendChild(preview);

  // title / author
  const titleInput = el('input', {
    type: 'text',
    id: 'title-input',
    maxlength: '200',
    placeholder: '游记标题（可选）',
  });
  const authorInput = el('input', {
    type: 'text',
    id: 'author-input',
    maxlength: '80',
    placeholder: '作者（可选）',
  });
  ui.els.titleInput = titleInput;
  ui.els.authorInput = authorInput;
  panel.appendChild(
    el('div', { class: 'row2' }, [
      el('div', { class: 'field' }, [el('label', { for: 'title-input', text: '标题' }), titleInput]),
      el('div', { class: 'field' }, [el('label', { for: 'author-input', text: '作者' }), authorInput]),
    ]),
  );

  const status = el('p', { class: 'status', id: 'submit-status', role: 'status', 'aria-live': 'polite' });
  ui.els.status = status;
  panel.appendChild(status);

  const submitBtn = el('button', { type: 'button', class: 'btn primary', text: '投稿到本期' });
  submitBtn.addEventListener('click', () =>
    submitNote({ title: titleInput.value, author: authorInput.value }),
  );
  ui.els.submitBtn = submitBtn;
  panel.appendChild(submitBtn);

  // close/reopen current station-night
  const closeBtn = el('button', { type: 'button', class: 'btn small', text: '截稿（本站·本夜）' });
  closeBtn.addEventListener('click', closeCurrentNight);
  const reopenBtn = el('button', { type: 'button', class: 'btn small ghost', text: '撤销截稿' });
  reopenBtn.addEventListener('click', reopenCurrentNight);
  panel.appendChild(
    el('div', { class: 'field' }, [
      el('label', { text: '截稿按“站 + 夜号”独立生效，隔站同夜仍可投' }),
      el('div', { class: 'toolbar', style: 'margin:0' }, [closeBtn, reopenBtn]),
    ]),
  );

  return panel;
}

function renderStationBoardPanel() {
  const panel = el('section', { class: 'panel', 'aria-labelledby': 'board-title' }, [
    el('h3', { id: 'board-title', text: '同一世界时 · 各站夜号' }),
    el('p', {
      class: 'hint',
      style: 'font-size:0.82rem;margin:0 0 0.6rem',
      text: '同一个世界时时刻在各站的当地时刻、夜号与观测季，可直接核对；点行切换台站。',
    }),
  ]);
  const board = el('div', { id: 'station-board', class: 'verify-out', style: 'max-height:38vh' });
  ui.els.board = board;
  panel.appendChild(board);
  return panel;
}

function renderSubmissionPanel() {
  const panel = el('section', { class: 'panel', 'aria-labelledby': 'subs-title', style: 'margin-top:1.1rem' }, [
    el('div', { class: 'list-head' }, [
      el('h3', { id: 'subs-title', text: '已收篇目', style: 'margin:0' }),
      el('span', { class: 'stats', id: 'desk-stats' }),
    ]),
  ]);
  const list = el('ul', { class: 'sub-list', id: 'submission-list' });
  ui.els.submissionList = list;
  panel.appendChild(list);
  return panel;
}

function renderVerifierPanel() {
  const panel = el('section', { class: 'panel', 'aria-labelledby': 'verify-title', style: 'margin-top:1.1rem' }, [
    el('h3', { id: 'verify-title', text: '逐站验算（300 个世界时时刻）' }),
    el('p', {
      class: 'hint',
      style: 'font-size:0.82rem;margin:0 0 0.6rem',
      text: '对每个台站跑 300 个世界时时刻，现场换算与季节查表逐项比对，并核对换夜边界与跨年归属。',
    }),
  ]);
  const btn = el('button', { type: 'button', class: 'btn', text: '运行验算' });
  const out = el('div', { class: 'verify-out', id: 'verify-out', role: 'status', 'aria-live': 'polite' });
  btn.addEventListener('click', () => runVerification(out, btn));
  panel.appendChild(btn);
  panel.appendChild(out);
  return panel;
}

function renderFooter() {
  const footer = el('div', { class: 'toolbar', style: 'margin-top:1.2rem' });
  const back = el('button', { type: 'button', class: 'btn', text: '返回台站索引' });
  back.addEventListener('click', () => {
    if (ui.onReturnToIndex) ui.onReturnToIndex();
  });
  footer.appendChild(back);
  return footer;
}

function defaultInstantString() {
  // Fixed, timezone-independent anchor that demonstrates leap-day handling.
  return '2024-02-29T23:30:00Z';
}

function selectedStation() {
  return ui.stations.find((s) => s.id === ui.selectedStationId) || ui.stations[0];
}

function readInstant() {
  const raw = (ui.els.timeInput && ui.els.timeInput.value) || '';
  return { raw, ms: parseUtcInstant(raw) };
}

function refreshAll() {
  refreshPreview();
  refreshBoard();
  refreshSubmissionList();
}

function refreshPreview() {
  const box = ui.els.preview;
  if (!box) return;
  const station = selectedStation();
  let ms;
  try {
    ms = readInstant().ms;
  } catch (error) {
    ui.lastPreview = null;
    box.textContent = '';
    box.appendChild(el('div', { class: 'status err', text: error.message }));
    return;
  }
  let night;
  try {
    night = ui.desk.resolveNight(station, ms, ui.mode);
  } catch (error) {
    box.textContent = '';
    box.appendChild(el('div', { class: 'status err', text: error.message }));
    return;
  }
  ui.lastPreview = { station, ms, night };

  const closed = ui.desk.isClosed(station.id, night.nightDate);
  box.textContent = '';
  box.appendChild(
    el('div', {}, [
      el('span', { text: '夜号 ' }),
      el('span', { class: 'night-big', text: night.nightDate }),
      el('span', {
        class: 'pill ' + (closed ? 'closed' : 'open'),
        text: closed ? '已截稿' : '可投',
      }),
    ]),
  );
  const dl = el('dl', {});
  const rows = [
    ['台站', `${station.name} ${station.offsetLabel}`],
    ['世界时', formatUtcInstant(ms)],
    ['当地时刻', `${night.localDate} ${night.localTime}`],
    ['观测季', String(night.season)],
    ['本夜正午(UTC)', formatUtcInstant(night.nightNoonUtcMs)],
    ['下夜正午(UTC)', formatUtcInstant(night.nextNightNoonUtcMs)],
    ['换算方式', ui.mode === RESOLVE_MODES.TABLE ? '季节查表' : '现场换算'],
  ];
  for (const [k, v] of rows) {
    dl.appendChild(el('dt', { text: k }));
    dl.appendChild(el('dd', { text: v }));
  }
  box.appendChild(dl);
}

function refreshBoard() {
  const board = ui.els.board;
  if (!board) return;
  let ms;
  try {
    ms = readInstant().ms;
  } catch (error) {
    board.textContent = `无法解析时刻：${error.message}`;
    return;
  }
  board.textContent = '';
  board.appendChild(
    el('div', { text: `世界时 ${formatUtcInstant(ms)}（切换台站查看同一瞬间的归属）` }),
  );
  for (const station of ui.stations) {
    const night = resolveNightOnTheFly(ms, station.offsetMinutes, station.id);
    const closed = ui.desk.isClosed(station.id, night.nightDate);
    const row = el(
      'button',
      {
        type: 'button',
        class: 'btn small ghost',
        style:
          'display:block;width:100%;text-align:left;font-family:var(--mono);font-size:0.78rem;margin:0.15rem 0;' +
          (station.id === ui.selectedStationId ? 'border-color:var(--accent);' : ''),
        title: '切到此台',
      },
      [
        `${station.id.padEnd(12)} ${station.offsetLabel}  ${night.localDate} ${night.localTime}  → 夜号 ${night.nightDate} · 季 ${night.season}${closed ? ' · 已截稿' : ''}`,
      ],
    );
    row.addEventListener('click', () => {
      ui.selectedStationId = station.id;
      if (ui.els.stationSelect) ui.els.stationSelect.value = station.id;
      refreshAll();
    });
    board.appendChild(row);
  }
}

function setStatus(msg, kind) {
  const s = ui.els.status;
  if (!s) return;
  s.textContent = msg;
  s.className = `status ${kind || ''}`;
}

function submitNote({ title, author }) {
  const station = selectedStation();
  let ms;
  try {
    ms = readInstant().ms;
  } catch (error) {
    setStatus(error.message, 'err');
    return;
  }
  const result = ui.desk.submit({ station, instantMs: ms, title, author, mode: ui.mode });
  if (!result.ok) {
    setStatus(result.error, 'err');
    return;
  }
  setStatus(`已收：${result.record.issue}（观测季 ${result.record.season}）`, 'ok');
  if (ui.els.titleInput) ui.els.titleInput.value = '';
  if (ui.els.authorInput) ui.els.authorInput.value = '';
  refreshAll();
}

function closeCurrentNight() {
  const preview = ui.lastPreview;
  if (!preview) {
    setStatus('先填写有效的世界时时刻', 'err');
    return;
  }
  const { station, night } = preview;
  const changed = ui.desk.closeNight(station.id, night.nightDate);
  setStatus(
    changed
      ? `已截稿：${station.id} ${night.nightDate}（隔站同夜仍可投）`
      : `本就已截稿：${station.id} ${night.nightDate}`,
    changed ? 'ok' : '',
  );
  refreshAll();
}

function reopenCurrentNight() {
  const preview = ui.lastPreview;
  if (!preview) return;
  const { station, night } = preview;
  const removed = ui.desk.reopenNight(station.id, night.nightDate);
  setStatus(removed ? `已撤销截稿：${station.id} ${night.nightDate}` : '该夜本未截稿', '');
  refreshAll();
}

function refreshSubmissionList() {
  const list = ui.els.submissionList;
  const statsEl = document.getElementById('desk-stats');
  if (statsEl) {
    const s = ui.desk.stats;
    statsEl.textContent = `共 ${s.accepted} 篇 · 已截稿 ${s.closed} 期 · 表查 ${s.tableLookups}/现算 ${s.lazyLookups}`;
  }
  if (!list) return;
  list.textContent = '';
  const subs = ui.desk.submissions;
  if (!subs.length) {
    list.appendChild(el('li', { class: 'empty', text: '还没有收录的游记。' }));
    return;
  }
  for (let i = subs.length - 1; i >= 0; i -= 1) {
    const r = subs[i];
    const closed = ui.desk.isClosed(r.stationId, r.nightDate);
    list.appendChild(
      el('li', { class: 'sub-item' }, [
        el('div', { class: 'top' }, [
          el('span', { class: 'issue', text: r.issue }),
          el('span', {
            class: 'pill ' + (closed ? 'closed' : 'open'),
            text: closed ? '已截稿' : '当期',
          }),
        ]),
        el('p', { class: 'title', text: r.title || '（无标题）' }),
        el('div', { class: 'meta' }, [
          `投稿世界时 ${formatUtcInstant(r.night.instantMs)} · 当地 ${r.night.localDate} ${r.night.localTime} · 观测季 ${r.season} · 时差 ${r.station.offsetLabel}`,
        ]),
        el('div', { class: 'meta' }, [
          el('span', {
            class: 'pill mode',
            text: r.mode === RESOLVE_MODES.TABLE ? '查表' : '现算',
          }),
          ` 作者 ${r.author || '佚名'} · 编号 ${r.id}`,
        ]),
      ]),
    );
  }
}

/**
 * Verification: 300 UTC instants × every station, comparing lazy and table
 * resolution, plus noon-boundary and New-Year checks.
 */
function runVerification(out, button) {
  button.disabled = true;
  out.textContent = '验算中…\n';
  setTimeout(() => {
    const lines = [];
    let checked = 0;
    let mismatches = 0;
    let boundaryProblems = 0;
    try {
      const instants = buildInstantGrid(300);
      for (const station of ui.stations) {
        let stationDiffs = 0;
        for (const ms of instants) {
          const lazy = resolveNightOnTheFly(ms, station.offsetMinutes, station.id);
          const table = ui.desk.resolveNight(station, ms, RESOLVE_MODES.TABLE);
          if (
            table.nightDate !== lazy.nightDate ||
            table.season !== lazy.season ||
            table.nightNoonUtcMs !== lazy.nightNoonUtcMs ||
            table.localDate !== lazy.localDate ||
            table.localTime !== lazy.localTime ||
            table.nightDayIndex !== lazy.nightDayIndex
          ) {
            stationDiffs += 1;
          }
          checked += 1;
        }
        const sample = resolveNightOnTheFly(
          instants[Math.floor(instants.length / 2)],
          station.offsetMinutes,
          station.id,
        );
        const noon = sample.nightNoonUtcMs;
        const atNoon = resolveNightOnTheFly(noon, station.offsetMinutes, station.id);
        const beforeNoon = resolveNightOnTheFly(noon - 1, station.offsetMinutes, station.id);
        const boundaryOk =
          atNoon.nightDate === sample.nightDate && beforeNoon.nightDate < sample.nightDate;
        if (!boundaryOk) boundaryProblems += 1;
        mismatches += stationDiffs;
        lines.push(
          `${station.id.padEnd(12)} ${station.offsetLabel}  比对 ${instants.length} 个时刻 · 差异 ${stationDiffs} · 换夜边界 ${boundaryOk ? 'OK' : '异常'}`,
        );
      }

      // New-Year grouping: 23:30 Dec 31 and 00:30 Jan 1 share one night/season.
      const before = resolveNightOnTheFly(msAt(2024, 12, 31, 23, 30), 0);
      const after = resolveNightOnTheFly(msAt(2025, 1, 1, 0, 30), 0);
      const sameNight = before.nightDate === after.nightDate && before.season === after.season;
      const seasonOk = before.season === 2024;
      if (!sameNight || !seasonOk) mismatches += 1;

      const pass = mismatches === 0 && boundaryProblems === 0;
      lines.push('');
      lines.push(`总比对 ${checked} 次，差异 ${mismatches}，换夜边界异常 ${boundaryProblems}。`);
      lines.push(
        `跨年同夜：${sameNight ? '通过' : '失败'}（${before.nightDate} / ${after.nightDate}，观测季 ${before.season}）。`,
      );
      lines.push(pass ? '结果：全部通过 ✓' : '结果：存在差异 ✗');
      out.textContent = lines.join('\n');
    } catch (error) {
      out.textContent = `验算出错：${error.message}`;
    } finally {
      button.disabled = false;
    }
  }, 30);
}

/** 300 UTC instants spanning ~75 days across a year boundary. */
function buildInstantGrid(n) {
  const start = msAt(2024, 12, 1, 0, 0);
  const stepMs = 6 * 3600 * 1000; // 6 hours
  const out = new Array(n);
  for (let i = 0; i < n; i += 1) out[i] = start + i * stepMs;
  return out;
}

function msAt(y, mo, d, h, mi) {
  return daysFromCivil(y, mo, d) * 86_400_000 + h * 3_600_000 + (mi || 0) * 60_000;
}

export const __internals = {
  mount,
  unmount,
  ui,
  runVerification,
  buildInstantGrid,
  refreshAll,
  submitNote,
};

export { mount as mountWorkspace, unmount as unmountWorkspace };
