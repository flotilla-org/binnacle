//! A state timeline's runs: each entity's states over time, a start, an
//! optional end and a state each. They are fed by what the chart sees of
//! the current-state table (a row's state and its current run's start) and
//! by a history source's transitions, so a later source of history is only
//! another feeder. Live state, bounded by the window, never saved.

use std::collections::HashMap;

use binnacle_format::Value;

/// The most runs kept for one entity: past it the oldest go.
pub(super) const RUNS_PER_ENTITY: usize = 4096;

/// One run: from `start` (milliseconds since the epoch) until `end`, or
/// still going, in `state`.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct Run {
    pub start: i64,
    pub end: Option<i64>,
    pub state: Value,
}

/// Every entity's runs, each entity's in order of start and apart.
#[derive(Clone, Debug, Default)]
pub(super) struct Runs {
    by: HashMap<String, Vec<Run>>,
}

impl Runs {
    /// The runs of `entity`, in order.
    pub fn of(&self, entity: &str) -> &[Run] {
        self.by.get(entity).map_or(&[], Vec::as_slice)
    }

    /// The earliest start held.
    pub fn earliest(&self) -> Option<i64> {
        (self.by.values())
            .filter_map(|r| r.first().map(|r| r.start))
            .min()
    }

    /// The row of `entity` is in `state` now, its current run starting at
    /// `start` (or, without one, seen first `now`) and ending at `end`.
    /// The same state from the same start is the run already held, which
    /// only takes the end; so is the same state with no start, while that
    /// run is open or ends where the row says. A run a delete ended is
    /// over: the row back in its state starts another.
    pub fn observe(
        &mut self,
        entity: &str,
        state: Value,
        start: Option<i64>,
        end: Option<i64>,
        now: i64,
    ) {
        let runs = self.by.entry(entity.to_owned()).or_default();
        if let Some(last) = runs.last_mut()
            && last.state == state
            && match start {
                Some(s) => s == last.start,
                None => last.end.is_none() || last.end == end,
            }
        {
            last.end = end;
            return;
        }
        let start = start.unwrap_or(now);
        insert(runs, Run { start, end, state });
    }

    /// A history row: `entity` went from `from` to `to` at `at`. The first
    /// change held for an entity says what it was in before, from `floor`
    /// (the start of the window read, or the earliest change read), if
    /// that is before the change.
    pub fn transition(
        &mut self,
        entity: &str,
        from: Option<Value>,
        to: Value,
        at: i64,
        floor: i64,
    ) {
        let runs = self.by.entry(entity.to_owned()).or_default();
        if let Some(from) = from
            && floor < at
            && runs.first().is_none_or(|r| r.start >= at)
        {
            let before = Run {
                start: floor,
                end: Some(at),
                state: from,
            };
            insert(runs, before);
        }
        let run = Run {
            start: at,
            end: None,
            state: to,
        };
        insert(runs, run);
    }

    /// The row of `entity` was deleted at `at`: its last run ends there.
    pub fn removed(&mut self, entity: &str, at: i64) {
        if let Some(last) = self.by.get_mut(entity).and_then(|r| r.last_mut())
            && last.end.is_none()
        {
            last.end = Some(at.max(last.start));
        }
    }

    /// Drops the runs that ended before `before`, which no window shows.
    /// The chart prunes at its window's start, so only when it has a
    /// window: without one, every run held is drawn (up to
    /// [`RUNS_PER_ENTITY`] an entity).
    pub fn prune(&mut self, before: i64) {
        self.by.retain(|_, runs| {
            runs.retain(|r| r.end.is_none_or(|e| e >= before));
            !runs.is_empty()
        });
    }
}

/// Puts `run` among `runs` by its start, replacing one with the same
/// start: the run before ends where it starts, it ends where the next
/// starts, and neighbours in one state join.
fn insert(runs: &mut Vec<Run>, run: Run) {
    let at = match runs.binary_search_by_key(&run.start, |r| r.start) {
        Ok(i) => {
            runs[i] = run;
            i
        }
        Err(i) => {
            runs.insert(i, run);
            i
        }
    };
    if let Some(next) = runs.get(at + 1).map(|r| r.start) {
        let run = &mut runs[at];
        if run.end.is_none_or(|e| e > next) {
            run.end = Some(next);
        }
    }
    if at > 0 {
        let start = runs[at].start;
        let before = &mut runs[at - 1];
        if before.end.is_none_or(|e| e > start) {
            before.end = Some(start);
        }
    }
    // Joins a neighbour in the same state that it meets.
    let meets = |a: &Run, b: &Run| a.state == b.state && a.end == Some(b.start);
    if at + 1 < runs.len() && meets(&runs[at], &runs[at + 1]) {
        runs[at].end = runs[at + 1].end;
        runs.remove(at + 1);
    }
    if at > 0 && meets(&runs[at - 1], &runs[at]) {
        runs[at - 1].end = runs[at].end;
        runs.remove(at);
    }
    if runs.len() > RUNS_PER_ENTITY {
        runs.drain(..runs.len() - RUNS_PER_ENTITY);
    }
}
