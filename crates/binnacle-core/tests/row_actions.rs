//! Seam 1 scenarios for Row Actions: a Table Source's catalogue and a
//! host's, availability asked only for the focused row when the row menu
//! opens or Activate is pressed, greyed entries with their reasons, the
//! menu's order and keys, the Activate chain, and `ActionInvoked`.

use std::cell::RefCell;
use std::ops::Range;
use std::rc::Rc;

use binnacle_core::{
    Action, ActionOrigin, ActionProvider, Availability, Axis, AxisConfig, Button, Effect,
    FocusStep, Grid, Key, PointerEvent, Position, RowAction, Viewport,
};
use binnacle_memory::PumpSource;
use binnacle_testkit::{KeyedTable, Scenario, ScenarioSource};

const V: Viewport = Viewport {
    width: 30.0,
    height: 8.0,
};

type Rule = Rc<dyn Fn(Key) -> Vec<(String, Availability)>>;

/// A keyed table with a Row Action catalogue, whose availability for a row
/// `rule` gives; it notes each row it is asked about.
struct ActionTable {
    table: KeyedTable,
    catalogue: Vec<RowAction>,
    rule: Rule,
    asked: Rc<RefCell<Vec<Key>>>,
}

impl ScenarioSource for ActionTable {
    fn window(&mut self, axis: Axis, range: Range<Position>) -> Vec<Key> {
        self.table.window(axis, range)
    }
}

impl PumpSource for ActionTable {
    fn locate(&mut self, axis: Axis, key: Key) -> binnacle_core::Located {
        self.table.locate(axis, key)
    }

    fn action_catalogue(&mut self) -> Vec<RowAction> {
        self.catalogue.clone()
    }

    fn row_actions(&mut self, row: Key) -> Vec<(String, Availability)> {
        self.asked.borrow_mut().push(row);
        (self.rule)(row)
    }
}

/// A host action provider: its catalogue, and every action available on
/// every row.
struct Host {
    catalogue: Vec<RowAction>,
    asked: Vec<Key>,
}

impl ActionProvider for Host {
    fn catalogue(&mut self) -> Vec<RowAction> {
        self.catalogue.clone()
    }

    fn row_actions(&mut self, row: Key) -> Vec<(String, Availability)> {
        self.asked.push(row);
        (self.catalogue.iter())
            .map(|a| (a.id.clone(), Availability::Available))
            .collect()
    }
}

fn available(ids: &[&str]) -> Vec<(String, Availability)> {
    ids.iter()
        .map(|id| (id.to_string(), Availability::Available))
        .collect()
}

/// Six rows over three columns; rows 1 high under a 1-high header band,
/// columns 8 wide beside a 4-wide row band.
fn table(catalogue: Vec<RowAction>, rule: Rule) -> Scenario<ActionTable> {
    let mut grid = Grid::new(
        AxisConfig::new(6, 1.0).header(1.0),
        AxisConfig::new(3, 8.0).header(4.0),
    );
    let mut source = ActionTable {
        table: KeyedTable::new(6, 3),
        catalogue,
        rule,
        asked: Rc::default(),
    };
    grid.set_row_actions(ActionOrigin::Source, source.action_catalogue());
    let mut s = Scenario::new(grid, source);
    s.frame(V);
    s.input(|g| g.set_focus(Key(2), Key(1)));
    s.frame(V);
    s.pump();
    s
}

fn shipments() -> Vec<RowAction> {
    vec![
        RowAction::invoke("track", "Track").key('t'),
        RowAction::open("notes", "Open notes").key('n'),
        RowAction::invoke("abandon", "Abandon")
            .key('a')
            .destructive(true),
        RowAction::invoke("explain", "Explain").key('e'),
    ]
}

fn menu_labels(s: &mut Scenario<ActionTable>) -> Vec<String> {
    let snapshot = s.grid.snapshot();
    let Some(menu) = snapshot.row_menu() else {
        return Vec::new();
    };
    (menu.entries.iter())
        .map(|e| match &e.availability {
            Availability::Available => e.action.label.clone(),
            Availability::Inapplicable { condition } => {
                format!("{} ({condition})", e.action.label)
            }
            Availability::Broken { reason } => format!("{} (broken: {reason})", e.action.label),
        })
        .collect()
}

fn invoked(effects: &[Effect]) -> Vec<(String, Vec<Key>)> {
    (effects.iter())
        .filter_map(|e| match e {
            Effect::ActionInvoked { action, rows } => Some((action.clone(), rows.clone())),
            _ => None,
        })
        .collect()
}

fn activated(effects: &[Effect]) -> usize {
    (effects.iter())
        .filter(|e| matches!(e, Effect::Activated { .. }))
        .count()
}

#[test]
fn availability_is_asked_only_for_the_focused_row_when_the_menu_opens() {
    let mut s = table(
        shipments(),
        Rc::new(|_| available(&["track", "notes", "abandon", "explain"])),
    );
    let asked = s.source.asked.clone();
    for _ in 0..3 {
        s.input(|g| {
            g.action(Action::MoveFocus {
                axis: Axis::Rows,
                by: FocusStep::Item,
                forward: true,
                extend: false,
            })
        });
        s.frame(V);
    }
    s.input(|g| g.action(Action::Scroll { dx: 0.0, dy: 1.0 }));
    s.frame(V);
    assert!(
        asked.borrow().is_empty(),
        "moving and scrolling ask nothing"
    );
    assert!(s.grid.snapshot().row_menu().is_none());

    s.input(|g| g.action(Action::OpenRowMenu));
    let effects = s.effects();
    assert!(effects.contains(&Effect::RowActionsRequested { rows: vec![Key(5)] }));
    assert_eq!(*asked.borrow(), vec![Key(5)], "only the focused row");
    s.frame(V);
    s.frame(V);
    assert_eq!(asked.borrow().len(), 1, "an open menu asks no more");
    let snapshot = s.grid.snapshot();
    let menu = snapshot.row_menu().expect("the menu is open");
    assert_eq!(menu.row, Key(5));
    assert!(menu.answered);
}

#[test]
fn without_a_catalogue_the_menu_does_not_open() {
    let mut s = table(Vec::new(), Rc::new(|_| Vec::new()));
    assert!(s.grid.refuses(&Action::OpenRowMenu));
    s.input(|g| g.action(Action::OpenRowMenu));
    assert_eq!(s.effects(), vec![]);
    assert!(s.grid.snapshot().row_menu().is_none());
    assert!(s.source.asked.borrow().is_empty());
}

#[test]
fn greyed_entries_carry_their_condition_or_why_they_are_broken() {
    let mut catalogue = shipments();
    catalogue.push(RowAction::invoke("resume", "Resume").broken("no such verb"));
    let mut s = table(
        catalogue,
        Rc::new(|_| {
            vec![
                ("track".into(), Availability::Available),
                (
                    "abandon".into(),
                    Availability::Inapplicable {
                        condition: "state is running".into(),
                    },
                ),
                (
                    "explain".into(),
                    Availability::Broken {
                        reason: "bad params".into(),
                    },
                ),
                ("resume".into(), Availability::Available),
            ]
        }),
    );
    s.input(|g| g.action(Action::OpenRowMenu));
    s.frame(V);
    assert_eq!(
        menu_labels(&mut s),
        [
            "Track",
            "Abandon (state is running)",
            "Explain (broken: bad params)",
            "Resume (broken: no such verb)",
        ],
        "notes the row doesn't take is left out"
    );

    // A greyed entry's key runs nothing and leaves the menu open.
    s.input(|g| g.action(Action::TypeText("a".into())));
    assert_eq!(invoked(&s.effects()), vec![]);
    assert!(s.grid.snapshot().row_menu().is_some());
}

#[test]
fn the_menu_lists_open_actions_then_the_sources_then_the_hosts() {
    let mut s = table(
        shipments(),
        Rc::new(|_| available(&["track", "notes", "abandon", "explain"])),
    );
    let mut host = Host {
        catalogue: vec![
            RowAction::invoke("copy-link", "Copy link").key('c'),
            RowAction::open("browser", "Open in browser").key('b'),
            RowAction::invoke("track", "Track (host)"),
        ],
        asked: Vec::new(),
    };
    let catalogue = host.catalogue();
    s.grid.set_row_actions(ActionOrigin::Host, catalogue);

    s.input(|g| g.action(Action::OpenRowMenu));
    let effects = s.effects();
    s.frame(V);
    let snapshot = s.grid.snapshot();
    assert!(
        !snapshot.row_menu().unwrap().answered,
        "the host's part is still due"
    );
    assert!(snapshot.row_menu().unwrap().entries.is_empty());
    for e in &effects {
        if let Effect::RowActionsRequested { rows } = e {
            s.grid
                .answer_row_actions(ActionOrigin::Host, &mut host, rows);
        }
    }
    assert_eq!(host.asked, vec![Key(2)]);
    assert_eq!(s.grid.action_origin("track"), Some(ActionOrigin::Source));
    assert_eq!(s.grid.action_origin("copy-link"), Some(ActionOrigin::Host));
    assert_eq!(s.grid.action_origin("nothing"), None);
    assert_eq!(
        menu_labels(&mut s),
        [
            "Open notes",
            "Open in browser",
            "Track",
            "Abandon",
            "Explain",
            "Copy link"
        ],
        "a host action with the source's id is left to the source's"
    );
    let snapshot = s.grid.snapshot();
    let origins: Vec<_> = (snapshot.row_menu().unwrap().entries.iter())
        .map(|e| e.origin)
        .collect();
    assert_eq!(
        origins,
        [
            ActionOrigin::Source,
            ActionOrigin::Host,
            ActionOrigin::Source,
            ActionOrigin::Source,
            ActionOrigin::Source,
            ActionOrigin::Host,
        ]
    );

    // Host actions run by their keys as the source's do.
    s.input(|g| g.action(Action::TypeText("c".into())));
    assert_eq!(
        invoked(&s.effects()),
        [("copy-link".to_string(), vec![Key(2)])]
    );
}

#[test]
fn keys_cursor_and_cancel_in_the_menu() {
    let mut s = table(
        shipments(),
        Rc::new(|_| available(&["track", "notes", "abandon", "explain"])),
    );
    s.input(|g| g.action(Action::OpenRowMenu));
    s.frame(V);
    assert_eq!(s.grid.snapshot().row_menu().unwrap().cursor, 0);

    // Keys other than the entries' do nothing, and focus moves are the
    // cursor's while the menu is open.
    s.input(|g| g.action(Action::TypeText("z".into())));
    let down = Action::MoveFocus {
        axis: Axis::Rows,
        by: FocusStep::Item,
        forward: true,
        extend: false,
    };
    s.input(|g| g.action(down.clone()));
    s.input(|g| g.action(down.clone()));
    let effects = s.effects();
    assert!(!effects.iter().any(|e| matches!(
        e,
        Effect::FocusChanged { .. } | Effect::TextTyped { .. } | Effect::ActionInvoked { .. }
    )));
    let snapshot = s.grid.snapshot();
    assert_eq!(snapshot.focus(Axis::Rows).unwrap().key, Some(Key(2)));
    let menu = snapshot.row_menu().unwrap();
    assert_eq!(menu.cursor, 2);
    assert_eq!(menu.entries[2].action.id, "abandon");

    // Activate runs the entry under the cursor and closes the menu.
    s.input(|g| g.action(Action::Activate));
    let effects = s.effects();
    assert_eq!(invoked(&effects), [("abandon".to_string(), vec![Key(2)])]);
    assert_eq!(activated(&effects), 0);
    assert!(s.grid.snapshot().row_menu().is_none());

    // A key runs its entry.
    s.input(|g| g.action(Action::OpenRowMenu));
    s.frame(V);
    s.input(|g| g.action(Action::TypeText("e".into())));
    assert_eq!(
        invoked(&s.effects()),
        [("explain".to_string(), vec![Key(2)])]
    );

    // Cancel, or the menu key again, closes it running nothing.
    for close in [Action::Cancel, Action::OpenRowMenu] {
        s.input(|g| g.action(Action::OpenRowMenu));
        s.frame(V);
        s.input(|g| g.action(close));
        assert_eq!(invoked(&s.effects()), vec![]);
        assert!(s.grid.snapshot().row_menu().is_none());
    }

    // A click on an entry runs it.
    s.input(|g| g.action(Action::OpenRowMenu));
    s.frame(V);
    s.input(|g| g.choose_row_action(1));
    assert_eq!(invoked(&s.effects()), [("track".to_string(), vec![Key(2)])]);
}

#[test]
fn the_menu_closes_when_focus_leaves_its_row() {
    let mut s = table(shipments(), Rc::new(|_| available(&["track"])));
    s.input(|g| g.action(Action::OpenRowMenu));
    s.frame(V);
    assert!(s.grid.snapshot().row_menu().is_some());
    let removed = s.source.table.remove(Axis::Rows, 2, 1);
    s.input(|g| g.notify(Axis::Rows, removed));
    s.frame(V);
    assert!(s.grid.snapshot().row_menu().is_none());
}

#[test]
fn activate_runs_the_default_else_the_first_open_action_else_activates() {
    let catalogue = vec![
        RowAction::invoke("track", "Track"),
        RowAction::open("notes", "Open notes"),
        RowAction::open("map", "Open map"),
        RowAction::invoke("explain", "Explain").default_action(true),
    ];
    let inapplicable = |id: &str| {
        (
            id.to_string(),
            Availability::Inapplicable {
                condition: "no".into(),
            },
        )
    };
    // Row 0 takes the default; row 1 has it greyed and its first Open
    // action greyed too; row 2 takes nothing; row 3 only Invoke actions.
    let rule: Rule = Rc::new(move |row| match row.0 {
        0 => available(&["track", "notes", "explain"]),
        1 => {
            let mut a = available(&["track", "map"]);
            a.push(inapplicable("explain"));
            a.insert(0, inapplicable("notes"));
            a
        }
        3 => available(&["track"]),
        _ => Vec::new(),
    });
    let mut s = table(catalogue, rule);
    let activate = |s: &mut Scenario<ActionTable>, row: u64| {
        s.input(|g| g.set_focus(Key(row), Key(1)));
        s.frame(V);
        s.pump();
        s.input(|g| g.action(Action::Activate));
        s.effects()
    };

    let effects = activate(&mut s, 0);
    assert_eq!(invoked(&effects), [("explain".to_string(), vec![Key(0)])]);
    assert_eq!(activated(&effects), 0);
    let effects = activate(&mut s, 1);
    assert_eq!(invoked(&effects), [("map".to_string(), vec![Key(1)])]);
    for row in [2, 3] {
        let effects = activate(&mut s, row);
        assert_eq!(invoked(&effects), vec![]);
        assert!(effects.contains(&Effect::Activated {
            row: Key(row),
            col: Key(1),
            drill_down: None
        }));
    }
    assert_eq!(
        *s.source.asked.borrow(),
        [Key(0), Key(1), Key(2), Key(3)],
        "each Activate asks once, for its row"
    );
}

#[test]
fn activate_without_a_catalogue_emits_activated_at_once() {
    let mut s = table(Vec::new(), Rc::new(|_| Vec::new()));
    s.input(|g| g.action(Action::Activate));
    let queued: Vec<Effect> = std::iter::from_fn(|| s.grid.poll_effect())
        .map(|e| e.effect)
        .collect();
    assert_eq!(
        queued,
        [Effect::Activated {
            row: Key(2),
            col: Key(1),
            drill_down: None
        }]
    );
}

#[test]
fn a_double_click_runs_the_activate_chain() {
    let catalogue = vec![RowAction::open("notes", "Open notes")];
    let mut s = table(catalogue, Rc::new(|_| available(&["notes"])));
    // Row 3's middle column: past the 4-wide band, under the 1-high header.
    s.input(|g| {
        g.pointer(PointerEvent::down(15.0, 4.5));
        g.pointer(PointerEvent::up(15.0, 4.5));
        g.pointer(PointerEvent::down(15.0, 4.5).clicks(2));
        g.pointer(PointerEvent::up(15.0, 4.5));
    });
    let effects = s.effects();
    assert_eq!(invoked(&effects), [("notes".to_string(), vec![Key(3)])]);
    assert_eq!(activated(&effects), 0);
}

#[test]
fn a_right_click_focuses_the_cell_and_opens_its_rows_menu() {
    let mut s = table(shipments(), Rc::new(|_| available(&["track"])));
    s.input(|g| g.pointer(PointerEvent::down(15.0, 5.5).button(Button::Secondary)));
    let effects = s.effects();
    assert!(effects.contains(&Effect::RowActionsRequested { rows: vec![Key(4)] }));
    s.frame(V);
    let snapshot = s.grid.snapshot();
    assert_eq!(snapshot.focus(Axis::Rows).unwrap().key, Some(Key(4)));
    assert_eq!(snapshot.row_menu().unwrap().row, Key(4));

    // A press anywhere closes it.
    s.input(|g| g.pointer(PointerEvent::down(15.0, 3.5)));
    s.input(|g| g.pointer(PointerEvent::up(15.0, 3.5)));
    s.frame(V);
    assert!(s.grid.snapshot().row_menu().is_none());
}

#[test]
fn an_activate_waiting_on_withdrawn_catalogues_activates() {
    let mut s = table(shipments(), Rc::new(|_| Vec::new()));
    s.input(|g| g.action(Action::Activate));
    let queued: Vec<Effect> = std::iter::from_fn(|| s.grid.poll_effect())
        .map(|e| e.effect)
        .collect();
    assert_eq!(queued, [Effect::RowActionsRequested { rows: vec![Key(2)] }]);
    s.input(|g| g.set_row_actions(ActionOrigin::Source, Vec::new()));
    assert_eq!(activated(&s.effects()), 1);
}

#[test]
fn an_activate_left_unanswered_is_dropped_by_cancel_or_a_focus_move() {
    let mut s = table(shipments(), Rc::new(|_| available(&["notes"])));
    let host = vec![RowAction::invoke("copy-link", "Copy link")];
    s.grid.set_row_actions(ActionOrigin::Host, host);
    // The host never answers, so Activate waits.
    s.input(|g| g.action(Action::Activate));
    assert_eq!(invoked(&s.effects()), vec![]);
    s.input(|g| g.action(Action::Cancel));
    s.input(|g| g.row_actions_answered(ActionOrigin::Host, Key(2), Vec::new()));
    let effects = s.effects();
    assert_eq!((invoked(&effects), activated(&effects)), (vec![], 0));

    s.input(|g| g.action(Action::Activate));
    s.effects();
    s.input(|g| g.set_focus(Key(4), Key(1)));
    s.frame(V);
    s.input(|g| g.row_actions_answered(ActionOrigin::Host, Key(2), Vec::new()));
    let effects = s.effects();
    assert_eq!((invoked(&effects), activated(&effects)), (vec![], 0));
}

#[test]
fn a_repeat_activate_on_a_waiting_row_asks_again_with_the_latest_column() {
    let mut s = table(shipments(), Rc::new(|_| Vec::new()));
    let host = vec![RowAction::invoke("copy-link", "Copy link")];
    s.grid.set_row_actions(ActionOrigin::Host, host);
    s.input(|g| g.action(Action::Activate));
    s.input(|g| g.set_focus(Key(2), Key(0)));
    s.input(|g| g.action(Action::Activate));
    let asked = (s.effects().into_iter())
        .filter(|e| matches!(e, Effect::RowActionsRequested { .. }))
        .count();
    assert_eq!(asked, 2, "the repeat asks again");
    // The source answered both through the pump; the host's one answer completes it, once.
    s.input(|g| g.row_actions_answered(ActionOrigin::Host, Key(2), Vec::new()));
    let effects = s.effects();
    let activations: Vec<_> = (effects.iter())
        .filter(|e| matches!(e, Effect::Activated { .. }))
        .collect();
    assert_eq!(
        activations,
        [&Effect::Activated {
            row: Key(2),
            col: Key(0),
            drill_down: None
        }]
    );
}

#[test]
fn a_catalogue_changed_under_the_open_menu_puts_the_cursor_on_its_first_available() {
    let greyed = |id: &str| {
        let condition = "no".to_string();
        (id.to_string(), Availability::Inapplicable { condition })
    };
    let mut s = table(
        shipments(),
        Rc::new(move |_| {
            vec![
                greyed("notes"),
                greyed("track"),
                ("explain".into(), Availability::Available),
            ]
        }),
    );
    s.grid.set_row_actions(
        ActionOrigin::Host,
        vec![RowAction::invoke("copy-link", "Copy link")],
    );
    s.input(|g| g.action(Action::OpenRowMenu));
    s.frame(V);
    // The host never answers; withdrawing its catalogue readies the menu.
    s.input(|g| g.set_row_actions(ActionOrigin::Host, Vec::new()));
    let snapshot = s.grid.snapshot();
    let menu = snapshot.row_menu().unwrap();
    assert!(menu.answered);
    assert_eq!(menu.entries[menu.cursor].action.id, "explain");
}

#[test]
fn a_catalogue_changed_under_the_open_menu_asks_for_the_row_again() {
    let mut s = table(shipments(), Rc::new(|_| available(&["track"])));
    let mut host = Host {
        catalogue: vec![RowAction::invoke("copy-link", "Copy link")],
        asked: Vec::new(),
    };
    let catalogue = host.catalogue();
    s.grid.set_row_actions(ActionOrigin::Host, catalogue);
    s.input(|g| g.action(Action::OpenRowMenu));
    for e in s.effects() {
        if let Effect::RowActionsRequested { rows } = e {
            s.grid
                .answer_row_actions(ActionOrigin::Host, &mut host, &rows);
        }
    }
    assert_eq!(menu_labels(&mut s), ["Track", "Copy link"]);

    // The host's catalogue changes: its old answer is dropped and the row asked for again.
    host.catalogue = vec![RowAction::invoke("share", "Share")];
    let catalogue = host.catalogue();
    s.input(|g| g.set_row_actions(ActionOrigin::Host, catalogue));
    assert!(!s.grid.snapshot().row_menu().unwrap().answered);
    let effects = s.effects();
    assert!(effects.contains(&Effect::RowActionsRequested { rows: vec![Key(2)] }));
    for e in effects {
        if let Effect::RowActionsRequested { rows } = e {
            s.grid
                .answer_row_actions(ActionOrigin::Host, &mut host, &rows);
        }
    }
    assert_eq!(menu_labels(&mut s), ["Track", "Share"]);

    // Declaring the same catalogue again asks nothing.
    let catalogue = host.catalogue();
    s.input(|g| g.set_row_actions(ActionOrigin::Host, catalogue));
    assert_eq!(s.effects(), vec![]);
}

#[test]
fn an_activate_waiting_on_an_origin_whose_catalogue_is_withdrawn_goes_on() {
    let mut s = table(shipments(), Rc::new(|_| available(&["notes"])));
    let mut host = Host {
        catalogue: vec![RowAction::invoke("copy-link", "Copy link")],
        asked: Vec::new(),
    };
    let catalogue = host.catalogue();
    s.grid.set_row_actions(ActionOrigin::Host, catalogue);
    s.input(|g| g.action(Action::Activate));
    // Only the host answers; the source's part is still due.
    let queued: Vec<Effect> = std::iter::from_fn(|| s.grid.poll_effect())
        .map(|e| e.effect)
        .collect();
    assert_eq!(queued, [Effect::RowActionsRequested { rows: vec![Key(2)] }]);
    s.grid
        .answer_row_actions(ActionOrigin::Host, &mut host, &[Key(2)]);
    assert_eq!(s.effects(), vec![]);
    // The source withdraws its catalogue: the host's answer is all Activate needs.
    s.input(|g| g.set_row_actions(ActionOrigin::Source, Vec::new()));
    let effects = s.effects();
    assert_eq!((invoked(&effects), activated(&effects)), (vec![], 1));
}

#[test]
fn the_same_catalogue_declared_again_keeps_the_cursor() {
    let mut s = table(
        shipments(),
        Rc::new(|_| available(&["track", "notes", "abandon"])),
    );
    s.input(|g| g.action(Action::OpenRowMenu));
    s.frame(V);
    let down = Action::MoveFocus {
        axis: Axis::Rows,
        by: FocusStep::Item,
        forward: true,
        extend: false,
    };
    s.input(|g| g.action(down));
    assert_eq!(s.grid.snapshot().row_menu().unwrap().cursor, 1);
    s.input(|g| g.set_row_actions(ActionOrigin::Source, shipments()));
    assert_eq!(s.grid.snapshot().row_menu().unwrap().cursor, 1);
    assert_eq!(s.effects(), vec![], "nothing asked again");
}
