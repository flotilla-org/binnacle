//! PROTOTYPE (#468), throwaway: a bar chart, a time series and a state
//! timeline in a terminal, for the Map: charts over row sources (#457). The
//! chart core and the described source are both faked in this file: about
//! 300 convoys with a `status`, an `updated_at` and a `latency_ms` sampled per
//! event, a `convoys.log` table with one row per event, and a timer that
//! upserts a few rows four times a second. Marks are computed in dots (the
//! host's units at its resolution: braille or octant 2x4 per cell, half
//! blocks 1x2) and drawn through ratatui's `Canvas`. Nothing here is in the
//! core. `--dump` prints scripted scenes from a TestBackend instead.

use std::collections::BTreeSet;
use std::io;
use std::time::{Duration, Instant};

use ratatui::buffer::Buffer;
use ratatui::crossterm::event::{
    self, DisableMouseCapture, EnableMouseCapture, Event, KeyCode, KeyEvent, KeyEventKind,
    KeyModifiers, MouseButton, MouseEvent, MouseEventKind,
};
use ratatui::crossterm::execute;
use ratatui::layout::Rect;
use ratatui::style::{Color, Modifier, Style};
use ratatui::symbols::Marker;
use ratatui::widgets::canvas::{Canvas, Line as CLine, Points};
use ratatui::widgets::{Block, Clear, Widget};
use serde_json::{Value, json};

/// How often the fake source upserts rows.
const STEP_MS: i64 = 250;
/// The sim clock starts at 14:30:00 on the day below, with 30 minutes of history.
const START: i64 = (14 * 3600 + 30 * 60) * 1000;
const HISTORY: i64 = 30 * 60_000;
const DAY: &str = "2026-12-10 UTC";
/// The spec's default window for both time charts.
const DEFAULT_LAST: i64 = 10 * 60_000;
const THRESHOLD_MS: f64 = 800.0;
const N: usize = 300;

// ------------------------------------------------------------------ the fake source

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_f491_4f6c_dd1d)
    }
    fn f(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
    fn gauss(&mut self) -> f64 {
        let (a, b) = (self.f().max(1e-9), self.f());
        (-2.0 * a.ln()).sqrt() * (std::f64::consts::TAU * b).cos()
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Status {
    Queued,
    Running,
    Blocked,
    Delivered,
    Failed,
}
const STATUSES: [Status; 5] = [
    Status::Queued,
    Status::Running,
    Status::Blocked,
    Status::Delivered,
    Status::Failed,
];
impl Status {
    fn name(self) -> &'static str {
        match self {
            Status::Queued => "queued",
            Status::Running => "running",
            Status::Blocked => "blocked",
            Status::Delivered => "delivered",
            Status::Failed => "failed",
        }
    }
    fn idx(self) -> usize {
        self as usize
    }
    fn next(self, r: f64) -> Status {
        use Status::*;
        match self {
            Queued if r < 0.6 => Running,
            Running if r < 0.15 => Blocked,
            Running if r < 0.4 => Delivered,
            Running if r < 0.46 => Failed,
            Blocked if r < 0.6 => Running,
            Blocked if r < 0.75 => Failed,
            Delivered if r < 0.35 => Queued,
            Failed if r < 0.5 => Queued,
            s => s,
        }
    }
}

const HOSTS: [&str; 5] = ["harwich", "leith", "bristol", "hull", "oban"];
const ADJ: [&str; 20] = [
    "amber", "brisk", "cobalt", "dusky", "eager", "fallow", "gilded", "hazel", "ivory", "jade",
    "keen", "lunar", "misty", "noble", "ochre", "pale", "quiet", "russet", "slate", "tawny",
];
const ANIMAL: [&str; 15] = [
    "otter", "heron", "gannet", "seal", "puffin", "tern", "skua", "eider", "curlew", "plover",
    "osprey", "dunlin", "godwit", "petrel", "fulmar",
];

struct Convoy {
    key: String,
    name: String,
    host: usize,
    status: Status,
    status_since: i64,
    updated_at: i64,
    latency_ms: f64,
    /// State runs: (start, status, seq of the log row that started it).
    runs: Vec<(i64, Status, u32)>,
    seq: u32,
}

/// One row of `convoys.log`, keyed by (convoy, seq).
struct Ev {
    convoy: usize,
    seq: u32,
    t: i64,
    status: Status,
    host: usize,
    latency: f64,
}

struct Source {
    convoys: Vec<Convoy>,
    log: Vec<Ev>,
    rng: Rng,
    pending: Vec<(i64, usize)>,
    generation: u64,
    notice: String,
}

impl Source {
    fn new(now: i64) -> Source {
        let mut rng = Rng(0x5eed_c0ff_ee12_3457);
        let start = now - HISTORY;
        let convoys = (0..N)
            .map(|i| {
                let status = STATUSES[rng.below(5)];
                let t0 = start - rng.below(60_000) as i64;
                Convoy {
                    key: format!("cv-{i:03}"),
                    name: format!("{}-{}", ADJ[i % 20], ANIMAL[i / 20]),
                    host: rng.below(5),
                    status,
                    status_since: t0,
                    updated_at: t0,
                    latency_ms: 0.0,
                    runs: vec![(t0, status, 0)],
                    seq: 0,
                }
            })
            .collect();
        let mut src = Source {
            convoys,
            log: Vec::new(),
            rng,
            pending: Vec::new(),
            generation: 0,
            notice: String::new(),
        };
        let mut t = start;
        while t < now {
            t += STEP_MS;
            src.step(t);
        }
        src
    }

    /// Upserts a few rows: each is a new log row (a latency sample) and an
    /// update to its convoy, sometimes a state change.
    fn step(&mut self, t_end: i64) {
        let mut evs: Vec<(i64, usize)> = Vec::new();
        for _ in 0..2 + self.rng.below(3) {
            let t = t_end - STEP_MS + 1 + self.rng.below(STEP_MS as usize) as i64;
            evs.push((t, self.rng.below(N)));
        }
        self.pending.retain(|&(t, c)| {
            if t <= t_end {
                evs.push((t, c));
                false
            } else {
                true
            }
        });
        evs.sort();
        let mut changed = Vec::new();
        for &(t, c) in &evs {
            self.apply(t, c);
            changed.push(self.convoys[c].key.clone());
        }
        self.generation += 1;
        self.notice = format!(
            "ContentChanged convoys [{}]; Inserted convoys.log x{}",
            changed.join(", "),
            evs.len()
        );
    }

    fn apply(&mut self, t: i64, c: usize) {
        let r = self.rng.f();
        let g = self.rng.gauss();
        let cv = &mut self.convoys[c];
        let new = cv.status.next(r);
        cv.seq += 1;
        if new != cv.status {
            cv.status = new;
            cv.status_since = t;
            cv.runs.push((t, new, cv.seq));
            if new == Status::Blocked {
                // Blocked runs tend to be short: a follow-up comes soon.
                self.pending.push((t + 600 + (r * 9000.0) as i64 % 3500, c));
            }
        }
        let base = [140.0, 180.0, 260.0, 110.0, 330.0][cv.host];
        let factor = match new {
            Status::Queued => 0.5,
            Status::Running => 1.0,
            Status::Blocked => 2.6,
            Status::Delivered => 0.8,
            Status::Failed => 1.8,
        };
        let spike = if cv.host == 4 && (t / 60_000) % 7 == 3 {
            2.5
        } else {
            1.0
        };
        let latency = (base * factor * spike * (0.3 * g).exp()).round();
        cv.updated_at = t;
        cv.latency_ms = latency;
        self.log.push(Ev {
            convoy: c,
            seq: cv.seq,
            t,
            status: new,
            host: cv.host,
            latency,
        });
    }

    fn ev_key(&self, e: &Ev) -> String {
        format!("{}#{}", self.convoys[e.convoy].key, e.seq)
    }
}

// ------------------------------------------------------------------ formatting and ticks

fn hms(t: f64) -> String {
    let s = (t / 1000.0).floor() as i64;
    format!(
        "{:02}:{:02}:{:02}",
        s.div_euclid(3600) % 24,
        s.div_euclid(60) % 60,
        s.rem_euclid(60)
    )
}
fn hmsf(t: f64) -> String {
    format!("{}.{}", hms(t), ((t / 100.0).floor() as i64).rem_euclid(10))
}
fn hm(t: f64) -> String {
    hms(t)[..5].to_string()
}
fn iso_dur(ms: f64) -> String {
    let s = (ms / 1000.0).round() as i64;
    let (h, m, s) = (s / 3600, s / 60 % 60, s % 60);
    let mut out = "PT".to_string();
    if h > 0 {
        out += &format!("{h}H");
    }
    if m > 0 {
        out += &format!("{m}M");
    }
    if s > 0 || out == "PT" {
        out += &format!("{s}S");
    }
    out
}
fn secs(ms: f64) -> String {
    if ms < 1000.0 {
        format!("{ms:.0} ms")
    } else if ms < 10_000.0 {
        format!("{:.1} s", ms / 1000.0)
    } else if ms < 120_000.0 {
        format!("{:.0} s", ms / 1000.0)
    } else {
        format!("{:.1} min", ms / 60_000.0)
    }
}

/// A 1, 2 or 5 times a power of ten step giving about `n` ticks up to `max`.
fn nice_step(max: f64, n: f64) -> f64 {
    let raw = (max / n).max(1e-9);
    let mag = 10f64.powf(raw.log10().floor());
    let norm = raw / mag;
    let k = if norm <= 1.0 {
        1.0
    } else if norm <= 2.0 {
        2.0
    } else if norm <= 5.0 {
        5.0
    } else {
        10.0
    };
    k * mag
}

/// Time ticks on round clock steps, chosen so the labels fit `cells` wide.
fn time_ticks(x0: f64, x1: f64, cells: f64) -> (Vec<f64>, bool) {
    const STEPS: [f64; 16] = [
        1e3, 2e3, 5e3, 10e3, 15e3, 30e3, 60e3, 120e3, 300e3, 600e3, 900e3, 1800e3, 3600e3, 7200e3,
        10800e3, 21600e3,
    ];
    let mut chosen = *STEPS.last().unwrap();
    for s in STEPS {
        let lw = if s >= 60e3 { 5.0 } else { 8.0 };
        if s / (x1 - x0) * cells >= lw + 3.0 {
            chosen = s;
            break;
        }
    }
    let mut t = (x0 / chosen).ceil() * chosen;
    let mut out = Vec::new();
    while t < x1 {
        out.push(t);
        t += chosen;
    }
    (out, chosen < 60e3)
}

fn tick_label(t: f64, seconds: bool) -> String {
    if seconds { hms(t) } else { hm(t) }
}

// ------------------------------------------------------------------ the fake chart core

/// Semantic paint: the adapter maps it to a colour per theme.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Paint {
    /// A status category (bars by status, series by status, state runs).
    Status(usize),
    /// A host series.
    Host(usize),
    /// The single series of a one-value bar chart.
    Series(usize),
    /// A threshold step.
    Threshold(usize),
    /// A state-timeline column holding more than one run.
    Mixed,
}

fn color(p: Paint) -> Color {
    match p {
        Paint::Status(i) => [
            Color::Blue,
            Color::Cyan,
            Color::Yellow,
            Color::Green,
            Color::Red,
        ][i],
        Paint::Host(i) => [
            Color::Magenta,
            Color::LightBlue,
            Color::LightGreen,
            Color::LightYellow,
            Color::LightRed,
        ][i],
        Paint::Series(_) => Color::LightCyan,
        Paint::Threshold(_) => Color::LightRed,
        Paint::Mixed => Color::Gray,
    }
}

/// The time window: relative (live) or absolute (paused).
#[derive(Clone, Copy)]
struct Win {
    last: f64,
    abs: Option<(f64, f64)>,
}
impl Win {
    fn live() -> Win {
        Win {
            last: DEFAULT_LAST as f64,
            abs: None,
        }
    }
    /// (start, end, column width). A live window's edges snap to column
    /// edges, so columns stay fixed in time and it only moves when now
    /// crosses the next edge.
    fn range(&self, now: i64, cols: usize) -> (f64, f64, f64) {
        match self.abs {
            Some((a, b)) => (a, b, (b - a) / cols as f64),
            None => {
                let col = self.last / cols as f64;
                let end = (now as f64 / col).ceil() * col;
                (end - self.last, end, col)
            }
        }
    }
    fn json(&self) -> Value {
        match self.abs {
            None => json!({"last": iso_dur(self.last)}),
            Some((a, b)) => json!({"from": hmsf(a), "to": hmsf(b)}),
        }
    }
}

/// A time series mark: a raw row or an M4 bucket, in dots (y down).
#[derive(Clone)]
struct SMark {
    x: f64,
    y_first: f64,
    y_last: f64,
    y_min: f64,
    y_max: f64,
    brk: bool,
    key: String,
    t0: f64,
    t1: f64,
    v: f64,
    vmin: f64,
    vmax: f64,
    n: usize,
}

struct SSeries {
    name: String,
    paint: Paint,
    marks: Vec<SMark>,
}

struct SeriesSnap {
    x0: f64,
    x1: f64,
    col: f64,
    cols: usize,
    dots_h: usize,
    rows: usize,
    raw: bool,
    ymax: f64,
    ystep: f64,
    series: Vec<SSeries>,
}

fn build_series(
    src: &Source,
    by_host: bool,
    win: &Win,
    now: i64,
    cols: usize,
    dots_h: usize,
) -> SeriesSnap {
    let (x0, x1, col) = win.range(now, cols);
    let lo = src.log.partition_point(|e| (e.t as f64) < x0);
    let hi = src.log.partition_point(|e| (e.t as f64) < x1);
    let evs = &src.log[lo..hi];
    let rows = evs.len();
    let raw = rows <= 4 * cols;
    let vmax = evs.iter().map(|e| e.latency).fold(100.0, f64::max) * 1.05;
    let ystep = nice_step(vmax, 4.0);
    let ymax = (vmax / ystep).ceil() * ystep;
    let ydot = |v: f64| (1.0 - v / ymax) * (dots_h as f64 - 1.0);
    let nseries = 5;
    let mut series: Vec<SSeries> = (0..nseries)
        .map(|i| SSeries {
            name: if by_host {
                HOSTS[i].to_string()
            } else {
                STATUSES[i].name().to_string()
            },
            paint: if by_host {
                Paint::Host(i)
            } else {
                Paint::Status(i)
            },
            marks: Vec::new(),
        })
        .collect();
    let sidx = |e: &Ev| if by_host { e.host } else { e.status.idx() };
    if raw {
        for e in evs {
            let y = ydot(e.latency);
            let t = e.t as f64;
            series[sidx(e)].marks.push(SMark {
                x: (t - x0) / col,
                y_first: y,
                y_last: y,
                y_min: y,
                y_max: y,
                brk: false,
                key: src.ev_key(e),
                t0: t,
                t1: t,
                v: e.latency,
                vmin: e.latency,
                vmax: e.latency,
                n: 1,
            });
        }
        // Lines break where neighbours are over twice the median spacing apart.
        for s in &mut series {
            let mut gaps: Vec<f64> = s.marks.windows(2).map(|w| w[1].t0 - w[0].t0).collect();
            gaps.sort_by(f64::total_cmp);
            let median = gaps.get(gaps.len() / 2).copied().unwrap_or(f64::MAX);
            for i in 1..s.marks.len() {
                s.marks[i].brk = s.marks[i].t0 - s.marks[i - 1].t0 > 2.0 * median;
            }
            if let Some(m) = s.marks.first_mut() {
                m.brk = true;
            }
        }
    } else {
        // M4: first, last, minimum and maximum per dot column.
        for e in evs {
            let c = (((e.t as f64) - x0) / col).floor().max(0.0);
            let s = &mut series[sidx(e)];
            let t0 = x0 + c * col;
            let v = e.latency;
            match s.marks.last_mut() {
                Some(m) if m.t0 == t0 => {
                    m.v = v;
                    m.vmin = m.vmin.min(v);
                    m.vmax = m.vmax.max(v);
                    m.n += 1;
                }
                _ => {
                    let brk = s.marks.last().is_none_or(|m| m.t0 < t0 - col * 1.5);
                    s.marks.push(SMark {
                        x: c,
                        y_first: ydot(v),
                        y_last: 0.0,
                        y_min: 0.0,
                        y_max: 0.0,
                        brk,
                        key: format!(
                            "{}={}/t@{}",
                            if by_host { "host" } else { "status" },
                            s.name,
                            hmsf(t0)
                        ),
                        t0,
                        t1: t0 + col,
                        v,
                        vmin: v,
                        vmax: v,
                        n: 1,
                    });
                }
            }
        }
        for s in &mut series {
            for m in &mut s.marks {
                m.y_last = ydot(m.v);
                m.y_min = ydot(m.vmax);
                m.y_max = ydot(m.vmin);
            }
        }
    }
    SeriesSnap {
        x0,
        x1,
        col,
        cols,
        dots_h,
        rows,
        raw,
        ymax,
        ystep,
        series,
    }
}

struct Bar {
    key: String,
    label: String,
    short: String,
    count: usize,
    paint: Paint,
}

fn build_bars(src: &Source, many: bool) -> Vec<Bar> {
    if many {
        src.convoys
            .iter()
            .map(|c| Bar {
                key: format!("convoy={}", c.key),
                label: format!("{} {}", c.key, c.name),
                short: c.key[3..].to_string(),
                count: c.seq as usize,
                paint: Paint::Series(0),
            })
            .collect()
    } else {
        STATUSES
            .iter()
            .map(|s| Bar {
                key: format!("status={}", s.name()),
                label: s.name().to_string(),
                short: s.name().to_string(),
                count: src.convoys.iter().filter(|c| c.status == *s).count(),
                paint: Paint::Status(s.idx()),
            })
            .collect()
    }
}

/// A state run (or a merged run of mixed columns) in dot columns.
#[derive(Clone)]
struct TRect {
    c0: usize,
    c1: usize,
    paint: Paint,
    key: String,
    t0: f64,
    t1: f64,
    status: Status,
    changes: usize,
    mixed: bool,
}

/// One convoy's row: the last state per dot column, with columns holding
/// more than one run merged and marked mixed.
fn build_row(src: &Source, c: usize, x0: f64, col: f64, cols: usize, now: f64) -> Vec<TRect> {
    let cv = &src.convoys[c];
    let runs = &cv.runs;
    let mut out: Vec<TRect> = Vec::new();
    for k in 0..cols {
        let (a, b) = (x0 + k as f64 * col, x0 + (k + 1) as f64 * col);
        if a >= now {
            break;
        }
        // Runs overlapping [a, b).
        let first = runs
            .partition_point(|r| (r.0 as f64) <= a)
            .saturating_sub(1);
        let last = runs.partition_point(|r| (r.0 as f64) < b);
        if last == 0 {
            continue;
        }
        let n = last - first;
        let (rs, st, seq) = runs[last - 1];
        // Mixed only when a run starts and ends inside the column (too
        // narrow to draw); a plain boundary shows the state at column end.
        // Overlapping runs between the first and last lie wholly inside.
        let mixed = n >= 3;
        let paint = if mixed {
            Paint::Mixed
        } else {
            Paint::Status(st.idx())
        };
        let run_end = runs.get(last).map(|r| r.0 as f64).unwrap_or(now);
        match out.last_mut() {
            Some(r)
                if r.c1 == k
                    && r.paint == paint
                    && (mixed || r.key.ends_with(&format!("#{seq}"))) =>
            {
                r.c1 = k + 1;
                r.changes += n - 1;
                r.status = st;
                if !mixed {
                    r.t1 = run_end;
                } else {
                    r.t1 = b;
                }
            }
            _ => out.push(TRect {
                c0: k,
                c1: k + 1,
                paint,
                key: if mixed {
                    format!("convoy={}/t@{}", cv.key, hmsf(a))
                } else {
                    format!("{}#{}", cv.key, seq)
                },
                t0: if mixed { a } else { rs as f64 },
                t1: if mixed { b } else { run_end },
                status: st,
                changes: n - 1,
                mixed,
            }),
        }
    }
    out
}

// ------------------------------------------------------------------ the app

#[derive(Clone, Copy, PartialEq)]
enum Tab {
    Bar,
    Series,
    Timeline,
}

const MARKERS: [(Marker, &str, usize, usize); 3] = [
    (Marker::Braille, "braille", 2, 4),
    (Marker::Octant, "octant", 2, 4),
    (Marker::HalfBlock, "half-block", 1, 2),
];

/// Plot geometry from the last draw, in dots.
#[derive(Clone, Copy)]
struct Geom {
    ts: Rect,
    tl: Rect,
    bar: Rect,
}

struct App {
    src: Source,
    now: i64,
    next_step: i64,
    tab: Tab,
    bar_many: bool,
    by_host: bool,
    marker: usize,
    panel: bool,
    wins: [Win; 2],
    bar_focus: usize,
    bar_scroll: usize,
    ts_focus: Option<(usize, String, f64)>,
    tl_row: usize,
    tl_scroll: usize,
    tl_focus: Option<(String, f64)>,
    picks: BTreeSet<String>,
    slices: BTreeSet<String>,
    last_action: String,
    last_effect: String,
    geom: Geom,
    drag: Option<(u16, bool)>,
    quit: bool,
}

impl App {
    fn new() -> App {
        App {
            src: Source::new(START),
            now: START,
            next_step: START + STEP_MS,
            tab: Tab::Bar,
            bar_many: false,
            by_host: false,
            marker: 0,
            panel: true,
            wins: [Win::live(), Win::live()],
            bar_focus: 1,
            bar_scroll: 0,
            ts_focus: None,
            tl_row: 0,
            tl_scroll: 0,
            tl_focus: None,
            picks: BTreeSet::new(),
            slices: BTreeSet::new(),
            last_action: "start".into(),
            last_effect: "none".into(),
            geom: Geom {
                ts: Rect::new(8, 3, 100, 28),
                tl: Rect::new(20, 3, 88, 28),
                bar: Rect::new(8, 3, 100, 28),
            },
            drag: None,
            quit: false,
        }
    }

    /// Advances the sim clock, upserting rows every STEP_MS.
    fn advance(&mut self, ms: i64) {
        self.now += ms;
        while self.next_step <= self.now {
            self.src.step(self.next_step);
            self.next_step += STEP_MS;
        }
    }

    fn rxy(&self) -> (usize, usize) {
        (MARKERS[self.marker].2, MARKERS[self.marker].3)
    }

    fn win_idx(&self) -> Option<usize> {
        match self.tab {
            Tab::Series => Some(0),
            Tab::Timeline => Some(1),
            Tab::Bar => None,
        }
    }

    fn series_snap(&self) -> SeriesSnap {
        let (rx, ry) = self.rxy();
        let g = self.geom.ts;
        build_series(
            &self.src,
            self.by_host,
            &self.wins[0],
            self.now,
            g.width as usize * rx,
            g.height as usize * ry,
        )
    }

    fn tl_cols(&self) -> usize {
        self.geom.tl.width as usize * 2
    }
    fn tl_range(&self) -> (f64, f64, f64) {
        self.wins[1].range(self.now, self.tl_cols())
    }
    fn tl_rects(&self, row: usize) -> Vec<TRect> {
        let (x0, _, col) = self.tl_range();
        build_row(&self.src, row, x0, col, self.tl_cols(), self.now as f64)
    }

    /// Resolves the time series focus by Key, else the nearest mark in x in
    /// the same series. Defaults to the last `running` mark.
    fn resolve_ts(&mut self, snap: &SeriesSnap) -> Option<(usize, usize)> {
        let (si, key, t) = self
            .ts_focus
            .clone()
            .unwrap_or((1, String::new(), f64::MAX));
        let s = snap.series.get(si)?;
        if s.marks.is_empty() {
            return None;
        }
        let mi = s
            .marks
            .iter()
            .position(|m| m.key == key)
            .unwrap_or_else(|| nearest(s.marks.iter().map(|m| m.t0), t));
        let m = &s.marks[mi];
        self.ts_focus = Some((si, m.key.clone(), m.t0));
        Some((si, mi))
    }

    fn resolve_tl(&mut self) -> Option<(Vec<TRect>, usize)> {
        let rects = self.tl_rects(self.tl_row);
        if rects.is_empty() {
            return None;
        }
        let (key, t) = self.tl_focus.clone().unwrap_or((String::new(), f64::MAX));
        let i = rects
            .iter()
            .position(|r| r.key == key)
            .unwrap_or_else(|| nearest(rects.iter().map(|r| (r.t0 + r.t1) / 2.0), t));
        self.tl_focus = Some((rects[i].key.clone(), (rects[i].t0 + rects[i].t1) / 2.0));
        Some((rects, i))
    }

    fn bars_visible(&self) -> usize {
        let (bw, gap) = bar_dims(self.bar_many);
        (self.geom.bar.width as usize / (bw + gap)).max(1)
    }

    fn key(&mut self, k: KeyEvent) {
        if k.kind == KeyEventKind::Release {
            return;
        }
        let shift = k.modifiers.contains(KeyModifiers::SHIFT);
        let action = format!("{:?}{}", k.code, if shift { " +shift" } else { "" });
        match k.code {
            KeyCode::Char('q') => self.quit = true,
            KeyCode::Char('1') => self.tab = Tab::Bar,
            KeyCode::Char('2') => self.tab = Tab::Series,
            KeyCode::Char('3') => self.tab = Tab::Timeline,
            KeyCode::Char('b') => {
                self.bar_many = !self.bar_many;
                self.bar_focus = if self.bar_many { 0 } else { 1 };
                self.bar_scroll = 0;
            }
            KeyCode::Char('s') => {
                self.by_host = !self.by_host;
                self.ts_focus = None;
            }
            KeyCode::Char('m') => self.marker = (self.marker + 1) % MARKERS.len(),
            KeyCode::Char('p') => self.panel = !self.panel,
            KeyCode::Char('+') | KeyCode::Char('=') => self.zoom(0.5),
            KeyCode::Char('-') | KeyCode::Char('_') => self.zoom(2.0),
            KeyCode::Char('0') => self.go_live(),
            KeyCode::Left if shift => self.pan(-0.1),
            KeyCode::Right if shift => self.pan(0.1),
            KeyCode::Left | KeyCode::Char('h') => self.step_x(-1),
            KeyCode::Right | KeyCode::Char('l') => self.step_x(1),
            KeyCode::Up | KeyCode::Char('k') => self.step_y(-1),
            KeyCode::Down | KeyCode::Char('j') => self.step_y(1),
            KeyCode::PageUp => self.step_y(-10),
            KeyCode::PageDown => self.step_y(10),
            KeyCode::Home => self.step_x(i32::MIN / 2),
            KeyCode::End => self.step_x(i32::MAX / 2),
            KeyCode::Char(' ') => self.pick(),
            KeyCode::Enter => self.activate(),
            KeyCode::Esc => {
                self.picks.clear();
                self.slices.clear();
                self.last_effect = json!({"PicksChanged": [], "SlicesChanged": []}).to_string();
            }
            _ => return,
        }
        self.last_action = action;
    }

    fn step_x(&mut self, d: i32) {
        match self.tab {
            Tab::Bar => {
                let n = build_bars(&self.src, self.bar_many).len() as i64;
                self.bar_focus = (self.bar_focus as i64 + d as i64).clamp(0, n - 1) as usize;
                let vis = self.bars_visible();
                if self.bar_focus < self.bar_scroll {
                    self.bar_scroll = self.bar_focus;
                } else if self.bar_focus >= self.bar_scroll + vis {
                    self.bar_scroll = self.bar_focus + 1 - vis;
                }
            }
            Tab::Series => {
                let snap = self.series_snap();
                if let Some((si, mi)) = self.resolve_ts(&snap) {
                    let marks = &snap.series[si].marks;
                    let mi = (mi as i64 + d as i64).clamp(0, marks.len() as i64 - 1) as usize;
                    self.ts_focus = Some((si, marks[mi].key.clone(), marks[mi].t0));
                }
            }
            Tab::Timeline => {
                if let Some((rects, i)) = self.resolve_tl() {
                    let i = (i as i64 + d as i64).clamp(0, rects.len() as i64 - 1) as usize;
                    self.tl_focus = Some((rects[i].key.clone(), (rects[i].t0 + rects[i].t1) / 2.0));
                }
            }
        }
    }

    fn step_y(&mut self, d: i32) {
        match self.tab {
            Tab::Bar => {}
            Tab::Series => {
                let snap = self.series_snap();
                if let Some((si, _)) = self.resolve_ts(&snap) {
                    let t = self.ts_focus.as_ref().map(|f| f.2).unwrap_or(0.0);
                    let n = snap.series.len() as i32;
                    let mut s = si as i32;
                    for _ in 0..n {
                        s = (s + d.signum()).rem_euclid(n);
                        if !snap.series[s as usize].marks.is_empty() {
                            break;
                        }
                    }
                    let marks = &snap.series[s as usize].marks;
                    let mi = nearest(marks.iter().map(|m| m.t0), t);
                    self.ts_focus = Some((s as usize, marks[mi].key.clone(), marks[mi].t0));
                }
            }
            Tab::Timeline => {
                self.tl_row = (self.tl_row as i32 + d).clamp(0, N as i32 - 1) as usize;
                // Keep the x position; drop the key so the nearest run is found.
                if let Some(f) = &mut self.tl_focus {
                    f.0.clear();
                }
                let vis = self.geom.tl.height as usize;
                if self.tl_row < self.tl_scroll {
                    self.tl_scroll = self.tl_row;
                } else if self.tl_row >= self.tl_scroll + vis {
                    self.tl_scroll = self.tl_row + 1 - vis;
                }
            }
        }
    }

    fn focus_t(&mut self) -> Option<f64> {
        match self.tab {
            Tab::Series => {
                let snap = self.series_snap();
                self.resolve_ts(&snap)
                    .map(|(si, mi)| snap.series[si].marks[mi].t0)
            }
            Tab::Timeline => self.resolve_tl().map(|(r, i)| (r[i].t0 + r[i].t1) / 2.0),
            Tab::Bar => None,
        }
    }

    fn cur_range(&self) -> (f64, f64) {
        match self.tab {
            Tab::Series => {
                let s = self.series_snap();
                (s.x0, s.x1)
            }
            _ => {
                let (a, b, _) = self.tl_range();
                (a, b)
            }
        }
    }

    fn set_abs(&mut self, a: f64, b: f64) {
        let Some(w) = self.win_idx() else { return };
        self.wins[w].abs = Some((a, b));
        self.last_effect =
            json!({"WindowChanged": self.wins[w].json(), "paused": true}).to_string();
    }

    fn zoom(&mut self, f: f64) {
        if self.win_idx().is_none() {
            return;
        }
        let (x0, x1) = self.cur_range();
        let c = self.focus_t().unwrap_or((x0 + x1) / 2.0).clamp(x0, x1);
        let len = ((x1 - x0) * f).clamp(10_000.0, 3.0 * 3600e3);
        let a = c - (c - x0) * len / (x1 - x0);
        self.set_abs(a, a + len);
    }

    fn pan(&mut self, fr: f64) {
        if self.win_idx().is_none() {
            return;
        }
        let (x0, x1) = self.cur_range();
        let d = (x1 - x0) * fr;
        self.set_abs(x0 + d, x1 + d);
    }

    fn go_live(&mut self) {
        if let Some(w) = self.win_idx() {
            self.wins[w] = Win::live();
            self.last_effect =
                json!({"WindowChanged": self.wins[w].json(), "paused": false}).to_string();
        }
    }

    fn toggle(set: &mut BTreeSet<String>, key: String) {
        if !set.remove(&key) {
            set.insert(key);
        }
    }

    fn pick(&mut self) {
        match self.tab {
            Tab::Bar => {
                let bars = build_bars(&self.src, self.bar_many);
                Self::toggle(&mut self.slices, bars[self.bar_focus].key.clone());
                self.last_effect = json!({"SlicesChanged": self.slices}).to_string();
            }
            Tab::Series => {
                let snap = self.series_snap();
                if let Some((si, mi)) = self.resolve_ts(&snap) {
                    let key = snap.series[si].marks[mi].key.clone();
                    if snap.raw {
                        Self::toggle(&mut self.picks, key);
                        self.last_effect = json!({"PicksChanged": self.picks}).to_string();
                    } else {
                        Self::toggle(&mut self.slices, key);
                        self.last_effect = json!({"SlicesChanged": self.slices}).to_string();
                    }
                }
            }
            Tab::Timeline => {
                if let Some((rects, i)) = self.resolve_tl() {
                    let r = &rects[i];
                    if r.mixed {
                        Self::toggle(&mut self.slices, r.key.clone());
                        self.last_effect = json!({"SlicesChanged": self.slices}).to_string();
                    } else {
                        Self::toggle(&mut self.picks, r.key.clone());
                        self.last_effect = json!({"PicksChanged": self.picks}).to_string();
                    }
                }
            }
        }
    }

    fn activate(&mut self) {
        let eff = match self.tab {
            Tab::Bar => {
                let bars = build_bars(&self.src, self.bar_many);
                let b = &bars[self.bar_focus];
                let (source, field, value) = if self.bar_many {
                    ("convoys.log", "convoy", b.label[..6].to_string())
                } else {
                    ("convoys", "status", b.label.clone())
                };
                json!({"Activated": {"drill_down": {"source": source, "conditions": [
                    {"field": field, "one_of": [value]}]}}})
            }
            Tab::Series => {
                let snap = self.series_snap();
                let Some((si, mi)) = self.resolve_ts(&snap) else {
                    return;
                };
                let m = &snap.series[si].marks[mi];
                if snap.raw {
                    json!({"Activated": {"row": m.key, "action": "default"}})
                } else {
                    let field = if self.by_host { "host" } else { "status" };
                    json!({"Activated": {"drill_down": {"source": "convoys.log", "conditions": [
                        {"field": field, "one_of": [snap.series[si].name]},
                        {"field": "time", "range": [hmsf(m.t0), hmsf(m.t1)]}]}}})
                }
            }
            Tab::Timeline => {
                let Some((rects, i)) = self.resolve_tl() else {
                    return;
                };
                let r = &rects[i];
                if r.mixed {
                    json!({"Activated": {"drill_down": {"source": "convoys.log", "conditions": [
                        {"field": "convoy", "one_of": [self.src.convoys[self.tl_row].key]},
                        {"field": "time", "range": [hmsf(r.t0), hmsf(r.t1)]}]}}})
                } else {
                    json!({"Activated": {"row": r.key, "action": "default"}})
                }
            }
        };
        self.last_effect = eff.to_string();
    }

    fn mouse(&mut self, m: MouseEvent) {
        let plot = match self.tab {
            Tab::Series => self.geom.ts,
            Tab::Timeline => self.geom.tl,
            Tab::Bar => return,
        };
        let inside = m.column >= plot.x
            && m.column < plot.right()
            && m.row >= plot.y
            && m.row < plot.bottom();
        match m.kind {
            MouseEventKind::Down(MouseButton::Left) if inside => {
                self.drag = Some((m.column, m.modifiers.contains(KeyModifiers::SHIFT)));
            }
            MouseEventKind::Up(MouseButton::Left) => {
                let Some((x, shift)) = self.drag.take() else {
                    return;
                };
                let (a, b) = (x.min(m.column), x.max(m.column).max(x.min(m.column) + 1));
                let (x0, x1) = self.cur_range();
                let w = plot.width as f64;
                let ta = x0 + (a - plot.x) as f64 / w * (x1 - x0);
                let tb = x0 + (b - plot.x) as f64 / w * (x1 - x0);
                if shift {
                    self.pick_range(ta, tb);
                } else if b > a + 1 {
                    self.set_abs(ta, tb);
                }
                self.last_action = format!(
                    "drag {}..{}{}",
                    hms(ta),
                    hms(tb),
                    if shift { " +shift" } else { "" }
                );
            }
            _ => {}
        }
    }

    /// Shift-drag: picks every mark in the range (rows if raw, slices if not).
    fn pick_range(&mut self, ta: f64, tb: f64) {
        if self.tab != Tab::Series {
            return;
        }
        let snap = self.series_snap();
        for s in &snap.series {
            for m in s.marks.iter().filter(|m| m.t0 >= ta && m.t0 < tb) {
                if snap.raw {
                    self.picks.insert(m.key.clone());
                } else {
                    self.slices.insert(m.key.clone());
                }
            }
        }
        self.last_effect = if snap.raw {
            json!({"PicksChanged": self.picks.len()}).to_string()
        } else {
            json!({"SlicesChanged": self.slices.len()}).to_string()
        };
    }

    fn spec(&self) -> Value {
        match self.tab {
            Tab::Bar if self.bar_many => json!({"id": "by-convoy", "type": "bar",
                "x": {"field": "convoy"}, "y": [{"aggregate": "count"}]}),
            Tab::Bar => json!({"id": "by-status", "type": "bar",
                "x": {"field": "status"}, "y": [{"aggregate": "count"}]}),
            Tab::Series => json!({"id": "latency", "type": "time-series",
                "x": {"field": "time"}, "y": [{"field": "latency_ms"}],
                "series": {"field": if self.by_host { "host" } else { "status" }},
                "window": {"last": iso_dur(DEFAULT_LAST as f64)}, "options": {"style": "line"}}),
            Tab::Timeline => json!({"id": "runs", "type": "state-timeline",
                "time": {"field": "time"}, "row": {"field": "convoy"},
                "state": {"field": "status"}, "window": {"last": iso_dur(DEFAULT_LAST as f64)}}),
        }
    }
}

fn nearest(ts: impl Iterator<Item = f64>, t: f64) -> usize {
    let mut best = (0, f64::MAX);
    for (i, x) in ts.enumerate() {
        let d = (x - t).abs();
        if d <= best.1 {
            best = (i, d);
        }
    }
    best.0
}

fn bar_dims(many: bool) -> (usize, usize) {
    if many { (2, 1) } else { (9, 4) }
}

// ------------------------------------------------------------------ drawing

fn put(buf: &mut Buffer, x: u16, y: u16, w: u16, s: &str, style: Style) {
    let a = buf.area;
    if y < a.y || y >= a.bottom() || x < a.x || x >= a.right() || w == 0 {
        return;
    }
    let w = w.min(a.right() - x);
    buf.set_stringn(x, y, s, w as usize, style);
}

fn dim() -> Style {
    Style::default().fg(Color::DarkGray)
}

fn draw(app: &mut App, area: Rect, buf: &mut Buffer) {
    // Tabs.
    let mut x = area.x;
    for (t, label) in [
        (Tab::Bar, " 1 Bar "),
        (Tab::Series, " 2 Time series "),
        (Tab::Timeline, " 3 State timeline "),
    ] {
        let st = if app.tab == t {
            Style::default().add_modifier(Modifier::REVERSED | Modifier::BOLD)
        } else {
            Style::default()
        };
        put(buf, x, area.y, label.len() as u16, label, st);
        x += label.len() as u16 + 1;
    }
    let info = format!(
        "  marker: {} (m)   {}",
        MARKERS[app.marker].1,
        match app.tab {
            Tab::Bar => format!(
                "b: {}",
                if app.bar_many {
                    "by convoy (300)"
                } else {
                    "by status"
                }
            ),
            Tab::Series => format!(
                "s: series by {}",
                if app.by_host { "host" } else { "status" }
            ),
            Tab::Timeline => String::new(),
        }
    );
    put(buf, x, area.y, area.right().saturating_sub(x), &info, dim());
    let help = "arrows focus  shift+arrows pan  +/- zoom  0 live  Home/End  Space pick  Enter activate  Esc clear  p panel  q quit";
    put(buf, area.x, area.bottom() - 1, area.width, help, dim());

    let panel_w = if app.panel { 52.min(area.width / 2) } else { 0 };
    let chart = Rect::new(
        area.x,
        area.y + 1,
        area.width - panel_w,
        area.height.saturating_sub(2),
    );
    match app.tab {
        Tab::Bar => draw_bars(app, chart, buf),
        Tab::Series => draw_series(app, chart, buf),
        Tab::Timeline => draw_timeline(app, chart, buf),
    }
    if app.panel {
        let p = Rect::new(chart.right(), chart.y, panel_w, chart.height);
        draw_panel(app, p, buf);
    }
}

fn y_axis(buf: &mut Buffer, plot: Rect, ymax: f64, ystep: f64, rows_per_unit: f64) {
    let mut v = 0.0;
    while v <= ymax + 1e-9 {
        let dots = plot.height as f64 * rows_per_unit;
        let y = plot.y + (((1.0 - v / ymax) * (dots - 1.0)).round() / rows_per_unit) as u16;
        let label = format!(
            "{:>6}",
            if v >= 1000.0 {
                format!("{}k", v / 1000.0)
            } else {
                format!("{v}")
            }
        );
        put(buf, plot.x.saturating_sub(8), y, 6, &label, dim());
        put(buf, plot.x - 1, y, 1, "┤", dim());
        v += ystep;
    }
    for y in plot.y..plot.bottom() {
        if buf[(plot.x - 1, y)].symbol() == " " {
            put(buf, plot.x - 1, y, 1, "│", dim());
        }
    }
}

fn x_axis(buf: &mut Buffer, plot: Rect, x0: f64, x1: f64) {
    let y = plot.bottom();
    put(buf, plot.x - 1, y, 1, "└", dim());
    for x in plot.x..plot.right() {
        put(buf, x, y, 1, "─", dim());
    }
    let (ticks, sec) = time_ticks(x0, x1, plot.width as f64);
    for t in ticks {
        let cx = plot.x + ((t - x0) / (x1 - x0) * plot.width as f64) as u16;
        put(buf, cx, y, 1, "┬", dim());
        let l = tick_label(t, sec);
        let lx = cx.saturating_sub(l.len() as u16 / 2).max(plot.x);
        if lx + l.len() as u16 <= plot.right() {
            put(buf, lx, y + 1, l.len() as u16, &l, dim());
        }
    }
}

fn tooltip(buf: &mut Buffer, bounds: Rect, ax: u16, ay: u16, lines: &[(String, Style)]) {
    let w = lines.iter().map(|l| l.0.chars().count()).max().unwrap_or(0) as u16 + 2;
    let h = lines.len() as u16 + 2;
    let mut x = ax + 2;
    if x + w > bounds.right() {
        x = ax.saturating_sub(w + 1).max(bounds.x);
    }
    let y = if ay > bounds.y + h {
        bounds.y
    } else {
        (bounds.bottom().saturating_sub(h)).max(bounds.y)
    };
    let r = Rect::new(x, y, w.min(bounds.width), h.min(bounds.height));
    Clear.render(r, buf);
    Block::bordered().border_style(dim()).render(r, buf);
    for (i, (s, st)) in lines.iter().enumerate() {
        put(buf, r.x + 1, r.y + 1 + i as u16, r.width - 2, s, *st);
    }
}

fn status_line(buf: &mut Buffer, r: Rect, legend: &[(String, Paint)], right: &str) {
    let mut x = r.x + 1;
    for (name, p) in legend {
        put(buf, x, r.y, 2, "■", Style::default().fg(color(*p)));
        put(buf, x + 2, r.y, name.len() as u16, name, Style::default());
        x += name.len() as u16 + 4;
    }
    let rx = r.right().saturating_sub(right.chars().count() as u16 + 1);
    put(
        buf,
        rx.max(x),
        r.y,
        r.right().saturating_sub(rx.max(x)),
        right,
        Style::default()
            .fg(Color::White)
            .add_modifier(Modifier::BOLD),
    );
}

fn draw_bars(app: &mut App, chart: Rect, buf: &mut Buffer) {
    let plot = Rect::new(
        chart.x + 9,
        chart.y + 2,
        chart.width.saturating_sub(11),
        chart.height.saturating_sub(5),
    );
    app.geom.bar = plot;
    let bars = build_bars(&app.src, app.bar_many);
    let (bw, gap) = bar_dims(app.bar_many);
    let vis = app.bars_visible();
    app.bar_scroll = app.bar_scroll.min(bars.len().saturating_sub(vis));
    let end = (app.bar_scroll + vis).min(bars.len());
    // The y domain is all categories, so scrolling does not rescale.
    let max = bars.iter().map(|b| b.count).max().unwrap_or(1) as f64 * 1.1;
    let ystep = nice_step(max, 4.0);
    let ymax = (max / ystep).ceil() * ystep;
    let legend: Vec<(String, Paint)> = if app.bar_many {
        vec![("count by convoy over convoys.log".into(), Paint::Series(0))]
    } else {
        STATUSES
            .iter()
            .map(|s| (s.name().to_string(), Paint::Status(s.idx())))
            .collect()
    };
    let right = format!(
        "bars {}-{} of {}  gen {}",
        app.bar_scroll + 1,
        end,
        bars.len(),
        app.src.generation
    );
    status_line(buf, chart, &legend, &right);
    y_axis(buf, plot, ymax, ystep, 8.0);
    put(buf, plot.x - 1, plot.bottom(), 1, "└", dim());
    for x in plot.x..plot.right() {
        put(buf, x, plot.bottom(), 1, "─", dim());
    }
    const EIGHTHS: [&str; 8] = [" ", "▁", "▂", "▃", "▄", "▅", "▆", "▇"];
    let mut focus_anchor = None;
    for (i, b) in bars[app.bar_scroll..end].iter().enumerate() {
        let pos = app.bar_scroll + i;
        let x = plot.x + (i * (bw + gap) + gap / 2) as u16;
        // Height in eighths of a cell: the terminal's resolution for bars.
        let h8 = (b.count as f64 / ymax * plot.height as f64 * 8.0).round() as u16;
        let picked = app.slices.contains(&b.key);
        let focused = pos == app.bar_focus;
        let mut st = Style::default().fg(color(b.paint));
        if focused {
            st = st.add_modifier(Modifier::BOLD);
        }
        let full = h8 / 8;
        for r in 0..full.min(plot.height) {
            let sym = if picked { "▓" } else { "█" };
            for dx in 0..bw as u16 {
                put(buf, x + dx, plot.bottom() - 1 - r, 1, sym, st);
            }
        }
        if full < plot.height && !h8.is_multiple_of(8) {
            for dx in 0..bw as u16 {
                put(
                    buf,
                    x + dx,
                    plot.bottom() - 1 - full,
                    1,
                    EIGHTHS[(h8 % 8) as usize],
                    st,
                );
            }
        }
        let top = plot.bottom().saturating_sub(1 + full + 1);
        if !app.bar_many {
            let v = b.count.to_string();
            put(
                buf,
                x + (bw as u16).saturating_sub(v.len() as u16) / 2,
                top,
                v.len() as u16,
                &v,
                st,
            );
        }
        if focused {
            let mark_y = if app.bar_many {
                top
            } else {
                top.saturating_sub(1)
            };
            put(
                buf,
                x + bw as u16 / 2,
                mark_y.max(plot.y),
                1,
                "▼",
                Style::default()
                    .fg(Color::White)
                    .add_modifier(Modifier::BOLD),
            );
            focus_anchor = Some((x + bw as u16, mark_y.max(plot.y)));
        }
        let lab_st = if focused {
            Style::default().add_modifier(Modifier::REVERSED)
        } else {
            dim()
        };
        if !app.bar_many {
            let l = format!("{}{}", if picked { "*" } else { "" }, b.short);
            let lx = x + (bw as u16).saturating_sub(l.len() as u16) / 2;
            put(
                buf,
                lx.saturating_sub(1),
                plot.bottom() + 1,
                l.len() as u16,
                &l,
                lab_st,
            );
        } else if pos.is_multiple_of(4) || focused {
            put(buf, x, plot.bottom() + 1, 3, &b.short, lab_st);
        }
    }
    if app.bar_many {
        // Band axis scroll state, as a grid's scrollbar.
        let n = bars.len() as f64;
        let a = plot.x + (app.bar_scroll as f64 / n * plot.width as f64) as u16;
        let w = ((vis as f64 / n) * plot.width as f64).ceil().max(1.0) as u16;
        put(
            buf,
            plot.x,
            plot.bottom() + 2,
            plot.width,
            &"·".repeat(plot.width as usize),
            dim(),
        );
        put(
            buf,
            a,
            plot.bottom() + 2,
            w,
            &"━".repeat(w as usize),
            Style::default(),
        );
    }
    if let (Some((ax, ay)), Some(b)) = (focus_anchor, bars.get(app.bar_focus)) {
        let total: usize = bars.iter().map(|b| b.count).sum();
        let mut lines = vec![
            (
                b.label.clone(),
                Style::default().add_modifier(Modifier::BOLD),
            ),
            (
                format!("count  {}", b.count),
                Style::default().fg(color(b.paint)),
            ),
            (
                format!(
                    "share  {:.1}%",
                    b.count as f64 * 100.0 / total.max(1) as f64
                ),
                dim(),
            ),
            (format!("key    {}", b.key), dim()),
        ];
        if app.slices.contains(&b.key) {
            lines.push(("picked (slice)".into(), Style::default().fg(Color::Magenta)));
        }
        tooltip(buf, plot, ax, ay, &lines);
    }
}

fn draw_series(app: &mut App, chart: Rect, buf: &mut Buffer) {
    let plot = Rect::new(
        chart.x + 9,
        chart.y + 2,
        chart.width.saturating_sub(11),
        chart.height.saturating_sub(5),
    );
    app.geom.ts = plot;
    let (rx, ry) = app.rxy();
    let snap = app.series_snap();
    let focus = app.resolve_ts(&snap);
    let legend: Vec<(String, Paint)> = snap
        .series
        .iter()
        .map(|s| (s.name.clone(), s.paint))
        .collect();
    let lod = if snap.raw {
        format!("RAW {} rows", snap.rows)
    } else {
        format!("M4 {:.1} rows/col", snap.rows as f64 / snap.cols as f64)
    };
    let live = if app.wins[0].abs.is_some() {
        "PAUSED"
    } else {
        "LIVE"
    };
    status_line(buf, chart, &legend, &format!("{lod}  {live}"));
    y_axis(buf, plot, snap.ymax, snap.ystep, ry as f64);
    x_axis(buf, plot, snap.x0, snap.x1);
    let h = snap.dots_h as f64 - 1.0;
    let w = snap.cols as f64 - 1.0;
    let thr_y = (1.0 - THRESHOLD_MS / snap.ymax) * h;
    Canvas::default()
        .marker(MARKERS[app.marker].0)
        .x_bounds([0.0, w])
        .y_bounds([0.0, h])
        .paint(|ctx| {
            if thr_y >= 0.0 {
                let pts: Vec<(f64, f64)> = (0..snap.cols)
                    .step_by(6)
                    .flat_map(|x| [(x as f64, h - thr_y), (x as f64 + 1.0, h - thr_y)])
                    .collect();
                ctx.draw(&Points {
                    coords: &pts,
                    color: color(Paint::Threshold(0)),
                });
                ctx.layer();
            }
            for s in &snap.series {
                let c = color(s.paint);
                let mut prev: Option<&SMark> = None;
                for m in &s.marks {
                    let x = m.x.min(w);
                    if let Some(p) = prev.filter(|_| !m.brk) {
                        ctx.draw(&CLine {
                            x1: p.x.min(w),
                            y1: h - p.y_last,
                            x2: x,
                            y2: h - m.y_first,
                            color: c,
                        });
                    }
                    if snap.raw {
                        ctx.draw(&Points {
                            coords: &[(x, h - m.y_first)],
                            color: c,
                        });
                    } else {
                        ctx.draw(&CLine {
                            x1: x,
                            y1: h - m.y_min,
                            x2: x,
                            y2: h - m.y_max,
                            color: c,
                        });
                    }
                    prev = Some(m);
                }
                ctx.layer();
            }
        })
        .render(plot, buf);
    if thr_y >= 0.0 {
        let y = plot.y + (thr_y / ry as f64) as u16;
        put(
            buf,
            plot.right().saturating_sub(10),
            y,
            10,
            &format!("{THRESHOLD_MS} ms"),
            Style::default().fg(color(Paint::Threshold(0))),
        );
    }
    // Overlay flags: picked marks (raw rows or M4 slices), then focus.
    let cell = |m: &SMark| {
        (
            plot.x + (m.x as usize / rx) as u16,
            plot.y + (m.y_last.max(0.0) as usize / ry) as u16,
        )
    };
    for s in &snap.series {
        for m in s
            .marks
            .iter()
            .filter(|m| app.picks.contains(&m.key) || app.slices.contains(&m.key))
        {
            let (cx, cy) = cell(m);
            if cx < plot.right() && cy < plot.bottom() {
                buf[(cx, cy)].set_bg(Color::Magenta);
            }
        }
    }
    if let Some((si, mi)) = focus {
        let m = &snap.series[si].marks[mi];
        let (cx, cy) = cell(m);
        if cx < plot.right() && cy < plot.bottom() {
            buf[(cx, cy)].set_bg(Color::White).set_fg(Color::Black);
        }
        // Nearest-x tooltip: every series' mark nearest the focused x.
        let mut lines = vec![(
            if snap.raw {
                hmsf(m.t0)
            } else {
                format!("{} to {}", hmsf(m.t0), hmsf(m.t1))
            },
            Style::default().add_modifier(Modifier::BOLD),
        )];
        for (i, s) in snap.series.iter().enumerate() {
            if s.marks.is_empty() {
                continue;
            }
            let n = &s.marks[nearest(s.marks.iter().map(|k| k.t0), m.t0)];
            if (n.t0 - m.t0).abs() > snap.col * 6.0 {
                continue;
            }
            let val = if n.n == 1 {
                format!("{:.0} ms", n.v)
            } else {
                format!(
                    "{:.0} ms ({:.0} to {:.0}, {} rows)",
                    n.v, n.vmin, n.vmax, n.n
                )
            };
            let mut st = Style::default().fg(color(s.paint));
            if i == si {
                st = st.add_modifier(Modifier::BOLD);
            }
            lines.push((
                format!("{} {:<9} {}", if i == si { "▶" } else { " " }, s.name, val),
                st,
            ));
        }
        lines.push((format!("key {}", m.key), dim()));
        tooltip(buf, plot, cx, cy, &lines);
    }
}

fn draw_timeline(app: &mut App, chart: Rect, buf: &mut Buffer) {
    let plot = Rect::new(
        chart.x + 20,
        chart.y + 2,
        chart.width.saturating_sub(22),
        chart.height.saturating_sub(4),
    );
    app.geom.tl = plot;
    let vis = plot.height as usize;
    app.tl_scroll = app.tl_scroll.min(N.saturating_sub(vis));
    let (x0, x1, col) = app.tl_range();
    let mut legend: Vec<(String, Paint)> = STATUSES
        .iter()
        .map(|s| (s.name().to_string(), Paint::Status(s.idx())))
        .collect();
    legend.push(("mixed".into(), Paint::Mixed));
    let live = if app.wins[1].abs.is_some() {
        "PAUSED"
    } else {
        "LIVE"
    };
    status_line(
        buf,
        chart,
        &legend,
        &format!(
            "rows {}-{} of {N}  col {}  {live}",
            app.tl_scroll + 1,
            app.tl_scroll + vis,
            secs(col)
        ),
    );
    x_axis(buf, plot, x0, x1);
    let focus = app.resolve_tl();
    for (i, row) in (app.tl_scroll..(app.tl_scroll + vis).min(N)).enumerate() {
        let y = plot.y + i as u16;
        let cv = &app.src.convoys[row];
        let lab_st = if row == app.tl_row {
            Style::default().add_modifier(Modifier::REVERSED)
        } else {
            dim()
        };
        put(
            buf,
            chart.x,
            y,
            19,
            &format!("{} {:<12}", cv.key, cv.name),
            lab_st,
        );
        put(buf, plot.x - 1, y, 1, "│", dim());
        let rects = if row == app.tl_row {
            focus.as_ref().map(|f| f.0.clone()).unwrap_or_default()
        } else {
            app.tl_rects(row)
        };
        // Two dot columns per cell: '▌' with the left colour as fg, right as bg.
        let mut cols: Vec<Option<Paint>> = vec![None; plot.width as usize * 2];
        for r in &rects {
            for c in r.c0..r.c1.min(cols.len()) {
                cols[c] = Some(r.paint);
            }
        }
        for cx in 0..plot.width {
            let (l, r) = (cols[cx as usize * 2], cols[cx as usize * 2 + 1]);
            let cell = &mut buf[(plot.x + cx, y)];
            match (l, r) {
                (None, None) => {}
                (Some(Paint::Mixed), Some(Paint::Mixed)) => {
                    cell.set_symbol("░")
                        .set_fg(Color::White)
                        .set_bg(Color::DarkGray);
                }
                (l, r) if l == r => {
                    cell.set_symbol(" ").set_bg(color(l.unwrap()));
                }
                (l, r) => {
                    cell.set_symbol("▌")
                        .set_fg(l.map(color).unwrap_or(Color::Reset))
                        .set_bg(r.map(color).unwrap_or(Color::Reset));
                }
            }
        }
        for r in rects
            .iter()
            .filter(|r| app.picks.contains(&r.key) || app.slices.contains(&r.key))
        {
            for c in (r.c0 / 2)..r.c1.div_ceil(2).min(plot.width as usize) {
                buf[(plot.x + c as u16, y)]
                    .set_symbol("•")
                    .set_fg(Color::Black);
            }
        }
    }
    if let Some((rects, i)) = focus {
        let r = &rects[i];
        if app.tl_row >= app.tl_scroll && app.tl_row < app.tl_scroll + vis {
            let y = plot.y + (app.tl_row - app.tl_scroll) as u16;
            let cx = plot.x + ((r.c0 + r.c1) / 4) as u16;
            buf[(cx.min(plot.right() - 1), y)]
                .set_symbol("◆")
                .set_fg(Color::White);
            let cv = &app.src.convoys[app.tl_row];
            let mut lines = vec![(
                format!("{} {}", cv.key, cv.name),
                Style::default().add_modifier(Modifier::BOLD),
            )];
            if r.mixed {
                lines.push((
                    format!("mixed: {} changes, last {}", r.changes, r.status.name()),
                    Style::default().fg(Color::Gray),
                ));
                lines.push((format!("{} to {}", hmsf(r.t0), hmsf(r.t1)), dim()));
            } else {
                lines.push((
                    r.status.name().to_string(),
                    Style::default()
                        .fg(color(r.paint))
                        .add_modifier(Modifier::BOLD),
                ));
                lines.push((
                    format!("{} to {} ({})", hms(r.t0), hms(r.t1), secs(r.t1 - r.t0)),
                    dim(),
                ));
            }
            lines.push((format!("key {}", r.key), dim()));
            tooltip(buf, plot, cx, y, &lines);
        }
    }
}

fn draw_panel(app: &mut App, r: Rect, buf: &mut Buffer) {
    for y in r.y..r.bottom() {
        put(buf, r.x, y, 1, "│", dim());
    }
    let mut lines: Vec<(String, Style)> = Vec::new();
    let head = Style::default().fg(Color::Yellow);
    let source = match app.tab {
        Tab::Bar if !app.bar_many => "convoys",
        _ => "convoys.log",
    };
    lines.push((format!("chart over {source}"), head));
    lines.push((app.spec().to_string(), Style::default()));
    let (rx, ry) = app.rxy();
    match app.win_idx() {
        Some(w) => {
            let win = app.wins[w];
            let (x0, x1, col) = if w == 0 {
                let s = app.series_snap();
                (s.x0, s.x1, s.col)
            } else {
                app.tl_range()
            };
            lines.push(("window".into(), head));
            lines.push((win.json().to_string(), Style::default()));
            lines.push((
                format!("[{}, {}) col {}", hmsf(x0), hmsf(x1), secs(col)),
                Style::default(),
            ));
            if win.abs.is_none() {
                lines.push((
                    format!("next edge {}  now {}", hmsf(x1 + col), hmsf(app.now as f64)),
                    dim(),
                ));
            }
            lines.push((format!("paused: {}", win.abs.is_some()), Style::default()));
            lines.push(("level of detail".into(), head));
            if w == 0 {
                let s = app.series_snap();
                let marks: usize = s.series.iter().map(|s| s.marks.len()).sum();
                lines.push((
                    if s.raw {
                        format!("raw rows: {} <= 4 x {} cols", s.rows, s.cols)
                    } else {
                        format!("M4 buckets: {} rows > 4 x {} cols", s.rows, s.cols)
                    },
                    Style::default(),
                ));
                lines.push((
                    format!(
                        "{marks} marks, {} at {rx}x{ry} dots/cell",
                        MARKERS[app.marker].1
                    ),
                    dim(),
                ));
            } else {
                lines.push((
                    format!("last state per column, {} cols", app.tl_cols()),
                    Style::default(),
                ));
                lines.push(("columns with >1 run: mixed".into(), dim()));
            }
        }
        None => {
            let bars = build_bars(&app.src, app.bar_many);
            lines.push(("band axis".into(), head));
            lines.push((
                format!(
                    "{} bars, window {}..{} (fixed width)",
                    bars.len(),
                    app.bar_scroll,
                    app.bar_scroll + app.bars_visible()
                ),
                Style::default(),
            ));
        }
    }
    lines.push(("focus".into(), head));
    let fk = match app.tab {
        Tab::Bar => build_bars(&app.src, app.bar_many)
            .get(app.bar_focus)
            .map(|b| b.key.clone()),
        Tab::Series => app.ts_focus.as_ref().map(|f| f.1.clone()),
        Tab::Timeline => app.tl_focus.as_ref().map(|f| f.0.clone()),
    };
    lines.push((fk.unwrap_or_else(|| "none".into()), Style::default()));
    lines.push(("picks (rows)".into(), head));
    lines.push((format!("{:?}", app.picks), Style::default()));
    lines.push(("slices".into(), head));
    lines.push((format!("{:?}", app.slices), Style::default()));
    lines.push(("last action".into(), head));
    lines.push((app.last_action.clone(), Style::default()));
    lines.push(("last Effect".into(), head));
    lines.push((app.last_effect.clone(), Style::default()));
    lines.push(("source".into(), head));
    lines.push((
        format!(
            "{DAY} gen {} log rows {}",
            app.src.generation,
            app.src.log.len()
        ),
        Style::default(),
    ));
    lines.push((app.src.notice.clone(), dim()));
    let w = r.width.saturating_sub(2) as usize;
    let mut y = r.y;
    for (s, st) in lines {
        let chars: Vec<char> = s.chars().collect();
        for chunk in chars.chunks(w.max(1)) {
            if y >= r.bottom() {
                return;
            }
            let line: String = chunk.iter().collect();
            put(buf, r.x + 2, y, w as u16, &line, st);
            y += 1;
        }
    }
}

// ------------------------------------------------------------------ main

fn main() -> io::Result<()> {
    if std::env::args().any(|a| a == "--dump") {
        dump();
        return Ok(());
    }
    let mut app = App::new();
    let mut terminal = ratatui::init();
    execute!(io::stdout(), EnableMouseCapture)?;
    let mut last = Instant::now();
    while !app.quit {
        let el = last.elapsed();
        if el >= Duration::from_millis(50) {
            app.advance(el.as_millis() as i64);
            last = Instant::now();
        }
        terminal.draw(|f| {
            let area = f.area();
            draw(&mut app, area, f.buffer_mut());
        })?;
        if event::poll(Duration::from_millis(60))? {
            match event::read()? {
                Event::Key(k) => app.key(k),
                Event::Mouse(m) => app.mouse(m),
                _ => {}
            }
        }
    }
    execute!(io::stdout(), DisableMouseCapture)?;
    ratatui::restore();
    Ok(())
}

fn press(app: &mut App, code: KeyCode) {
    app.key(KeyEvent::new(code, KeyModifiers::NONE));
}
fn press_n(app: &mut App, code: KeyCode, n: usize) {
    for _ in 0..n {
        press(app, code);
    }
}

/// Prints scripted scenes, drawn on a TestBackend. Cells that carry only a
/// background colour (state runs) print as the state's letter: q r b d f,
/// `~` for mixed.
fn dump() {
    use ratatui::Terminal;
    use ratatui::backend::TestBackend;
    let args: Vec<String> = std::env::args().collect();
    let arg = |name: &str| {
        args.iter()
            .position(|a| a == name)
            .and_then(|i| args.get(i + 1).cloned())
    };
    let only = arg("--scene");
    let width = arg("--width").and_then(|w| w.parse().ok()).unwrap_or(160);
    let height = arg("--height").and_then(|w| w.parse().ok()).unwrap_or(36);
    type Scene = (&'static str, fn(&mut App));
    let scenes: [Scene; 12] = [
        ("bar-status", |_| {}),
        ("bar-status-live", |a| {
            a.advance(20_000);
            press(a, KeyCode::Char(' '));
            press(a, KeyCode::Right);
            press(a, KeyCode::Enter);
        }),
        ("bar-many-scrolled", |a| {
            press(a, KeyCode::Char('b'));
            press_n(a, KeyCode::Right, 120);
            press(a, KeyCode::Char(' '));
        }),
        ("series-live-m4", |a| press(a, KeyCode::Char('2'))),
        ("series-later", |a| {
            press(a, KeyCode::Char('2'));
            a.advance(30_000);
        }),
        ("series-zoomed-raw", |a| {
            press(a, KeyCode::Char('2'));
            press_n(a, KeyCode::Char('+'), 4);
            press_n(a, KeyCode::Left, 5);
            press(a, KeyCode::Char(' '));
            press(a, KeyCode::Enter);
        }),
        ("series-by-host-octant", |a| {
            press(a, KeyCode::Char('2'));
            press(a, KeyCode::Char('s'));
            press(a, KeyCode::Char('m'));
            press_n(a, KeyCode::Char('+'), 2);
            press(a, KeyCode::Down);
        }),
        ("series-halfblock", |a| {
            press(a, KeyCode::Char('2'));
            press_n(a, KeyCode::Char('m'), 2);
        }),
        ("series-back-to-live", |a| {
            press(a, KeyCode::Char('2'));
            press_n(a, KeyCode::Char('+'), 3);
            a.key(KeyEvent::new(KeyCode::Left, KeyModifiers::SHIFT));
            a.advance(10_000);
            press(a, KeyCode::Char('0'));
        }),
        ("timeline-live", |a| {
            press(a, KeyCode::Char('3'));
            press_n(a, KeyCode::Down, 4);
            press(a, KeyCode::Home);
        }),
        ("timeline-zoomed", |a| {
            press(a, KeyCode::Char('3'));
            press_n(a, KeyCode::Down, 4);
            press_n(a, KeyCode::Char('+'), 3);
            press_n(a, KeyCode::Left, 2);
            press(a, KeyCode::Char(' '));
        }),
        ("timeline-scrolled", |a| {
            press(a, KeyCode::Char('3'));
            press_n(a, KeyCode::PageDown, 15);
            press(a, KeyCode::End);
            press(a, KeyCode::Enter);
        }),
    ];
    for (name, setup) in &scenes {
        if only.as_deref().is_some_and(|o| !name.starts_with(o)) {
            continue;
        }
        let mut app = App::new();
        app.panel = !args.iter().any(|a| a == "--no-panel");
        let mut terminal = Terminal::new(TestBackend::new(width, height)).unwrap();
        let mut frame = |app: &mut App| {
            terminal
                .draw(|f| {
                    let a = f.area();
                    draw(app, a, f.buffer_mut())
                })
                .unwrap();
        };
        frame(&mut app);
        // Draw each tab once so every plot's geometry is known.
        for t in [Tab::Series, Tab::Timeline, Tab::Bar] {
            app.tab = t;
            frame(&mut app);
        }
        setup(&mut app);
        frame(&mut app);
        println!("=== {name}");
        let buf = terminal.backend().buffer().clone();
        for y in 0..buf.area.height {
            let line: String = (0..buf.area.width)
                .map(|x| {
                    let c = &buf[(x, y)];
                    let sym = c.symbol();
                    let col = if sym == "▌" { c.fg } else { c.bg };
                    if (sym == " " || sym == "▌") && col != Color::Reset {
                        let letter = STATUSES
                            .iter()
                            .find(|s| color(Paint::Status(s.idx())) == col)
                            .map(|s| s.name()[..1].to_string());
                        return letter.unwrap_or_else(|| {
                            if col == Color::Gray {
                                "~".into()
                            } else {
                                sym.into()
                            }
                        });
                    }
                    sym.to_string()
                })
                .collect();
            println!("{}", line.trim_end());
        }
    }
}
