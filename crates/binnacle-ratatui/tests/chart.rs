//! A bar chart drawn: block bars to an eighth of a cell, ticks under the
//! bands and beside the value axis, and a legend once there are series.

use binnacle_chart::{BarSpec, Chart, ChartSpec, Surface};
use binnacle_core::Key;
use binnacle_group::GroupedMemory;
use binnacle_memory::MemorySource;
use binnacle_ratatui::{ChartTheme, render_chart};
use binnacle_testkit::chart::{Grouped, frame};
use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::Color;

const STATE: Key = Key(0);
const STAGE: Key = Key(1);

type Job = (&'static str, &'static str);

fn jobs() -> Vec<Job> {
    let mut jobs = Vec::new();
    for (state, stage, n) in [
        ("done", "build", 6),
        ("done", "test", 3),
        ("failed", "test", 2),
        ("queued", "build", 1),
        ("queued", "test", 4),
        ("running", "build", 3),
        ("running", "test", 1),
    ] {
        jobs.extend(std::iter::repeat_n((state, stage), n));
    }
    jobs
}

fn source(jobs: &[Job]) -> GroupedMemory<Job> {
    GroupedMemory::new(
        MemorySource::<Job>::new(jobs.len(), 2)
            .bytes_column(STATE, |j: &Job| Some(j.0.as_bytes().into()))
            .text_column(STATE, |j: &Job| Some(j.0.into()))
            .bytes_column(STAGE, |j: &Job| Some(j.1.as_bytes().into()))
            .text_column(STAGE, |j: &Job| Some(j.1.into())),
    )
}

/// The chart drawn at `width` by `height`, as its text and, beneath, each
/// cell's series colour as an index (`.` for none).
fn drawn(spec: impl Into<ChartSpec>, width: u16, height: u16) -> String {
    let jobs = jobs();
    let mut grouped = source(&jobs);
    let mut source = Grouped {
        source: &mut grouped,
        rows: &jobs,
    };
    let mut chart = Chart::new(spec);
    let surface = Surface::new(width.into(), height.into()).dots(1.0, 8.0);
    frame(&mut chart, &mut source, surface);
    let snapshot = frame(&mut chart, &mut source, surface);
    let area = Rect::new(0, 0, width, height);
    let mut buf = Buffer::empty(area);
    let theme = ChartTheme::ansi();
    render_chart(&snapshot, &theme, area, &mut buf);
    let (mut text, mut colours) = (String::new(), String::new());
    for y in 0..height {
        for x in 0..width {
            let cell = &buf[(x, y)];
            text.push_str(cell.symbol());
            let index = theme.series.iter().position(|&c| c == cell.fg);
            colours.push(match (index, cell.fg) {
                (Some(i), _) => char::from(b'0' + i as u8),
                (None, Color::Reset) => '.',
                (None, _) => '?',
            });
        }
        text.push('\n');
        colours.push('\n');
    }
    format!("{text}\n{colours}")
}

#[test]
fn a_count_by_state_draws_one_bar_a_band_in_the_first_colour() {
    insta::assert_snapshot!(drawn(BarSpec::new(STATE), 36, 10));
}

#[test]
fn a_series_splits_each_band_and_adds_a_legend() {
    insta::assert_snapshot!(drawn(BarSpec::new(STATE).series(STAGE), 36, 10));
}
