# What flotilla's tables would chart

Research ticket [#458](https://github.com/flotilla-org/binnacle/issues/458), under the map [#457](https://github.com/flotilla-org/binnacle/issues/457). The question: what would flotilla and Wheelhouse chart from flotilla's described tables, with which fields, types and roles; whether any table holds history; what Wheelhouse wants to show over time; and which v1 chart each candidate needs and what schema metadata is missing. The v1 chart set and the candidate metadata come from the prior-art research, `docs/research/03-charts-over-row-sources.md` on branch `research/charts`, section "What this means for binnacle".

## Sources

All read locally and read-only. Paths are `path:line` relative to each repository's root, under these prefixes:

- **[F]** flotilla `github/main` at `aa0c911c9b5dc9cb193c78425822cca0b1d5d221` (2026-12-10). The local checkout of `~/dev/flotilla` is on an older `main` (`13de666`, 2026-10-20) that predates the table server, so this is read from an archive of the newer commit.
- **[F0]** flotilla at `13de66639425c0cac04f4b02bb4a1a9530f4560a`, only for ADR 0067, which [F] deleted with the other ADRs in #4067 (`111d008cf`).
- **[W]** wheelhouse `main` at `0f25c0594e00038d6d886deea6aa673a36d94469`.
- **[R]** rigging `origin/main` at `c68e22025148658f376ffb7f362b0e1c52ec97e3`.
- **[B]** binnacle `main` at `6819ec0ad0b16611c7ffc0a12b1f2fcdc475fd99`.

Where a statement is inferred rather than shown by a line, it says so.

## Short answer

- **Every flotilla table is current state per key, except the `<kind>.log` tables.** Each engine kind has a log projection keyed by `home, sequence` with the record `name`, `cause`, `edge`, `from`, `to` and `at`. That is history, but keyed by log position, not by key plus time, and it can be read only as a bounded snapshot with no watch.
- **The strongest chart candidates are counts by state and state over time for convoys, agent sessions and messages.** Counts by state work today through the server's `count` and `values` messages. State over time needs either the log tables or recording upserts from the moment a chart opens; the `since` role gives the start of each current run either way.
- **Few fields are measures.** The numbers in flotilla's tables are mostly sequences, generations and positions. Real measures are few: `age_seconds` on the dispatch queue, `bytes` on session logs, `unbound_after` on messages, promise counts on the convoy query rows, and durations that exist only as pairs of timestamps.
- **Wheelhouse wants a convoy activity sparkline, ages, "cost over time" and grouping by status.** Only grouping by status is served by current tables. No table holds cost, and activity history is not kept.
- **The largest metadata gaps:** flotilla sends enum values as `constraints.enum`, which binnacle does not read as `categories`; enum order is storage code order, not lifecycle order; no field carries a unit; there is no measure or dimension mark, no state colour or severity, no entity role on log rows, and no end time or duration field.

## The tables flotilla serves

flotillad's table routes are `/tables`, `/tables/{table}` and `/tables/{table}/rows`, plus the same messages on the `/v1/surface` WebSocket ([F] `docs/tables.md:9-21`, `:282-300`). The HTTP adapter is `crates/flotilla-daemon/src/server/http/table_api.rs` and the sources are in `crates/flotilla-daemon/src/server/tables.rs`. A table comes from one of five sources ([F] `crates/flotilla-daemon/src/server/tables.rs:699-728`):

| Source | Tables | Lifetime |
|---|---|---|
| Resource | `projects`, `convoys`: Kubernetes-shaped documents read through a subject registration ([F] `docs/tables.md:263`) | stored, replicated |
| Decided (engine) | one root table per engine kind, one per nested collection, and `<root>.log` ([F] `docs/tables.md:266`; `crates/flotilla-daemon/src/server/tables/decided.rs:55-62`) | stored, replicated |
| Derived | `verbs`, `verbs_params` ([F] `crates/flotilla-daemon/src/server/verbs.rs:33-35`) | per daemon run |
| Memory | `session_logs` ([F] `crates/flotilla-daemon/src/runtime/session_logs.rs:571-604`; `docs/tables.md:265`) | per daemon run, not replicated |
| Query | named queries: `convoy_row`, `independent_row`, `issue_row`, `checkout_row`, `awareness_node`, `standing_role_row`, `project_repositories_row`, `dispatch_queue_row`, each with child tables ([F] `docs/tables.md:264`; `crates/flotilla-daemon/src/server/tables/query.rs:23-53`) | per daemon run |

The recorded listing fixture shows the resource and engine kinds a daemon listed on 2026-11-01: Convoy, Project, Message, AgentSession, Host, Environment, TerminalSession, ChangeRequest, Issue and about thirty more ([F] `crates/flotilla-table/fixtures/listing.json`; `crates/flotilla-table/fixtures/README.md:11`).

### Roles flotilla emits

Roles are an array of strings in each field ([F] `docs/tables.md:245`). They come from structure, never from column names ([F0] `docs/adr/0067-tables-describe-themselves-on-the-wire.md:66-70`):

- **`key`** on every primary key column, and **`ref`** on references ([F] `crates/flotilla-schema/src/layout.rs:157-166`, `:181-185`). Engine tables are keyed by `resource.home` and `resource.name` ahead of their own key ([F] `crates/flotilla-daemon/src/server/tables.rs:882-891`; `docs/tables.md:234`).
- **`time`** on every timestamp column, automatically ([F] `crates/flotilla-schema/src/layout.rs:163-165`, `:186`). So every `datetime` field is a `time` field, whether it is an event time, a deadline or a creation time.
- **`state`** and **`since`** on a stored kind's state label and its `<field>_since` timestamp ([F] `crates/flotilla-schema/src/state.rs:53-59`). The resource tables add `state` to `status.phase` by hand ([F] `crates/flotilla-daemon/src/server/tables.rs:148`).
- **`sequence`** on log positions and record versions, **`transition-from`** and **`transition-to`** on the log's `from` and `to` ([F] `crates/flotilla-schema/src/frictionless.rs:226-240`; `crates/flotilla-schema/src/layout.rs:106-107`).
- **`caption`** and **`badge`** for cards, from `Described::Role` marks ([F] `crates/flotilla-schema/src/descriptor.rs:120-125`; for example `crates/flotilla-state-machines/src/machines/agent_session.rs:367-368`).

Named-query tables are described by a describe-only derive whose field attributes are only `key`, `child`, `intern`, `flatten` and `code` ([F] `crates/flotilla-schema-derive/src/attrs.rs:120-131`). So their enum fields, such as `ConvoyRow.phase`, carry no `state` role; their only roles are `key` and the automatic `time` (inferred from the attribute list and from `state` being added only at `state.rs:56` and `tables.rs:148`).

### Enums, units and titles on the wire

- **Enums cross as `constraints.enum`, never as `categories`.** The renderer writes a code column's values into `constraints.enum` ([F] `crates/flotilla-schema/src/frictionless.rs:109-111`), and a test asserts that no `categories` property is written ([F] `crates/flotilla-schema/src/frictionless.rs:258-259`). The values are the readable variant names, in code order ([F] `crates/flotilla-schema/src/frictionless.rs:71-85`; `docs/tables.md:198`). For stored enums code order is ascending by short code ([F] `crates/flotilla-schema/src/descriptor.rs:314-315`), so the convoy's states `op`, `de`, `ab`, `re` come out as Abandoned, Delivered, Open, Retired: alphabetical by code, not lifecycle order (inferred from those two lines and the codes at `crates/flotilla-state-machines/src/machines/convoy.rs:424-438`).
- **binnacle reads `categories`, not `constraints.enum`, into `Field::categories`** ([B] `crates/binnacle-described/src/message.rs:218-219`). It reads `constraints.enum` only to type filter conditions ([B] `crates/binnacle-described/src/clause.rs:90-96`). So every flotilla enum field reaches binnacle with `categories: None`.
- **No table sets a unit.** The property slot carries one ([F] `crates/flotilla-schema/src/layout.rs:211-214`), and ADR 0067 ruled units are meaning ([F0] `docs/adr/0067-tables-describe-themselves-on-the-wire.md:167`), but the only `"unit"` in [F]'s crates is a test ([F] `crates/flotilla-schema/src/frictionless.rs:320`, `:329`), and the derive has no unit attribute.
- **Titles** are set only on the resource tables' common columns ([F] `crates/flotilla-daemon/src/server/tables.rs:179-197`) and on `address` columns.

## History

**No table has key plus time in its primary key.** What exists:

1. **`<kind>.log`, the per-kind projection of the per-home event log.** Its key is `home` and `sequence` (role `sequence`); its other columns are `name` (the record name, plain text, no role), `cause` (Create, Edit, Edge, Delete, Expunge), `edge` (the kind's edge names), `from` and `to` (the state's labels, roles `transition-from` and `transition-to`) and `at` (a timestamp, so role `time`) ([F] `crates/flotilla-schema/src/frictionless.rs:218-241`; `docs/tables.md:266`). One exists for every engine kind ([F] `crates/flotilla-daemon/src/server/tables/decided.rs:61-62`). It is history: each row is a state change of one record at one time. But:
   - **No watch.** A watch on a log table is refused, "log watches require an incremental log port" ([F] `crates/flotilla-daemon/src/server/tables.rs:1083-1086`).
   - **One bounded snapshot.** Cursor, offset, count, values and any sort but `home, sequence` are refused ([F] `crates/flotilla-daemon/src/server/tables.rs:1087-1096`; `docs/tables.md:69`). `limit` is at most 10,000 ([F] `crates/flotilla-daemon/src/server/tables.rs:315-317`), and the read takes `limit + 1` rows of the filtered log ([F] `crates/flotilla-daemon/src/server/tables/decided.rs:432-437`). With no cursor, a log longer than 10,000 matching rows cannot be read past its oldest 10,000 (inferred). `where` is not refused, so a window such as `at > timestamp(...)` is likely the way to bound it (inferred: the refusal list omits `where`, and `log_read` takes the filter).
   - **Only the root state.** The projection drops the edge's arguments: `TableSet::log_table` has `arguments` and `effect` columns ([F] `crates/flotilla-schema/src/descriptor.rs:724-727`) that the projection leaves out. A change inside a label, such as an agent session's `Observe` edge, which moves Live to Live and changes only `activity` ([F] `crates/flotilla-state-machines/src/machines/agent_session.rs:436-439`), shows in the log as an `Observe` from Live to Live with no activity value. So activity history, and promise progress (the convoy's `Submit` and `Keep` edges, [F] `crates/flotilla-state-machines/src/machines/convoy.rs:1099-1132`), cannot be rebuilt from the log (inferred).
2. **The observed diagram.** `?format=observed` on an engine table already aggregates the log server-side into transition counts, as a mermaid `stateDiagram` ([F] `crates/flotilla-daemon/src/server/tables.rs:920-943`; `docs/tables.md:35`). It is the one chart-like rendering flotilla has, a count of `(from, to)` pairs.
3. **`since`.** Every engine state carries `<state>_since`, the time its current label was entered ([F] `crates/flotilla-schema/src/state.rs:53-59`). It is not history, but it gives the start of the current run for each key, which a chart that records upserts from when it opens can use to start each run at its true start rather than at chart open.
4. **Records tables** (`convoy_seats`, `convoy_promises`, `convoy_subjects`, `convoy_promises_submissions`) are append-only, each row stamped with the `version` that appended it ([F] `crates/flotilla-schema/src/descriptor.rs:63-74`; `crates/flotilla-engine-store/tests/snapshots/convoy_schema_view.md:8-15`). They grow, but their stamp is a sequence, not a time.

**Retired records vanish from reads.** Convoy and AgentSession declare a retired state, and a read serves none of a retired record's rows in any of the kind's tables, though the log keeps its entries ([F] `docs/tables.md:170`). So any count or histogram over current rows, such as convoys created per day from `metadata.creationTimestamp`, undercounts the past: it sees only unretired convoys.

**Plans.** ADR 0067 listed "historical records (edge history)" among what the self-describing form should serve ([F0] `docs/adr/0067-tables-describe-themselves-on-the-wire.md:17-21`) and chose the per-home event `log`, which "replaced the per-kind history tables" ([F0] same file `:53`). The `History` table role still exists in the descriptor ([F] `crates/flotilla-schema/src/descriptor.rs:73-74`) but no kind outside the schema crates' own tests uses `#[store(history)]` (all eight matches in [F]'s crates are in `flotilla-schema`, `flotilla-schema-derive` and `flotilla-schema-sqlite`). The refusal "log watches require an incremental log port" suggests a log watch is expected later; nothing else in [F] plans time-series tables (inferred from absence: no `chart`, `time series` or `histogram` in [F]'s `docs/`, `specs/` or `CONTEXT.md`). Numeric load metrics exist but outside the described tables, as Prometheus text on a separate route ([F] `crates/flotilla-daemon/src/server/http/metrics.rs:1`, `:23-35`). [R] holds no described-table types: its crates are streams, SSH, Tender, Purser, HTTP wire rules, the condition language and the verbs client model ([R] `README.md:33-51`).

## Chart candidates

Each candidate names the table, the fields and their wire types and roles, the v1 chart, where its numbers come from, and what is missing. "Today" means binnacle could draw it from what flotilla sends now, given the chart core.

### 1. Convoys by state (bar, stat)

- **Engine `convoy`:** `state`, string with `constraints.enum` Open, Delivered, Abandoned, Retired (role `state`), and `state_since` (`datetime`, roles `time`, `since`) ([F] `crates/flotilla-state-machines/src/machines/convoy.rs:374-438`; `crates/flotilla-engine-store/tests/snapshots/schema_view.md:9`, `:28`). Also `project` (address), `role`, `launch_of`, `workflow_ref`, `priority`, and the end data `disposition`, `cause`, `reason`.
- **Resource `convoys`:** `status.phase` (`string`, role `state`, no enum), `metadata.creationTimestamp` and `metadata.deletionTimestamp` (`datetime`, role `time`), key `metadata.name` ([F] `crates/flotilla-daemon/src/server/tables.rs:133-155`; `crates/flotilla-table/fixtures/convoys.json`). Its phases are Pending, Active, Interrupted, Landing, Landed, Failed, Abandoned, Ended ([F] `crates/flotilla-resources/src/convoy.rs:1704-1721`). It holds no `since` ([F] `docs/tables.md:257`).
- **Query `convoy_row`:** `phase` (enum, no role), `started_at`, `finished_at` ([F] `crates/flotilla-protocol/src/result_set.rs:1178-1257`; phases at `:1023-1038`).

**Charts:** a bar of count by state, and stats of open, landed and failed counts. **Numbers:** the server's `values` message (the 100 most frequent values of a field with counts, kept live) and `count` with `scope` and `where` ([F] `docs/tables.md:57-58`, `:64`, `:123-124`). Both already exist in binnacle as `Values` and `Count` ([B] `crates/binnacle-described/src/message.rs:37-53`). **Today:** yes for counts. **Missing:** the state order and colours. binnacle gets no `categories` (above), the enum order is code order, and `status.phase` has no enum at all, so a bar would order states by count or by name and colour them by palette position. A lifecycle order and a severity per state (active, waiting, done, failed) are needed; flotilla knows the terminal set only in code (`ConvoyPhase::is_terminal`, [F] `crates/flotilla-resources/src/convoy.rs:1723-1727`).

### 2. Convoy and agent session state over time (state timeline)

- **From history:** `convoy.log` or `agent_session.log`: entity `name`, time `at`, state `to` (role `transition-to`), with `edge` and `cause` (above).
- **From live rows:** engine `convoy` (`state`, `state_since`), and `agent_session` with `state` (Live, Ended, Retired) and the datum `activity` (Working, NeedsInput, Idle, Interrupted) with `activity_since` ([F] `crates/flotilla-state-machines/src/machines/agent_session.rs:62-87`, `:300-314`). `activity` has role `badge`, not `state` ([F] same file `:368`), and `activity_since` gets only `time` (inferred: it is a datum's timestamp, not a label's, `state.rs:53-59`).
- **Messages:** `message.state` (Pending, Awaiting, Settled, Dropped) with `state_since`, `delivered_at`, `deadline` ([F] `crates/flotilla-state-machines/src/machines/message.rs:159-197`, `:309-319`).

**Chart:** state timeline, one lane per convoy or session. **Numbers:** raw rows. **Today:** partly. From the log, a timeline of root states is possible for the window a bounded read returns, but not live, and not for activity. From live rows, recording each upsert from chart open works, and `since` places the first run's start correctly. **Missing:**
- The log's entity has no role. A state timeline needs time, entity and state; the log gives `time` on `at` and `transition-to` on `to`, but `name` (the entity) is plain text, and the key is `home, sequence`. A chart would need an entity role, or the rule that `name` plus `home` names the record (inferred from `docs/tables.md:234` and `frictionless.rs:226-232`).
- binnacle's candidate list has `state` and an end time, but not `since`, `transition-from` or `transition-to`. Those roles exist in flotilla and are exactly what a timeline reads.
- Activity is not a state by role, so inference would not find it; and its history is not kept.
- A log watch, and paging or a time window on the log, for anything beyond 10,000 rows.

### 3. Convoy durations (histogram, stat)

- **Query `convoy_row`:** `started_at`, `finished_at` (`datetime`, `time`); **its child `vessels`:** `ready_at`, `started_at`, `finished_at` and `phase` (WorkPhase: Pending through Abandoned) ([F] `crates/flotilla-protocol/src/result_set.rs:1229-1232`, `:1395-1425`, `:1066-1081`).
- **Engine `message`:** `state_since` against `delivered_at`, and `deadline` ([F] `crates/flotilla-state-machines/src/machines/message.rs:189`, `:311-318`).

**Chart:** histogram of time to land, stat of median duration. **Numbers:** a duration is `finished_at - started_at`, a computed value, then binned. **Today:** no. **Missing:** a duration field or a declared pair (start and end roles) so a chart can compute one, a numeric bucket level (gap 1 in the prior-art research), and the retired-records caveat: only convoys the query still serves are counted.

### 4. Activity over time (time series, bar by time bucket)

- **`<kind>.log`:** count of entries per time bucket, split by `edge` or `cause` (convoys created, delivered, abandoned per hour; messages delivered per hour).
- **Resource `convoys`:** `metadata.creationTimestamp` per day, over unretired convoys only.

**Chart:** time series or bar of counts by time bucket. **Numbers:** a grouping by a time bucket with `count`. **Today:** no. **Missing:** a bucketed time level in binnacle's grouping, and on flotilla's side either a log watch or `values` and `count` on log tables, which are refused today ([F] `docs/tables.md:69`). The observed diagram shows flotilla already aggregates the log on the server for one shape ([F] `crates/flotilla-daemon/src/server/tables.rs:935-943`), which suggests where an aggregate read of the log could live (inferred).

### 5. Promise progress per convoy (stacked bar)

- **Engine `convoy_promises`:** one row per promise with `progress` (Pending, Submitted, Kept, Retracted; a `State`, so roles `state` and `since` on `progress` and `progress_since`), `kind`, `label` and owner ([F] `crates/flotilla-state-machines/src/machines/convoy.rs:145-157`, `:186-202`; inferred roles from `state.rs:53-59`).
- **Query `convoy_row`'s `promise_counts`:** a child table of counts by vessel or role, then promise state ([F] `crates/flotilla-protocol/src/result_set.rs:1179-1183`).

**Chart:** stacked bar, one bar per convoy, segments by progress. **Numbers:** a grouping of `convoy_promises` by the convoy key and `progress` with `count`, or the pre-counted integers of `promise_counts`. **Today:** the grouping exists in binnacle; this chart needs the chart core only. **Missing:** for `promise_counts`, a mark that the integer is a count (a measure, additive), and the progress order and colours, as for candidate 1.

### 6. Dispatch queue age and session log volume (bar gauge, histogram)

- **Query `dispatch_queue_row`:** key `namespace`, `project`, `issue`; `ready_observed_at` (`datetime`), `age_seconds` (integer), `attention` (boolean); and inside `score`, `unblock_count`, `conflict_penalty`, `project_share`, `project_active_crews`, `mission_active_crews` ([F] `crates/flotilla-protocol/src/query.rs:21-36`; `crates/flotilla-protocol/src/dispatch.rs:73-86`).
- **Memory `session_logs`:** key `address`, `store`; `bytes` (integer), `generation`, `seq`, `flushed_at`, `closed` ([F] `crates/flotilla-daemon/src/runtime/session_logs.rs:511-529`).
- **Engine `message`:** `unbound_after`, an integer in microseconds by its doc comment ([F] `crates/flotilla-state-machines/src/machines/message.rs:190-192`).

**Charts:** a bar gauge of age per ready issue, a histogram of ages, a bar of bytes shipped per session. **Today:** the bars yes, as raw rows. **Missing:** units (`s` on `age_seconds`, `By` on `bytes`, `us` on `unbound_after`), so values format as bare integers; a min and max for gauges (none of these has a natural maximum, so a gauge would need thresholds instead); and a measure or dimension mark, since the same tables hold integers that are not measures (`generation`, `seq`, the convoy's `launch`, the message's `admitted_seq`). Only some of those carry role `sequence`.

### Not candidates

Projects, hosts, environments, forges, credentials, verbs and most definition kinds hold configuration and observations with no state machine and no numeric measures (inferred from their schema views, for example [F] `crates/flotilla-provisioning/tests/snapshots/host_schema_view.md:5-20`). They suit the grid, not charts. Store latency and queue depth are real time series, but they live in the Prometheus route, not in a described table ([F] `crates/flotilla-daemon/src/server/http/metrics.rs:48-60`).

## What Wheelhouse shows and wants

**Shows today.** Wheelhouse's Dashboard takes projects, convoys, agent sessions and the change requests and issues convoys link from the local flotillad's described tables ([W] `docs/roadmap.md:18-21`). `wheelhouse-tables` builds one entity per subject and reads only three roles for its card: `caption`, `state` and `badge` ([W] `crates/wheelhouse-tables/src/subjects.rs:28-32`, `:369-371`). It does not read `since` or `time`, although flotilla documents that cards show `since` ([F] `docs/tables.md:257`). Described tables also open in the Table View over binnacle ([W] `docs/roadmap.md:69-70`, `:105-106`). No chart is implemented in [W] (inferred: no chart code outside design prototypes).

**Wants over time**, from design documents and prototypes, not decisions:

- **A convoy activity sparkline** in the convoy card's Status and Watch profiles, beside a status line, vessels and facts such as Phase, Attempts and Age ([W] `docs/design/card-features-prototype.html:121-139`, `:187-199`). A sparkline needs per-convoy history of something; the nearest flotilla data is agent session `activity`, whose history is not kept (candidate 2).
- **Charts as card content:** a `view` card type with Strip, Chart and Big profiles showing last value and axis labels, mirroring a chart view such as an ML experiment's loss graph ([W] `docs/design/card-features-prototype.html:168-180`, `:193`). An experiment's convoys "might carry a sparkline or a score" ([W] `docs/core/sidebar-design/placement-model.md:210-214`). That data would come from a project, not from flotilla's tables.
- **Overview tiles** showing "stats such as a convoy's cost over time" and grouping by status (active, waiting, landed) ([W] `docs/design/overview-scene.md:254-259`). Grouping by status is candidate 1. No flotilla table holds cost or token use (inferred: no such field in [F]'s crates outside placement's `cost_class`).
- **One live signal per collapsed tab**, a sparkline among them ([W] `docs/design/tab-styles-prototype.html:31`).
- **A linking bus with a time cursor**, so hovering a time in one view highlights it in a chart and a terminal recording ([W] `docs/design/panel-chrome-research.md:257`). This matches the map's settled point that a chart's time window can be set from outside.

## Which v1 chart each candidate needs, and what is missing

| Candidate | v1 chart | Works today? | Missing |
|---|---|---|---|
| Convoys, sessions, messages by state | bar, stat | yes, via `values` and `count` | state order and colours; binnacle reading `constraints.enum`; an enum on resource `status.phase` |
| State over time | state timeline | partly: bounded log read, or record from open | entity role on log rows; `since` and `transition-to` in binnacle's role set; activity as a state; log watch and paging |
| Durations | histogram, stat | no | duration or start and end roles; numeric buckets; retired convoys are not served |
| Activity per time bucket | time series, bar | no | time bucket level; log watch or aggregates on the log |
| Promise progress | stacked bar | with the chart core | measure mark on counts; progress order and colours |
| Ages, bytes | bar gauge, histogram | bars yes | units; min and max or thresholds; measure or dimension mark |
| Wheelhouse sparkline, cost | time series (sparkline) | no | history of activity; no cost field exists |

Metadata gaps, against the prior-art research's candidate list:

1. **Enum categories.** flotilla sends `constraints.enum`; binnacle's `Field::categories` reads only `categories`. Either side can close this: binnacle can read `constraints.enum` as categories without labels, or flotilla can emit Frictionless `categories`, which ADR 0067 named ([F0] `docs/adr/0067-tables-describe-themselves-on-the-wire.md:37`).
2. **Category order and severity.** Code order is not lifecycle order. Charts need an order and a severity or colour class per state value (Grafana's value mappings). flotilla's machines know the order and the terminal set in code.
3. **Units.** None set anywhere. `age_seconds`, `bytes` and `unbound_after` are the first three.
4. **Measure or dimension.** Integers in these tables are more often sequences or positions than measures. The `sequence` role marks some, not all (`generation`, `launch`, `pos`).
5. **Roles binnacle lacks.** flotilla already sends `since`, `sequence`, `transition-from` and `transition-to`. The chart schema should take them rather than invent an end-time role first: `since` is a run's start, and a log row's `to` with its `at` is a state change.
6. **Entity on history rows.** The log's record `name` (with `home`) is the entity, but nothing marks it.
7. **Durations.** No field holds one, and nothing pairs a start with an end.
8. **History reads.** Not metadata, but the largest gap: the log tables have no watch, no paging and no aggregates, and retired records drop out of every other table.
