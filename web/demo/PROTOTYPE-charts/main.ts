// PROTOTYPE (#468), throwaway: a bar chart, a time series and a state
// timeline on a canvas, for the Map: charts over row sources (#457). The
// chart core and the described source are both faked here: about 300 convoys
// with a `status`, an `updated_at` and a `latency_ms` sampled per event, a
// `convoys.log` table with one row per event, and a timer upserting a few
// rows four times a second. Marks are computed in device pixels (the host's
// resolution is the device pixel ratio) and drawn with plain canvas calls.
// Nothing here is in the core. The ratatui half is
// crates/binnacle-ratatui/src/bin/prototype-charts/main.rs.

const STEP_MS = 250;
const START = (14 * 3600 + 30 * 60) * 1000;
const HISTORY = 30 * 60_000;
const DAY = "2026-12-10 UTC";
const DEFAULT_LAST = 10 * 60_000;
const THRESHOLD = 800;
const N = 300;

// ------------------------------------------------------------------ the fake source

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry(0x5eedc0f);
const below = (n: number) => Math.floor(rnd() * n);
const gauss = () => Math.sqrt(-2 * Math.log(Math.max(rnd(), 1e-9))) * Math.cos(2 * Math.PI * rnd());

const STATUS = ["queued", "running", "blocked", "delivered", "failed"] as const;
const [Q, R, B, D, F] = [0, 1, 2, 3, 4];
function nextStatus(s: number, r: number): number {
  if (s === Q && r < 0.6) return R;
  if (s === R && r < 0.15) return B;
  if (s === R && r < 0.4) return D;
  if (s === R && r < 0.46) return F;
  if (s === B && r < 0.6) return R;
  if (s === B && r < 0.75) return F;
  if (s === D && r < 0.35) return Q;
  if (s === F && r < 0.5) return Q;
  return s;
}
const HOSTS = ["harwich", "leith", "bristol", "hull", "oban"];
const ADJ = "amber brisk cobalt dusky eager fallow gilded hazel ivory jade keen lunar misty noble ochre pale quiet russet slate tawny".split(" ");
const ANIMAL = "otter heron gannet seal puffin tern skua eider curlew plover osprey dunlin godwit petrel fulmar".split(" ");

interface Convoy {
  key: string;
  name: string;
  host: number;
  status: number;
  statusSince: number;
  updatedAt: number;
  latency: number;
  /** State runs: [start, status, seq of the log row that started it]. */
  runs: [number, number, number][];
  seq: number;
}
/** A row of `convoys.log`, keyed by convoy and seq. */
interface Ev {
  convoy: number;
  seq: number;
  t: number;
  status: number;
  host: number;
  latency: number;
}

const src = {
  convoys: [] as Convoy[],
  log: [] as Ev[],
  pending: [] as [number, number][],
  generation: 0,
  notice: "",
};

function evKey(e: Ev): string {
  return `${src.convoys[e.convoy]!.key}#${e.seq}`;
}

function apply(t: number, c: number) {
  const r = rnd();
  const cv = src.convoys[c]!;
  const s = nextStatus(cv.status, r);
  cv.seq++;
  if (s !== cv.status) {
    cv.status = s;
    cv.statusSince = t;
    cv.runs.push([t, s, cv.seq]);
    if (s === B) src.pending.push([t + 600 + ((r * 9000) % 3500), c]);
  }
  const base = [140, 180, 260, 110, 330][cv.host]!;
  const factor = [0.5, 1, 2.6, 0.8, 1.8][s]!;
  const spike = cv.host === 4 && Math.floor(t / 60_000) % 7 === 3 ? 2.5 : 1;
  const latency = Math.round(base * factor * spike * Math.exp(0.3 * gauss()));
  cv.updatedAt = t;
  cv.latency = latency;
  src.log.push({ convoy: c, seq: cv.seq, t, status: s, host: cv.host, latency });
}

function step(tEnd: number) {
  const evs: [number, number][] = [];
  const n = 2 + below(3);
  for (let i = 0; i < n; i++) evs.push([tEnd - STEP_MS + 1 + below(STEP_MS), below(N)]);
  src.pending = src.pending.filter(([t, c]) => (t <= tEnd ? (evs.push([t, c]), false) : true));
  evs.sort((a, b) => a[0] - b[0]);
  for (const [t, c] of evs) apply(t, c);
  src.generation++;
  src.notice = `ContentChanged convoys [${evs.map(([, c]) => src.convoys[c]!.key).join(", ")}]; Inserted convoys.log x${evs.length}`;
}

for (let i = 0; i < N; i++) {
  const status = below(5);
  const t0 = START - HISTORY - below(60_000);
  src.convoys.push({
    key: `cv-${String(i).padStart(3, "0")}`,
    name: `${ADJ[i % 20]}-${ANIMAL[Math.floor(i / 20)]}`,
    host: below(5),
    status,
    statusSince: t0,
    updatedAt: t0,
    latency: 0,
    runs: [[t0, status, 0]],
    seq: 0,
  });
}
for (let t = START - HISTORY + STEP_MS; t <= START; t += STEP_MS) step(t);
let now = START;
let nextStep = START + STEP_MS;

// ------------------------------------------------------------------ formatting and ticks

const p2 = (n: number) => String(n).padStart(2, "0");
function hms(t: number): string {
  const s = Math.floor(t / 1000);
  return `${p2(Math.floor(s / 3600) % 24)}:${p2(Math.floor(s / 60) % 60)}:${p2(((s % 60) + 60) % 60)}`;
}
const hmsf = (t: number) => `${hms(t)}.${Math.floor(t / 100) % 10}`;
function isoDur(ms: number): string {
  const s = Math.round(ms / 1000);
  const [h, m, r] = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60];
  let out = "PT";
  if (h) out += `${h}H`;
  if (m) out += `${m}M`;
  if (r || out === "PT") out += `${r}S`;
  return out;
}
function secs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms < 120_000) return `${Math.round(ms / 1000)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}
function niceStep(max: number, n: number): number {
  const raw = Math.max(max / n, 1e-9);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  return (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
}
/** Round clock steps, chosen so measured labels fit. */
function timeTicks(x0: number, x1: number, widthPx: number, measure: (s: string) => number): { ticks: number[]; sec: boolean } {
  const STEPS = [1e3, 2e3, 5e3, 10e3, 15e3, 30e3, 60e3, 120e3, 300e3, 600e3, 900e3, 1800e3, 3600e3, 7200e3, 10800e3];
  let chosen = STEPS[STEPS.length - 1]!;
  for (const s of STEPS) {
    const lw = measure(s >= 60e3 ? "00:00" : "00:00:00");
    if ((s / (x1 - x0)) * widthPx >= lw + 24) {
      chosen = s;
      break;
    }
  }
  const ticks: number[] = [];
  for (let t = Math.ceil(x0 / chosen) * chosen; t < x1; t += chosen) ticks.push(t);
  return { ticks, sec: chosen < 60e3 };
}

// ------------------------------------------------------------------ the fake chart core

/** Semantic paint: the adapter maps it to a colour. */
type Paint = { kind: "status" | "host" | "series" | "threshold"; i: number } | { kind: "mixed" };
const PALETTE = {
  status: ["#60a5fa", "#22d3ee", "#facc15", "#4ade80", "#f87171"],
  host: ["#c084fc", "#93c5fd", "#86efac", "#fde68a", "#fca5a5"],
  series: ["#67e8f9"],
  threshold: ["#f87171"],
};
function color(p: Paint): string {
  return p.kind === "mixed" ? "#9ca3af" : PALETTE[p.kind][p.i]!;
}

interface Win {
  last: number;
  abs: [number, number] | null;
}
const live = (): Win => ({ last: DEFAULT_LAST, abs: null });
/** A live window's edges snap to column edges, so columns stay fixed in time. */
function range(w: Win, cols: number): [number, number, number] {
  if (w.abs) return [w.abs[0], w.abs[1], (w.abs[1] - w.abs[0]) / cols];
  const col = w.last / cols;
  const end = Math.ceil(now / col) * col;
  return [end - w.last, end, col];
}
const winJson = (w: Win) => (w.abs ? { from: hmsf(w.abs[0]), to: hmsf(w.abs[1]) } : { last: isoDur(w.last) });

interface SMark {
  x: number;
  yFirst: number;
  yLast: number;
  yMin: number;
  yMax: number;
  brk: boolean;
  key: string;
  t0: number;
  t1: number;
  v: number;
  vmin: number;
  vmax: number;
  n: number;
}
interface SSeries {
  name: string;
  paint: Paint;
  marks: SMark[];
}
interface SeriesSnap {
  x0: number;
  x1: number;
  col: number;
  cols: number;
  rows: number;
  raw: boolean;
  ymax: number;
  ystep: number;
  series: SSeries[];
}

function lowerBound(t: number): number {
  let lo = 0;
  let hi = src.log.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (src.log[m]!.t < t) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/** Marks in device pixels: x from the plot's left, y down from its top. */
function buildSeries(byHost: boolean, win: Win, cols: number, rowsPx: number): SeriesSnap {
  const [x0, x1, col] = range(win, cols);
  const evs = src.log.slice(lowerBound(x0), lowerBound(x1));
  const raw = evs.length <= 4 * cols;
  const vmax = evs.reduce((m, e) => Math.max(m, e.latency), 100) * 1.05;
  const ystep = niceStep(vmax, 5);
  const ymax = Math.ceil(vmax / ystep) * ystep;
  const ydot = (v: number) => (1 - v / ymax) * (rowsPx - 1);
  const series: SSeries[] = [0, 1, 2, 3, 4].map((i) => ({
    name: byHost ? HOSTS[i]! : STATUS[i]!,
    paint: { kind: byHost ? "host" : "status", i },
    marks: [],
  }));
  const sidx = (e: Ev) => (byHost ? e.host : e.status);
  if (raw) {
    for (const e of evs) {
      const y = ydot(e.latency);
      series[sidx(e)]!.marks.push({
        x: (e.t - x0) / col, yFirst: y, yLast: y, yMin: y, yMax: y, brk: false, key: evKey(e),
        t0: e.t, t1: e.t, v: e.latency, vmin: e.latency, vmax: e.latency, n: 1,
      });
    }
    // Lines break where neighbours are over twice the median spacing apart.
    for (const s of series) {
      const gaps = s.marks.slice(1).map((m, i) => m.t0 - s.marks[i]!.t0).sort((a, b) => a - b);
      const median = gaps[gaps.length >> 1] ?? Infinity;
      s.marks.forEach((m, i) => (m.brk = i === 0 || m.t0 - s.marks[i - 1]!.t0 > 2 * median));
    }
  } else {
    // M4: first, last, minimum and maximum per device pixel column.
    for (const e of evs) {
      const c = Math.max(0, Math.floor((e.t - x0) / col));
      const s = series[sidx(e)]!;
      const t0 = x0 + c * col;
      const last = s.marks[s.marks.length - 1];
      if (last && last.t0 === t0) {
        last.v = e.latency;
        last.vmin = Math.min(last.vmin, e.latency);
        last.vmax = Math.max(last.vmax, e.latency);
        last.n++;
      } else {
        s.marks.push({
          x: c + 0.5, yFirst: ydot(e.latency), yLast: 0, yMin: 0, yMax: 0, brk: !last || last.t0 < t0 - col * 1.5,
          key: `${byHost ? "host" : "status"}=${s.name}/t@${hmsf(t0)}`, t0, t1: t0 + col,
          v: e.latency, vmin: e.latency, vmax: e.latency, n: 1,
        });
      }
    }
    for (const s of series)
      for (const m of s.marks) {
        m.yLast = ydot(m.v);
        m.yMin = ydot(m.vmax);
        m.yMax = ydot(m.vmin);
      }
  }
  return { x0, x1, col, cols, rows: evs.length, raw, ymax, ystep, series };
}

interface Bar {
  key: string;
  label: string;
  short: string;
  count: number;
  paint: Paint;
}
function buildBars(many: boolean): Bar[] {
  if (many)
    return src.convoys.map((c) => ({
      key: `convoy=${c.key}`, label: `${c.key} ${c.name}`, short: c.key.slice(3), count: c.seq,
      paint: { kind: "series", i: 0 } as Paint,
    }));
  return STATUS.map((s, i) => ({
    key: `status=${s}`, label: s, short: s, count: src.convoys.filter((c) => c.status === i).length,
    paint: { kind: "status", i } as Paint,
  }));
}

interface TRect {
  c0: number;
  c1: number;
  paint: Paint;
  key: string;
  t0: number;
  t1: number;
  status: number;
  changes: number;
  mixed: boolean;
}
/** The last state per device pixel column; a column wholly containing a run is mixed. */
function buildRow(c: number, x0: number, col: number, cols: number): TRect[] {
  const cv = src.convoys[c]!;
  const runs = cv.runs;
  const out: TRect[] = [];
  let first = 0;
  for (let k = 0; k < cols; k++) {
    const a = x0 + k * col;
    const b = a + col;
    if (a >= now) break;
    while (first + 1 < runs.length && runs[first + 1]![0] <= a) first++;
    let last = first;
    while (last < runs.length && runs[last]![0] < b) last++;
    if (last === 0) continue;
    const n = last - first;
    const [rs, st, seq] = runs[last - 1]!;
    const mixed = n >= 3;
    const paint: Paint = mixed ? { kind: "mixed" } : { kind: "status", i: st };
    const runEnd = runs[last]?.[0] ?? now;
    const prev = out[out.length - 1];
    const same = prev && prev.c1 === k && prev.mixed === mixed && (mixed || prev.key.endsWith(`#${seq}`));
    if (prev && same) {
      prev.c1 = k + 1;
      prev.changes += n - 1;
      prev.status = st;
      prev.t1 = mixed ? b : runEnd;
    } else {
      out.push({
        c0: k, c1: k + 1, paint, key: mixed ? `convoy=${cv.key}/t@${hmsf(a)}` : `${cv.key}#${seq}`,
        t0: mixed ? a : rs, t1: mixed ? b : runEnd, status: st, changes: n - 1, mixed,
      });
    }
  }
  return out;
}

// ------------------------------------------------------------------ the app

type Tab = "bar" | "series" | "timeline";
const app = {
  tab: "bar" as Tab,
  barMany: false,
  byHost: false,
  wins: [live(), live()] as Win[],
  barFocus: 1,
  barScroll: 0,
  tsFocus: null as { si: number; key: string; t: number } | null,
  tlRow: 0,
  tlScroll: 0,
  tlFocus: null as { key: string; t: number } | null,
  picks: new Set<string>(),
  slices: new Set<string>(),
  hover: null as { x: number; y: number } | null,
  drag: null as { x0: number; x: number; shift: boolean } | null,
  lastAction: "start",
  lastEffect: "none",
};

const params = new URLSearchParams(location.search);
if (params.get("tab") === "series" || params.get("tab") === "timeline") app.tab = params.get("tab") as Tab;
if (params.get("many")) app.barMany = true;
if (params.get("host")) app.byHost = true;

const canvas = document.getElementById("chart") as HTMLCanvasElement;
const viewport = document.getElementById("viewport") as HTMLDivElement;
const statePane = document.getElementById("state") as HTMLPreElement;
const statusBar = document.getElementById("status") as HTMLElement;
const harness = document.getElementById("harness") as HTMLDivElement;
const ctx = canvas.getContext("2d")!;
let dpr = 1;
let W = 0;
let H = 0;

const ROW_H = 18;
const BAR = { status: [44, 18], many: [10, 4] } as const;

interface Plot {
  x: number;
  y: number;
  w: number;
  h: number;
}
function plotRect(): Plot {
  const left = app.tab === "timeline" ? 170 : 64;
  return { x: left, y: 40, w: Math.max(50, W - left - 24), h: Math.max(50, H - 40 - (app.tab === "bar" ? 64 : 44)) };
}
const cols = (p: Plot) => Math.round(p.w * dpr);
const winIdx = (): number => (app.tab === "series" ? 0 : app.tab === "timeline" ? 1 : -1);

function seriesSnap(): SeriesSnap {
  const p = plotRect();
  return buildSeries(app.byHost, app.wins[0]!, cols(p), Math.round(p.h * dpr));
}
function tlRange(): [number, number, number] {
  return range(app.wins[1]!, cols(plotRect()));
}
function tlRects(row: number): TRect[] {
  const [x0, , col] = tlRange();
  return buildRow(row, x0, col, cols(plotRect()));
}
function nearest(ts: number[], t: number): number {
  let best = 0;
  let bd = Infinity;
  ts.forEach((x, i) => {
    const d = Math.abs(x - t);
    if (d <= bd) [best, bd] = [i, d];
  });
  return best;
}
/** Focus by Key, else the nearest mark on x in the same series. */
function resolveTs(snap: SeriesSnap): [number, number] | null {
  const f = app.tsFocus ?? { si: 1, key: "", t: Infinity };
  const s = snap.series[f.si];
  if (!s || !s.marks.length) return null;
  let mi = s.marks.findIndex((m) => m.key === f.key);
  if (mi < 0) mi = nearest(s.marks.map((m) => m.t0), f.t);
  const m = s.marks[mi]!;
  app.tsFocus = { si: f.si, key: m.key, t: m.t0 };
  return [f.si, mi];
}
function resolveTl(): [TRect[], number] | null {
  const rects = tlRects(app.tlRow);
  if (!rects.length) return null;
  const f = app.tlFocus ?? { key: "", t: Infinity };
  let i = rects.findIndex((r) => r.key === f.key);
  if (i < 0) i = nearest(rects.map((r) => (r.t0 + r.t1) / 2), f.t);
  app.tlFocus = { key: rects[i]!.key, t: (rects[i]!.t0 + rects[i]!.t1) / 2 };
  return [rects, i];
}
function barsVisible(): number {
  const [bw, gap] = app.barMany ? BAR.many : BAR.status;
  return Math.max(1, Math.floor(plotRect().w / (bw + gap)));
}
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function stepX(d: number) {
  if (app.tab === "bar") {
    const n = buildBars(app.barMany).length;
    app.barFocus = clamp(app.barFocus + d, 0, n - 1);
    keepBarInView();
  } else if (app.tab === "series") {
    const snap = seriesSnap();
    const f = resolveTs(snap);
    if (!f) return;
    const marks = snap.series[f[0]]!.marks;
    const m = marks[clamp(f[1] + d, 0, marks.length - 1)]!;
    app.tsFocus = { si: f[0], key: m.key, t: m.t0 };
  } else {
    const f = resolveTl();
    if (!f) return;
    const r = f[0][clamp(f[1] + d, 0, f[0].length - 1)]!;
    app.tlFocus = { key: r.key, t: (r.t0 + r.t1) / 2 };
  }
}
function keepBarInView() {
  const vis = barsVisible();
  if (app.barFocus < app.barScroll) app.barScroll = app.barFocus;
  else if (app.barFocus >= app.barScroll + vis) app.barScroll = app.barFocus + 1 - vis;
}
function stepY(d: number) {
  if (app.tab === "series") {
    const snap = seriesSnap();
    const f = resolveTs(snap);
    if (!f) return;
    const t = app.tsFocus!.t;
    let s = f[0];
    for (let k = 0; k < 5; k++) {
      s = (s + Math.sign(d) + 5) % 5;
      if (snap.series[s]!.marks.length) break;
    }
    const marks = snap.series[s]!.marks;
    const m = marks[nearest(marks.map((m) => m.t0), t)]!;
    app.tsFocus = { si: s, key: m.key, t: m.t0 };
  } else if (app.tab === "timeline") {
    app.tlRow = clamp(app.tlRow + d, 0, N - 1);
    if (app.tlFocus) app.tlFocus.key = "";
    const vis = Math.floor(plotRect().h / ROW_H);
    if (app.tlRow < app.tlScroll) app.tlScroll = app.tlRow;
    else if (app.tlRow >= app.tlScroll + vis) app.tlScroll = app.tlRow + 1 - vis;
  }
}
function curRange(): [number, number] {
  if (app.tab === "series") {
    const s = seriesSnap();
    return [s.x0, s.x1];
  }
  const [a, b] = tlRange();
  return [a, b];
}
function focusT(): number | null {
  if (app.tab === "series") {
    const snap = seriesSnap();
    const f = resolveTs(snap);
    return f ? snap.series[f[0]]!.marks[f[1]]!.t0 : null;
  }
  const f = resolveTl();
  return f ? (f[0][f[1]]!.t0 + f[0][f[1]]!.t1) / 2 : null;
}
function setAbs(a: number, b: number) {
  const w = winIdx();
  if (w < 0) return;
  app.wins[w]!.abs = [a, b];
  app.lastEffect = JSON.stringify({ WindowChanged: winJson(app.wins[w]!), paused: true });
}
function zoomAt(f: number, c: number | null) {
  if (winIdx() < 0) return;
  const [x0, x1] = curRange();
  const centre = clamp(c ?? focusT() ?? (x0 + x1) / 2, x0, x1);
  const len = clamp((x1 - x0) * f, 10_000, 3 * 3600e3);
  const a = centre - ((centre - x0) * len) / (x1 - x0);
  setAbs(a, a + len);
}
function pan(fr: number) {
  if (winIdx() < 0) return;
  const [x0, x1] = curRange();
  const d = (x1 - x0) * fr;
  setAbs(x0 + d, x1 + d);
}
function goLive() {
  const w = winIdx();
  if (w < 0) return;
  app.wins[w] = live();
  app.lastEffect = JSON.stringify({ WindowChanged: winJson(app.wins[w]!), paused: false });
}
function toggle(set: Set<string>, key: string) {
  if (!set.delete(key)) set.add(key);
}
function pick() {
  if (app.tab === "bar") {
    toggle(app.slices, buildBars(app.barMany)[app.barFocus]!.key);
    app.lastEffect = JSON.stringify({ SlicesChanged: [...app.slices] });
  } else if (app.tab === "series") {
    const snap = seriesSnap();
    const f = resolveTs(snap);
    if (!f) return;
    const key = snap.series[f[0]]!.marks[f[1]]!.key;
    toggle(snap.raw ? app.picks : app.slices, key);
    app.lastEffect = snap.raw ? JSON.stringify({ PicksChanged: [...app.picks] }) : JSON.stringify({ SlicesChanged: [...app.slices] });
  } else {
    const f = resolveTl();
    if (!f) return;
    const r = f[0][f[1]]!;
    toggle(r.mixed ? app.slices : app.picks, r.key);
    app.lastEffect = r.mixed ? JSON.stringify({ SlicesChanged: [...app.slices] }) : JSON.stringify({ PicksChanged: [...app.picks] });
  }
}
function pickRange(ta: number, tb: number) {
  if (app.tab !== "series") return;
  const snap = seriesSnap();
  for (const s of snap.series) for (const m of s.marks) if (m.t0 >= ta && m.t0 < tb) (snap.raw ? app.picks : app.slices).add(m.key);
  app.lastEffect = snap.raw ? JSON.stringify({ PicksChanged: app.picks.size }) : JSON.stringify({ SlicesChanged: app.slices.size });
}
function activate() {
  let eff: unknown = null;
  if (app.tab === "bar") {
    const b = buildBars(app.barMany)[app.barFocus]!;
    eff = app.barMany
      ? { Activated: { drill_down: { source: "convoys.log", conditions: [{ field: "convoy", one_of: [b.label.slice(0, 6)] }] } } }
      : { Activated: { drill_down: { source: "convoys", conditions: [{ field: "status", one_of: [b.label] }] } } };
  } else if (app.tab === "series") {
    const snap = seriesSnap();
    const f = resolveTs(snap);
    if (!f) return;
    const m = snap.series[f[0]]!.marks[f[1]]!;
    eff = snap.raw
      ? { Activated: { row: m.key, action: "default" } }
      : { Activated: { drill_down: { source: "convoys.log", conditions: [
          { field: app.byHost ? "host" : "status", one_of: [snap.series[f[0]]!.name] },
          { field: "time", range: [hmsf(m.t0), hmsf(m.t1)] }] } } };
  } else {
    const f = resolveTl();
    if (!f) return;
    const r = f[0][f[1]]!;
    eff = r.mixed
      ? { Activated: { drill_down: { source: "convoys.log", conditions: [
          { field: "convoy", one_of: [src.convoys[app.tlRow]!.key] }, { field: "time", range: [hmsf(r.t0), hmsf(r.t1)] }] } } }
      : { Activated: { row: r.key, action: "default" } };
  }
  app.lastEffect = JSON.stringify(eff);
}
function spec(): unknown {
  if (app.tab === "bar")
    return app.barMany
      ? { id: "by-convoy", type: "bar", x: { field: "convoy" }, y: [{ aggregate: "count" }] }
      : { id: "by-status", type: "bar", x: { field: "status" }, y: [{ aggregate: "count" }] };
  if (app.tab === "series")
    return { id: "latency", type: "time-series", x: { field: "time" }, y: [{ field: "latency_ms" }],
      series: { field: app.byHost ? "host" : "status" }, window: { last: isoDur(DEFAULT_LAST) }, options: { style: "line" } };
  return { id: "runs", type: "state-timeline", time: { field: "time" }, row: { field: "convoy" }, state: { field: "status" },
    window: { last: isoDur(DEFAULT_LAST) } };
}

// ------------------------------------------------------------------ drawing

const FONT = "11px ui-monospace, Menlo, monospace";
const DIM = "#64748b";
const AXIS = "#334155";
const measure = (s: string) => ctx.measureText(s).width;

function text(s: string, x: number, y: number, col: string, align: CanvasTextAlign = "left", bold = false) {
  ctx.font = bold ? `bold ${FONT}` : FONT;
  ctx.fillStyle = col;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(s, x, y);
}

function legend(items: [string, Paint][], right: string) {
  let x = plotRect().x;
  for (const [name, p] of items) {
    if (p.kind === "mixed") hatch(x, 12, 10, 10);
    else {
      ctx.fillStyle = color(p);
      ctx.fillRect(x, 12, 10, 10);
    }
    text(name, x + 14, 17, "#cbd5e1");
    ctx.font = FONT;
    x += measure(name) + 30;
  }
  text(right, W - 16, 17, "#f8fafc", "right", true);
}

function yAxis(p: Plot, ymax: number, ystep: number, unit: string) {
  ctx.strokeStyle = AXIS;
  ctx.lineWidth = 1;
  for (let v = 0; v <= ymax + 1e-9; v += ystep) {
    const y = Math.round(p.y + (1 - v / ymax) * p.h) + 0.5;
    ctx.beginPath();
    ctx.moveTo(p.x, y);
    ctx.lineTo(p.x + p.w, y);
    ctx.stroke();
    text(v >= 1000 ? `${v / 1000}k` : `${v}`, p.x - 8, y, DIM, "right");
  }
  text(unit, p.x - 8, p.y - 14, DIM, "right");
}

function xAxis(p: Plot, x0: number, x1: number) {
  ctx.font = FONT;
  const { ticks, sec } = timeTicks(x0, x1, p.w, measure);
  ctx.strokeStyle = AXIS;
  for (const t of ticks) {
    const x = Math.round(p.x + ((t - x0) / (x1 - x0)) * p.w) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, p.y);
    ctx.lineTo(x, p.y + p.h + 4);
    ctx.stroke();
    text(sec ? hms(t) : hms(t).slice(0, 5), x, p.y + p.h + 14, DIM, "center");
  }
}

function hatch(x: number, y: number, w: number, h: number) {
  ctx.save();
  ctx.fillStyle = "#374151";
  ctx.fillRect(x, y, w, h);
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.strokeStyle = "#9ca3af";
  ctx.lineWidth = 1;
  for (let k = -h; k < w; k += 4) {
    ctx.beginPath();
    ctx.moveTo(x + k, y + h);
    ctx.lineTo(x + k + h, y);
    ctx.stroke();
  }
  ctx.restore();
}

type TipLine = { s: string; col?: string; bold?: boolean };
function tooltip(ax: number, ay: number, lines: TipLine[]) {
  ctx.font = FONT;
  const w = Math.max(...lines.map((l) => measure(l.s))) + 16;
  const h = lines.length * 16 + 10;
  let x = ax + 14;
  if (x + w > W - 4) x = ax - w - 14;
  const y = clamp(ay - h / 2, 4, H - h - 4);
  ctx.fillStyle = "#0f172aee";
  ctx.strokeStyle = "#475569";
  ctx.fillRect(x, y, w, h);
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  lines.forEach((l, i) => text(l.s, x + 8, y + 13 + i * 16, l.col ?? "#e2e8f0", "left", l.bold));
}

function ring(x: number, y: number, r: number, col: string, lw = 2) {
  ctx.strokeStyle = col;
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
}

function draw() {
  const r = viewport.getBoundingClientRect();
  dpr = window.devicePixelRatio || 1;
  if (W !== r.width || H !== r.height || canvas.width !== Math.round(r.width * dpr)) {
    W = r.width;
    H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#0b1020";
  ctx.fillRect(0, 0, W, H);
  if (app.tab === "bar") drawBars();
  else if (app.tab === "series") drawSeries();
  else drawTimeline();
  drawState();
}

function drawBars() {
  const p = plotRect();
  const bars = buildBars(app.barMany);
  const [bw, gap] = app.barMany ? BAR.many : BAR.status;
  const vis = barsVisible();
  app.barScroll = clamp(app.barScroll, 0, Math.max(0, bars.length - vis));
  const end = Math.min(bars.length, app.barScroll + vis);
  // The y domain spans every category, so scrolling never rescales.
  const max = Math.max(1, ...bars.map((b) => b.count)) * 1.1;
  const ystep = niceStep(max, 5);
  const ymax = Math.ceil(max / ystep) * ystep;
  legend(
    app.barMany ? [["count by convoy over convoys.log", { kind: "series", i: 0 }]] : STATUS.map((s, i) => [s, { kind: "status", i }] as [string, Paint]),
    `bars ${app.barScroll + 1}-${end} of ${bars.length}   gen ${src.generation}`,
  );
  yAxis(p, ymax, ystep, "count");
  let hovered = -1;
  if (app.hover && app.hover.y >= p.y && app.hover.y < p.y + p.h + 30) {
    const k = Math.floor((app.hover.x - p.x) / (bw + gap));
    if (k >= 0 && k < end - app.barScroll) hovered = app.barScroll + k;
  }
  // Heights in device pixels: the host's resolution.
  for (let pos = app.barScroll; pos < end; pos++) {
    const b = bars[pos]!;
    const x = p.x + (pos - app.barScroll) * (bw + gap) + gap / 2;
    const hDev = Math.round((b.count / ymax) * p.h * dpr);
    const h = hDev / dpr;
    ctx.fillStyle = color(b.paint);
    ctx.globalAlpha = hovered >= 0 && hovered !== pos ? 0.7 : 1;
    ctx.fillRect(x, p.y + p.h - h, bw, h);
    ctx.globalAlpha = 1;
    if (app.slices.has(b.key)) {
      ctx.strokeStyle = "#e879f9";
      ctx.lineWidth = 2;
      ctx.strokeRect(x - 1, p.y + p.h - h - 1, bw + 2, h + 2);
      text("●", x + bw / 2, p.y + p.h + 40, "#e879f9", "center");
    }
    if (pos === app.barFocus) {
      ctx.strokeStyle = "#f8fafc";
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 2]);
      ctx.strokeRect(x - 3, p.y + p.h - h - 3, bw + 6, h + 3);
      ctx.setLineDash([]);
    }
    if (!app.barMany) {
      text(String(b.count), x + bw / 2, p.y + p.h - h - 9, "#e2e8f0", "center");
      text(b.short, x + bw / 2, p.y + p.h + 14, pos === app.barFocus ? "#f8fafc" : DIM, "center", pos === app.barFocus);
    } else if (pos % 5 === 0 || pos === app.barFocus) {
      text(b.short, x + bw / 2, p.y + p.h + 14 + (pos === app.barFocus && pos % 5 ? 12 : 0), pos === app.barFocus ? "#f8fafc" : DIM, "center", pos === app.barFocus);
    }
  }
  if (app.barMany) {
    // The band axis's scroll state, as a grid scrollbar.
    const y = p.y + p.h + 48;
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(p.x, y, p.w, 6);
    ctx.fillStyle = "#64748b";
    ctx.fillRect(p.x + (app.barScroll / bars.length) * p.w, y, Math.max(6, (vis / bars.length) * p.w), 6);
  }
  const tipIdx = hovered >= 0 ? hovered : app.barFocus;
  const b = bars[tipIdx];
  if (b && tipIdx >= app.barScroll && tipIdx < end) {
    const total = bars.reduce((s, b) => s + b.count, 0);
    const x = p.x + (tipIdx - app.barScroll) * (bw + gap) + gap / 2 + bw;
    const lines: TipLine[] = [
      { s: b.label, bold: true },
      { s: `count  ${b.count}`, col: color(b.paint) },
      { s: `share  ${((b.count * 100) / Math.max(1, total)).toFixed(1)}%`, col: DIM },
      { s: `key    ${b.key}`, col: DIM },
    ];
    if (hovered >= 0 && hovered !== app.barFocus) lines.push({ s: "hovered", col: DIM });
    if (app.slices.has(b.key)) lines.push({ s: "picked (slice)", col: "#e879f9" });
    tooltip(x, p.y + p.h - ((b.count / ymax) * p.h) / 2, lines);
  }
}

function drawSeries() {
  const p = plotRect();
  const snap = seriesSnap();
  const focus = resolveTs(snap);
  const paused = app.wins[0]!.abs !== null;
  const lod = snap.raw ? `RAW ${snap.rows} rows` : `M4 ${(snap.rows / snap.cols).toFixed(1)} rows/px`;
  legend(snap.series.map((s) => [s.name, s.paint]), `${lod}   ${paused ? "PAUSED (0 for live)" : "LIVE"}`);
  yAxis(p, snap.ymax, snap.ystep, "ms");
  xAxis(p, snap.x0, snap.x1);
  ctx.save();
  ctx.beginPath();
  ctx.rect(p.x, p.y, p.w, p.h);
  ctx.clip();
  // Threshold step 0.
  if (THRESHOLD < snap.ymax) {
    const y = p.y + (1 - THRESHOLD / snap.ymax) * p.h;
    ctx.strokeStyle = color({ kind: "threshold", i: 0 });
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(p.x, y);
    ctx.lineTo(p.x + p.w, y);
    ctx.stroke();
    ctx.setLineDash([]);
    text(`${THRESHOLD} ms`, p.x + p.w - 4, y - 8, color({ kind: "threshold", i: 0 }), "right");
  }
  // Marks are in device pixels; one CSS unit is dpr of them.
  const X = (m: number) => p.x + m / dpr;
  const Y = (m: number) => p.y + m / dpr;
  ctx.lineWidth = 1 / dpr;
  for (const s of snap.series) {
    ctx.strokeStyle = color(s.paint);
    ctx.fillStyle = color(s.paint);
    ctx.lineWidth = snap.raw ? 1.25 : 1 / dpr;
    ctx.beginPath();
    let prev: SMark | null = null;
    for (const m of s.marks) {
      if (prev && !m.brk) {
        ctx.moveTo(X(prev.x), Y(prev.yLast));
        ctx.lineTo(X(m.x), Y(m.yFirst));
      }
      if (!snap.raw) {
        ctx.moveTo(X(m.x), Y(m.yMin));
        ctx.lineTo(X(m.x), Y(m.yMax) + 1 / dpr);
      }
      prev = m;
    }
    ctx.stroke();
    if (snap.raw) for (const m of s.marks) ctx.fillRect(X(m.x) - 1.5, Y(m.yFirst) - 1.5, 3, 3);
  }
  // Flags: picked, hovered, focused.
  for (const s of snap.series)
    for (const m of s.marks) if (app.picks.has(m.key) || app.slices.has(m.key)) ring(X(m.x), Y(m.yLast), 5, "#e879f9");
  let tipT: number | null = null;
  let tipSi = -1;
  if (app.hover && app.hover.x >= p.x && app.hover.x < p.x + p.w && app.hover.y >= p.y && app.hover.y < p.y + p.h) {
    // Nearest-x mode: every series' value at the pointer's x.
    tipT = snap.x0 + ((app.hover.x - p.x) / p.w) * (snap.x1 - snap.x0);
    ctx.strokeStyle = "#94a3b866";
    ctx.beginPath();
    ctx.moveTo(app.hover.x + 0.5, p.y);
    ctx.lineTo(app.hover.x + 0.5, p.y + p.h);
    ctx.stroke();
  }
  if (focus) {
    const m = snap.series[focus[0]]!.marks[focus[1]]!;
    ring(X(m.x), Y(m.yLast), 6, "#f8fafc", 2);
    if (tipT === null) {
      tipT = m.t0;
      tipSi = focus[0];
    }
  }
  ctx.restore();
  if (app.drag) {
    ctx.fillStyle = app.drag.shift ? "#e879f933" : "#fbbf2433";
    ctx.fillRect(Math.min(app.drag.x0, app.drag.x), p.y, Math.abs(app.drag.x - app.drag.x0), p.h);
  }
  if (tipT !== null) {
    const lines: TipLine[] = [];
    let ax = 0;
    let ay = p.y + p.h / 2;
    for (const [i, s] of snap.series.entries()) {
      if (!s.marks.length) continue;
      const n = s.marks[nearest(s.marks.map((k) => k.t0), tipT)]!;
      if (Math.abs(n.t0 - tipT) > snap.col * 8) continue;
      if (!lines.length) lines.push({ s: snap.raw ? hmsf(n.t0) : `${hmsf(n.t0)} to ${hmsf(n.t1)}`, bold: true });
      const val = n.n === 1 ? `${n.v} ms` : `${n.v} ms (${n.vmin} to ${n.vmax}, ${n.n} rows)`;
      lines.push({ s: `${i === tipSi ? "▶" : " "} ${s.name.padEnd(9)} ${val}`, col: color(s.paint), bold: i === tipSi });
      ctx.fillStyle = color(s.paint);
      ctx.beginPath();
      ctx.arc(X(n.x), Y(n.yLast), 3, 0, Math.PI * 2);
      ctx.fill();
      ax = X(n.x);
      if (i === tipSi || tipSi < 0) ay = Y(n.yLast);
    }
    if (focus && tipSi >= 0) lines.push({ s: `key ${snap.series[focus[0]]!.marks[focus[1]]!.key}`, col: DIM });
    if (lines.length) tooltip(ax, ay, lines);
  }
}

function drawTimeline() {
  const p = plotRect();
  const vis = Math.floor(p.h / ROW_H);
  app.tlScroll = clamp(app.tlScroll, 0, N - vis);
  const [x0, x1, col] = tlRange();
  const paused = app.wins[1]!.abs !== null;
  legend(
    [...STATUS.map((s, i) => [s, { kind: "status", i }] as [string, Paint]), ["mixed", { kind: "mixed" }]],
    `rows ${app.tlScroll + 1}-${app.tlScroll + vis} of ${N}   col ${secs(col)}   ${paused ? "PAUSED (0 for live)" : "LIVE"}`,
  );
  xAxis({ ...p, h: vis * ROW_H }, x0, x1);
  const focus = resolveTl();
  let hover: { row: number; r: TRect; y: number } | null = null;
  for (let i = 0; i < vis && app.tlScroll + i < N; i++) {
    const row = app.tlScroll + i;
    const y = p.y + i * ROW_H;
    const cv = src.convoys[row]!;
    if (row === app.tlRow) {
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(0, y, p.x - 4, ROW_H);
    }
    text(`${cv.key} ${cv.name}`, 10, y + ROW_H / 2, row === app.tlRow ? "#f8fafc" : DIM, "left", row === app.tlRow);
    const rects = row === app.tlRow && focus ? focus[0] : tlRects(row);
    for (const r of rects) {
      const rx = p.x + r.c0 / dpr;
      const rw = (r.c1 - r.c0) / dpr;
      if (r.mixed) hatch(rx, y + 2, rw, ROW_H - 4);
      else {
        ctx.fillStyle = color(r.paint);
        ctx.fillRect(rx, y + 2, rw, ROW_H - 4);
      }
      if (app.picks.has(r.key) || app.slices.has(r.key)) {
        ctx.strokeStyle = "#e879f9";
        ctx.lineWidth = 2;
        ctx.strokeRect(rx + 1, y + 2, rw - 2, ROW_H - 4);
      }
      if (rw > 70 && !r.mixed) text(STATUS[r.status]!, rx + 4, y + ROW_H / 2, "#0b1020");
      if (app.hover && app.hover.y >= y && app.hover.y < y + ROW_H && app.hover.x >= rx && app.hover.x < rx + rw) hover = { row, r, y };
    }
  }
  if (focus && app.tlRow >= app.tlScroll && app.tlRow < app.tlScroll + vis) {
    const r = focus[0][focus[1]]!;
    const y = p.y + (app.tlRow - app.tlScroll) * ROW_H;
    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = 2;
    ctx.strokeRect(p.x + r.c0 / dpr - 1, y + 1, (r.c1 - r.c0) / dpr + 2, ROW_H - 2);
  }
  if (app.drag) {
    ctx.fillStyle = "#fbbf2433";
    ctx.fillRect(Math.min(app.drag.x0, app.drag.x), p.y, Math.abs(app.drag.x - app.drag.x0), vis * ROW_H);
  }
  const tip = hover ?? (focus ? { row: app.tlRow, r: focus[0][focus[1]]!, y: p.y + (app.tlRow - app.tlScroll) * ROW_H } : null);
  if (tip) {
    const cv = src.convoys[tip.row]!;
    const r = tip.r;
    const lines: TipLine[] = [{ s: `${cv.key} ${cv.name}`, bold: true }];
    if (r.mixed) {
      lines.push({ s: `mixed: ${r.changes} changes, last ${STATUS[r.status]}`, col: "#9ca3af" });
      lines.push({ s: `${hmsf(r.t0)} to ${hmsf(r.t1)}`, col: DIM });
    } else {
      lines.push({ s: STATUS[r.status]!, col: color(r.paint), bold: true });
      lines.push({ s: `${hms(r.t0)} to ${hms(r.t1)} (${secs(r.t1 - r.t0)})`, col: DIM });
    }
    lines.push({ s: `key ${r.key}`, col: DIM });
    tooltip(p.x + (r.c0 + r.c1) / 2 / dpr, tip.y + ROW_H / 2, lines);
  }
}

function drawState() {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const out: string[] = [];
  const h = (s: string) => out.push(`<span class="h">${s}</span>`);
  h(`chart over ${app.tab === "bar" && !app.barMany ? "convoys" : "convoys.log"}`);
  out.push(esc(JSON.stringify(spec(), null, 1)));
  const w = winIdx();
  if (w >= 0) {
    const win = app.wins[w]!;
    const [x0, x1, col] = w === 0 ? (() => { const s = seriesSnap(); return [s.x0, s.x1, s.col]; })() : tlRange();
    h("window");
    out.push(JSON.stringify(winJson(win)));
    out.push(`[${hmsf(x0)}, ${hmsf(x1)}) column ${secs(col)}`);
    if (!win.abs) out.push(`next edge ${hmsf(x1 + col)}, now ${hmsf(now)}`);
    out.push(`paused: ${win.abs !== null}`);
    h("level of detail");
    if (w === 0) {
      const s = seriesSnap();
      out.push(s.raw ? `raw rows: ${s.rows} <= 4 x ${s.cols} px columns` : `M4 buckets: ${s.rows} rows > 4 x ${s.cols} px columns`);
      out.push(`${s.series.reduce((n, x) => n + x.marks.length, 0)} marks at dpr ${dpr}`);
    } else {
      out.push(`last state per px column (${cols(plotRect())} at dpr ${dpr}); a column holding a whole run is mixed`);
    }
  } else {
    h("band axis");
    out.push(`${buildBars(app.barMany).length} bars, window ${app.barScroll}..${app.barScroll + barsVisible()} (fixed width)`);
  }
  h("focus");
  out.push(
    esc(
      app.tab === "bar"
        ? buildBars(app.barMany)[app.barFocus]?.key ?? "none"
        : app.tab === "series"
          ? app.tsFocus?.key ?? "none"
          : app.tlFocus?.key ?? "none",
    ),
  );
  h("picks (rows)");
  out.push(esc(JSON.stringify([...app.picks])));
  h("slices");
  out.push(esc(JSON.stringify([...app.slices])));
  h("last action");
  out.push(esc(app.lastAction));
  h("last Effect");
  out.push(esc(app.lastEffect));
  h("source");
  out.push(`${DAY} gen ${src.generation}, ${src.log.length} log rows`);
  out.push(esc(src.notice));
  statePane.innerHTML = out.join("\n");
  statusBar.textContent =
    "1/2/3 chart · b bars by convoy · s series by host · arrows focus · shift+arrows pan · +/- zoom · 0 live · Home/End · Space pick · Enter activate · Esc clear · drag zoom · shift-drag pick · wheel zoom (timeline: ctrl-wheel) · shift-wheel pan";
}

// ------------------------------------------------------------------ the harness and input

function renderHarness() {
  const btn = (label: string, on: boolean, fn: () => void) => {
    const b = document.createElement("button");
    b.textContent = label;
    if (on) b.className = "on";
    b.onclick = () => {
      fn();
      act(`harness: ${label}`);
      viewport.focus();
    };
    return b;
  };
  harness.replaceChildren();
  const title = document.createElement("b");
  title.textContent = "PROTOTYPE #468";
  harness.append(title);
  const g1 = document.createElement("span");
  g1.className = "grp";
  g1.append(
    btn("1 Bar", app.tab === "bar", () => (app.tab = "bar")),
    btn("2 Time series", app.tab === "series", () => (app.tab = "series")),
    btn("3 State timeline", app.tab === "timeline", () => (app.tab = "timeline")),
  );
  const g2 = document.createElement("span");
  g2.className = "grp";
  if (app.tab === "bar") g2.append(btn("by status", !app.barMany, () => setMany(false)), btn("by convoy (300)", app.barMany, () => setMany(true)));
  if (app.tab === "series") g2.append(btn("series: status", !app.byHost, () => setHost(false)), btn("series: host", app.byHost, () => setHost(true)));
  if (app.tab !== "bar") g2.append(btn("Live", app.wins[winIdx()]!.abs === null, goLive));
  harness.append(g1, g2);
}
function setMany(v: boolean) {
  app.barMany = v;
  app.barFocus = v ? 0 : 1;
  app.barScroll = 0;
}
function setHost(v: boolean) {
  app.byHost = v;
  app.tsFocus = null;
}

function act(label: string) {
  app.lastAction = label;
  renderHarness();
  draw();
}

viewport.addEventListener("keydown", (e) => {
  const k = e.key;
  let handled = true;
  if (k === "1") app.tab = "bar";
  else if (k === "2") app.tab = "series";
  else if (k === "3") app.tab = "timeline";
  else if (k === "b") setMany(!app.barMany);
  else if (k === "s") setHost(!app.byHost);
  else if (k === "+" || k === "=") zoomAt(0.5, null);
  else if (k === "-" || k === "_") zoomAt(2, null);
  else if (k === "0") goLive();
  else if (k === "ArrowLeft" && e.shiftKey) pan(-0.1);
  else if (k === "ArrowRight" && e.shiftKey) pan(0.1);
  else if (k === "ArrowLeft" || k === "h") stepX(-1);
  else if (k === "ArrowRight" || k === "l") stepX(1);
  else if (k === "ArrowUp" || k === "k") stepY(-1);
  else if (k === "ArrowDown" || k === "j") stepY(1);
  else if (k === "PageUp") stepY(-10);
  else if (k === "PageDown") stepY(10);
  else if (k === "Home") stepX(-1e9);
  else if (k === "End") stepX(1e9);
  else if (k === " ") pick();
  else if (k === "Enter") activate();
  else if (k === "Escape") {
    app.picks.clear();
    app.slices.clear();
    app.lastEffect = JSON.stringify({ PicksChanged: [], SlicesChanged: [] });
  } else handled = false;
  if (handled) {
    e.preventDefault();
    act(`key ${k === " " ? "Space" : k}${e.shiftKey && k.length > 1 ? " +shift" : ""}`);
  }
});

const local = (e: MouseEvent) => {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
};
const timeAt = (x: number) => {
  const p = plotRect();
  const [x0, x1] = curRange();
  return x0 + ((x - p.x) / p.w) * (x1 - x0);
};

canvas.addEventListener("mousemove", (e) => {
  app.hover = local(e);
  if (app.drag) app.drag.x = app.hover.x;
  draw();
});
canvas.addEventListener("mouseleave", () => {
  app.hover = null;
  draw();
});
canvas.addEventListener("mousedown", (e) => {
  viewport.focus();
  const p = plotRect();
  const at = local(e);
  if (app.tab !== "bar" && at.x >= p.x && at.x < p.x + p.w) app.drag = { x0: at.x, x: at.x, shift: e.shiftKey };
  else clickFocus(at);
  e.preventDefault();
});
window.addEventListener("mouseup", (e) => {
  const d = app.drag;
  if (!d) return;
  app.drag = null;
  const at = local(e);
  if (Math.abs(at.x - d.x0) < 4) {
    clickFocus(at);
    return act("click");
  }
  const [ta, tb] = [timeAt(Math.min(d.x0, at.x)), timeAt(Math.max(d.x0, at.x))];
  if (d.shift) pickRange(ta, tb);
  else setAbs(ta, tb);
  act(`${d.shift ? "shift-drag" : "drag"} ${hms(ta)}..${hms(tb)}`);
});

/** A click focuses the mark under the pointer (nearest mark mode). */
function clickFocus(at: { x: number; y: number }) {
  const p = plotRect();
  if (app.tab === "bar") {
    const [bw, gap] = app.barMany ? BAR.many : BAR.status;
    const k = Math.floor((at.x - p.x) / (bw + gap));
    if (k >= 0 && k < barsVisible()) app.barFocus = clamp(app.barScroll + k, 0, buildBars(app.barMany).length - 1);
  } else if (app.tab === "series") {
    const snap = seriesSnap();
    let best: { si: number; m: SMark; d: number } | null = null;
    for (const [si, s] of snap.series.entries())
      for (const m of s.marks) {
        const d = Math.hypot(p.x + m.x / dpr - at.x, p.y + m.yLast / dpr - at.y);
        if (!best || d < best.d) best = { si, m, d };
      }
    if (best) app.tsFocus = { si: best.si, key: best.m.key, t: best.m.t0 };
  } else {
    const row = app.tlScroll + Math.floor((at.y - p.y) / ROW_H);
    if (row >= 0 && row < N) {
      app.tlRow = row;
      app.tlFocus = { key: "", t: timeAt(at.x) };
    }
  }
  act("click");
}

canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const at = local(e);
    if (app.tab === "bar") {
      app.barScroll += Math.sign(e.deltaX || e.deltaY) * 3;
      return act("wheel scroll bars");
    }
    if (app.tab === "timeline" && !e.ctrlKey && !e.altKey && !e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      app.tlScroll += Math.sign(e.deltaY) * 3;
      return act("wheel scroll rows");
    }
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      pan(Math.sign(e.deltaX || e.deltaY) * 0.05);
      return act("shift-wheel pan");
    }
    zoomAt(Math.exp(e.deltaY * 0.002), timeAt(at.x));
    act("wheel zoom");
  },
  { passive: false },
);
window.addEventListener("resize", () => draw());

// The live clock: rows upsert every STEP_MS; one redraw per step.
const t0 = performance.now();
setInterval(() => {
  now = START + (performance.now() - t0);
  let changed = false;
  while (nextStep <= now) {
    step(nextStep);
    nextStep += STEP_MS;
    changed = true;
  }
  if (changed) draw();
}, 50);

renderHarness();
draw();
viewport.focus();
