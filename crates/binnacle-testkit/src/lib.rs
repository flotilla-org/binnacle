//! Test support for binnacle (not published).
//!
//! [`Scenario`] drives a real Grid through the frame loop against a Table Source
//! and renders each Snapshot as text with [`render`], for `insta` snapshots and
//! Hegel properties alike. See `decisions.md` in the build notes for usage.

#[cfg(feature = "fake-tables")]
pub mod chart;
#[cfg(feature = "fake-tables")]
pub mod fake_tables;
mod pivot;
mod render;
mod scenario;
mod tree;

// The memory sources a lower crate's tests drive, so its tests need no dev-dependency on
// binnacle-memory, which sits above it.
pub use binnacle_memory::{IdentitySource, MemorySource, MovePolicy, PumpSource, Transposed};
pub use pivot::PivotTable;
pub use render::render;
pub use scenario::{
    ColumnMajorTable, GroupedTable, IdentityTable, KeyedTable, Record, RecordTable, Scenario,
    ScenarioSource,
};
pub use tree::{Group, TreeTable, Under};
