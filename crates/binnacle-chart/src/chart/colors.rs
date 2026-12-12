//! Colour rules: what paints a series, a category or a state. First the
//! spec's `colors` option, by the label the legend shows; then a declared
//! colour (its category's `color`, or the value its field's colour source
//! carries); then a level (its category's, or a threshold's step); then
//! the palette by index. A label takes its index when first painted and
//! keeps it while the chart is open, unless it is a category with a
//! declared order, which uses its place in that order.

use std::collections::HashMap;

use binnacle_core::Key;
use binnacle_format::facts::FieldFacts;
use binnacle_format::palette::{Color, Level};

use super::Chart;
use crate::snapshot::Paint;
use crate::spec::ColorChoice;

/// The most declared colours a chart keeps: past it a declared colour
/// gives way to the next rule.
pub(super) const DECLARED_COLORS: usize = 4096;

/// The most colours a colour source's values keep, by label.
const SOURCE_COLORS: usize = 4096;

/// Which rule painted a mark, so a threshold's level, which depends on
/// each value, knows whether it comes before.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Rule {
    Spec,
    Declared,
    Level,
    Palette,
}

/// A chart's colour state while it is open.
#[derive(Clone, Debug, Default)]
pub(super) struct Palette {
    /// Each label's palette index, in the order first painted (or
    /// restored).
    assigned: Vec<(String, u32)>,
    /// The colours `Paint::Declared` indexes.
    pub declared: Vec<Color>,
    /// The colours a colour source's values carry, by the label of the
    /// series or category whose rows carry them.
    pub sourced: HashMap<String, Color>,
    /// Each series column's paint and the rule it came by, as last
    /// painted, for tooltips and the summary.
    pub painted: HashMap<Key, (Paint, Rule)>,
}

impl Palette {
    /// The palette index of `label`: its place among `categories` where
    /// it is one, else the index it was given, else the next past every
    /// index held and the declared categories.
    fn index(&mut self, label: &str, category: Option<usize>, categories: usize) -> u32 {
        if let Some(i) = category {
            return i as u32;
        }
        if let Some(&(_, i)) = self.assigned.iter().find(|(l, _)| l == label) {
            return i;
        }
        let next = (self.assigned.iter().map(|&(_, i)| i + 1))
            .chain([categories as u32])
            .max()
            .unwrap_or(0);
        self.assigned.push((label.to_owned(), next));
        next
    }

    /// `color` as a declared Paint, if the chart can keep another.
    fn declare(&mut self, color: Color) -> Option<Paint> {
        let i = match self.declared.iter().position(|&c| c == color) {
            Some(i) => i,
            None if self.declared.len() < DECLARED_COLORS => {
                self.declared.push(color);
                self.declared.len() - 1
            }
            None => return None,
        };
        Some(Paint::Declared(i as u32))
    }

    /// The colour a colour source gave `label`'s rows, kept until the
    /// chart closes.
    pub fn source(&mut self, label: String, color: Color) {
        if self.sourced.len() < SOURCE_COLORS || self.sourced.contains_key(&label) {
            self.sourced.insert(label, color);
        }
    }
}

/// What a series or state is, for its colour.
pub(super) struct Painting<'a> {
    /// What the legend shows for it.
    pub label: &'a str,
    /// Its value of the field that makes the series or states, as that
    /// field's categories write it, where it has one.
    pub value: Option<&'a str>,
    /// That field's facts.
    pub facts: Option<&'a FieldFacts>,
    /// Whether a palette colour is a category's (a state) or a series'.
    pub category: bool,
}

impl Chart {
    /// The paint of a series or state, and the rule it came by.
    pub(super) fn resolve(&mut self, p: Painting<'_>) -> (Paint, Rule) {
        let value = p.value.unwrap_or(p.label);
        let categories = p.facts.map_or(0, |f| f.categories.len());
        let place = p
            .facts
            .and_then(|f| f.categories.iter().position(|c| c.value == value));
        let palette = |i: u32| match p.category {
            true => Paint::Category(i),
            false => Paint::Series(i),
        };
        // Every label takes its index, so one painted otherwise now never
        // takes another's later.
        let index = self.palette.index(p.label, place, categories);
        match self.applied.colors().get(p.label) {
            Some(ColorChoice::Color(c)) => {
                if let Some(paint) = self.palette.declare(c) {
                    return (paint, Rule::Spec);
                }
            }
            Some(ColorChoice::Level(l)) => return (Paint::Level(l), Rule::Spec),
            Some(ColorChoice::Palette(i)) => return (palette(u32::from(i)), Rule::Spec),
            _ => {}
        }
        let declared = (p.facts.and_then(|f| f.category_color(value)))
            .or_else(|| self.palette.sourced.get(value).copied());
        if let Some(paint) = declared.and_then(|c| self.palette.declare(c)) {
            return (paint, Rule::Declared);
        }
        if let Some(level) = p.facts.and_then(|f| f.category_level(value)) {
            return (Paint::Level(level), Rule::Level);
        }
        (palette(index), Rule::Palette)
    }

    /// The paint of mark column `col`, a series with `label` in the legend
    /// and `value` of the series field, and the rule it came by.
    pub(super) fn series_paint(
        &mut self,
        col: Key,
        label: &str,
        value: Option<&str>,
    ) -> (Paint, Rule) {
        let series = self.applied.series();
        let facts = series
            .and_then(|k| self.fields.get(&k))
            .map(|f| f.facts.clone());
        let painted = self.resolve(Painting {
            label,
            value,
            facts: facts.as_ref(),
            category: false,
        });
        self.palette.painted.insert(col, painted);
        painted
    }

    /// A paint that a threshold's `level` may come before: only a palette
    /// colour gives way to it.
    pub(super) fn with_level(painted: (Paint, Rule), level: Option<Level>) -> Paint {
        match (painted, level) {
            ((_, Rule::Palette), Some(level)) => Paint::Level(level),
            ((paint, _), _) => paint,
        }
    }

    /// The paint series column `col` was last painted.
    pub(super) fn paints_of(&self, col: Key) -> Option<Paint> {
        self.palette.painted.get(&col).map(|&(p, _)| p)
    }

    /// Each label's palette index, in the order first painted: what a
    /// host saves with the chart's live state, so a series that returns,
    /// after a reopen too, takes its old colour.
    pub fn series_colors(&self) -> Vec<(String, u32)> {
        self.palette.assigned.clone()
    }

    /// Gives labels the palette indexes `colors` saved, ahead of any they
    /// would take; labels already painted keep theirs. A new label takes
    /// the next index past them all.
    pub fn restore_series_colors(&mut self, colors: &[(String, u32)]) {
        for (label, i) in colors {
            if !self.palette.assigned.iter().any(|(l, _)| l == label) {
                self.palette.assigned.push((label.clone(), *i));
            }
        }
    }
}
