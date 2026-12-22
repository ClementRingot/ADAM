# Tool reference

| Tool | What it does |
|---|---|
| [`abap_debug`](#abap_debug--capture-one-run) | Arms breakpoints, runs the code and records every stop of that run — or, with `interactive: true`, holds the program at its first stop |
| [`abap_debug_session`](#abap_debug_session--drive-an-interactive-session) | Drives a held program one move at a time: step, continue, inspect, end — and waits for a capture or move that outlasted its call |
| [`abap_breakpoints`](#abap_breakpoints--what-the-debugger-left-for-your-sap-user) | Lists, and removes, what the debugger holds or left behind for your SAP user: breakpoints, listener |
| [`abap_source`](#abap_source--the-active-source-with-line-numbers) | The active source with the line numbers breakpoints use |
| [`abap_search`](#abap_search--find-objects) | Finds objects by name or pattern |

Lines are always numbered as `abap_source` shows the **active** source.

## How a capture works

1. **Resolve.** Breakpoints are resolved against the active source: a `method` breakpoint stops where
   the method is entered, and a line without a statement moves to the next line SAP accepts.
   Everything that can fail on input fails here, before any debugger state exists on SAP.
2. **Arm.** External breakpoints are set for the session's own SAP user, and SAP's debugger listener
   starts (a long poll). If Eclipse or VS Code already debugs that user, the capture refuses instead
   of taking the session over.
3. **Run.** The trigger runs the code: the object's harmless ABAP Unit tests, an OData `GET`, or
   nothing (`trigger: "none"`) while you run it yourself — a Fiori app, a report — as the same SAP user.
4. **Follow.** When the program stops, the capture attaches on the application server the program
   waits on, records the stop (position, call stack, variables, steps), retires a breakpoint once it
   has made its `hits`, and continues to the next stop of the **same run**. If SAP can only attach in
   non-exclusive mode — every work process for exclusive debugging taken — each debugger step would
   commit the program's open database changes, so the capture releases the program at once and says
   why.
5. **Release.** The program runs on to its end, and the capture's breakpoints and listener are removed —
   on every path, errors and timeouts included.

The program runs **once**, however many stops you ask for: a breakpoint in a loop with `hits: 5` shows
five iterations of one run. In a one-shot capture nothing stays stopped after the call returns (a
suspended program holds an SAP work process), so the assistant asks for every variable it needs up
front; to look again, it runs another capture — or starts an interactive session, which holds the
program at step 4 until the session ends.

The protocol behind each step is described in [the ADT debugger protocol](adt-debugger-protocol.md).

## `abap_debug` — capture one run

| Parameter | Description |
|---|---|
| `type`, `name` | The object of `line`, and the default object of every breakpoint and of the unit-test trigger: `CLAS`, `PROG` or `FUNC` |
| `line` | Shorthand for one breakpoint at this line of `type` + `name` |
| `breakpoints` | Up to 20 breakpoints — see [Breakpoints](#breakpoints) |
| `exceptionClass` | Shorthand for one exception breakpoint, e.g. `CX_SY_ZERODIVIDE` |
| `watch` | Up to 5 watchpoints, set at the first stop — see [Watchpoints](#watchpoints) |
| `trigger` | `unittest` (default), `http` or `none` — see [Triggers](#triggers) |
| `triggerName` | The class, program or function group whose unit tests run the code, when it is not the breakpoint's object |
| `url` | `trigger: "http"`: a host-relative OData path, `/sap/opu/odata4/…` or `/sap/opu/odata/sap/<SRV>/…` |
| `runFrom` | `trigger: "none"`: `http` when the user runs the code from a Fiori app or another HTTP call (no SM51 steps), `sapgui` from SAP GUI — see [Runs started from SAP GUI](#triggers) |
| `variables` | Up to 20 expressions read at every stop and after every step: `LV_TOTAL`, `LS_HEAD-VBELN`, `LT_ITEMS`, `LT_ITEMS[3]`, `ME->MV_STATE`, `SY-SUBRC`. Default: every variable of the stopped frame (up to 60) |
| `steps` | Steps after each stop: 0 (default) to 10,000, as far as the budgets allow. Up to 20 come back one entry each; more as a [compact trace](#long-step-runs) |
| `stepMode` | `over` (default), `into` (follow calls) or `out` (return to the caller) |
| `until` | End the steps early: `{ line }` once the program stands on that line of the source the steps started in, `{ changed: "LV_STATUS" }` once that variable changed. Without `steps`: step until it holds |
| `maxSeconds` | Time budget once the program stopped (default 120; ceiling `ABAP_DEBUGGER_MAX_SECONDS`, default 600). A step costs two or three requests to SAP |
| `maxResultKB` | Size budget of the result, in KB of JSON (default 40, about 10k tokens; ceiling `ABAP_DEBUGGER_MAX_RESULT_KB`, default 200) |
| `interactive` | `true`: return at the first stop and keep the program waiting there for [`abap_debug_session`](#abap_debug_session--drive-an-interactive-session) |
| `timeoutSeconds` | How long to wait for the first stop (1-900; default 60, 300 with `trigger: "none"`, where the user reads the steps and opens their session first) |

### Breakpoints

Each item of `breakpoints` is one of these:

| Kind | Shape | Stops |
|---|---|---|
| Line | `{ line, include?, condition?, hits?, type?, name? }` | At that line (1-based, as `abap_source` numbers it) |
| Method | `{ method, include?, condition?, hits?, type?, name? }` | Where the method is entered. `CLAS` only: `get_total`, `zif_order~process`, or a local-class method such as `lhc_travel~validate_dates` |
| Message | `{ message: { id, number, type? }, hits? }` | Where a `MESSAGE` statement issues it — any type when `type` is left out, e.g. `{ id: "ZSD", number: "042", type: "E" }` |
| Statement | `{ statement, hits? }` | At every statement of a kind, e.g. `COMMIT WORK` or `CALL FUNCTION` (a kind SAP does not know is refused with the list of those it does) |
| Exception | `{ exceptionClass, hits? }` | Where the exception is raised |

- `include` (`CLAS`): `implementations` or `testclasses` — detected for `lhc_`, `lcl_` and `ltc_` methods.
- `condition`: an ABAP condition SAP evaluates at the line, so the run stops only where it holds —
  `lv_index = 500`, `ls_item-matnr = 'X' AND sy-tabix > 10`: one pass of a long loop. When SAP cannot
  evaluate it, it stops anyway and the stop says so.
- `hits` (1-50, default 1): how many times this breakpoint may stop the run.
- `type` and `name`: the breakpoint's own object, so one run can stop in several objects.

### Watchpoints

Each item of `watch` — `{ variable, condition?, hits? }` — stops the run wherever the variable
changes: where does `LV_STATUS` change, or, with `condition: "lv_status = 'E'"`, become `'E'`? A
watchpoint lives in the attached run, so it is set at the run's **first stop** (after that stop's
steps), and the variable must be visible there — a local of that method, an attribute (`ME->MV_STATE`),
a program global; SAP refuses it otherwise, and the result says why. `hits` (1-50, default 1): how
many changes stop the run.

A watchpoint's stop reads `{ stop, at: "watchpoint LV_STATUS", hit, changed: { from, to }, stoppedAt,
stack, variables }`: the position is the statement after the change. The result's `watchpoints` lists
each one, `set` with the `hits` it made or `refused` with SAP's reason. The watchpoints are deleted
before the program is released.

### Triggers

| `trigger` | Runs the code by |
|---|---|
| `unittest` (default) | The harmless ABAP Unit tests of `triggerName`, else of `type` + `name`, else of the first breakpoint's object. A function module's tests are its group's |
| `http` | A `GET` of `url`, an OData path on the connected system |
| `none` | Nothing: the capture waits `timeoutSeconds` while you run the code yourself, as the same SAP user |

Saves and actions are reached through a unit test or `trigger: "none"`: the HTTP trigger only reads.

**Runs started from SAP GUI.** On some systems a session opened from SAP Logon or SAP Business Client
(a session of type GUI) never stops at external breakpoints — Eclipse's neither — while a session
opened through transaction SM51 once the capture waits does, as do HTTP runs such as a Fiori app's
requests; a session opened before the capture started does not. Once the capture waits, open a new
session — SM51, select the application server, *Goto → Remote Logon → Normal* — and run the code
there. With `trigger: "none"` the user must act before anything stops, so right after arming the
breakpoints:

- where the client supports MCP elicitation (stdio only), it shows the user these steps in a dialog:
  accept goes on waiting for the stop, decline stops the capture. The dialog's text is in English;
- otherwise, the call answers at once with `running: true`, `userMessage` (the steps, ready to show
  to the user) and `agentInstructions` (for the agent: show `userMessage`, end its turn, and wait for
  the stop with `abap_debug_session` action `wait` once the user ran the code).

The tool description puts this rule first. The progress messages repeat the steps while the capture
waits, and so does the hint of a capture where nothing stopped. When the user runs the code from a
Fiori app or another HTTP call, the agent passes `runFrom: "http"`: no SM51 steps nor dialog, and the
call answers at once with a `userMessage` telling the user to open the app (`runFrom: "sapgui"`, or
none, keeps the steps). On a system without SAP GUI (SAP BAIP, ABAP Environment, SAP Cloud ERP Public (SAP S/4HANA Cloud Public Edition)
Edition: a service key or an Internet destination, or `ABAP_DEBUGGER_SAP_GUI=false`) none of this is
said, and the call waits as usual.
External breakpoints set in SAP GUI itself (ABAP Editor) exclude the capture's for the same user (SAP
GUI shows *ED702*): SAP ends the wait at once, and the result's `reason` is a conflict, its hint naming
them. Details in [SAP GUI runs](adt-debugger-protocol.md#sap-gui-runs).

### Result

JSON with:

- `hit` — whether the program stopped;
- `breakpoints` — each one set, with the `hits` it made (`0`: the run never got there), or refused with
  SAP's reason;
- `watchpoints` — likewise, when the call set some;
- `debuggee` — program, line, application server;
- `stops` — each with `at` (the breakpoint), `stoppedAt` (the position), the call `stack` on a
  breakpoint's first stop, `variables`, and its `steps` or `trace`;
- `release` — `released`, and `unanswered: true` where the program runs on beyond the capture, such as a
  report that shows its list; `trigger` (the unit-test summary or HTTP status) and `warnings`.

Without a stop, the result carries the `reason` (timeout, trigger finished first, conflict) and a `hint`.

**A capture that outlasts its call.** A call answers within `ABAP_DEBUGGER_CALL_SECONDS` (default 50 s:
many clients give up after 60). A capture still waiting for its stop or following its run then answers
`{ session, running: true, doing, seconds }` and goes on in the background: `abap_debug_session` with
`action: "wait"` returns its result once it is done (each call waits up to the same time again), and
`action: "end"` stops it — it then cleans up and answers what it recorded so far.

**Repeated stops.** A breakpoint's later stops — a loop — are compact: `{ stop, at, hit, values }`,
without the position and stack its first stop already showed, and with `unchanged` for a structure or
table equal to the previous stop's. A capture is bounded by what its result costs and by time, not by
counting: it follows the run until the stops and steps fill `maxResultKB` or `maxSeconds` runs out, so
two named values allow many more iterations than sixty frame variables.

### Long step runs

Past 20 steps from one stop, the steps come back as a compact `trace` instead of one entry each:

- `path` lists the lines executed, frame by frame: `10-12 (9-12)×497 13` is lines 10 to 12, then a loop
  over lines 9 to 12 run 497 times, then line 13. A segment marked `frame: entered` or `returned` is a
  call or a return.
- `changes` lists the watched variables only at the steps where they changed.

Two thousand steps of a loop fit in a few hundred characters; the time budget is then the real limit.

### How values are shown

As SAP renders them: structures one level deep, tables with their line count and first 5 rows
(`table[0]` when empty), values up to 500 characters. A string keeps its leading and trailing blanks —
they count: `CONV string( 124 )` is `"124 "` — other values are trimmed.

After a step, a structure or table equal to the previous step's reads `unchanged`, and a step that
entered or left a method says so (`frame: entered | returned | changed`): a variable of the same name
is then a different variable. A watched variable the frame cannot see is listed in `notVisible`.

## `abap_debug_session` — drive an interactive session

`abap_debug` with `interactive: true` takes the same parameters as a one-shot capture, returns at the
first stop with a session id, and keeps the program waiting there. Each `abap_debug_session` call
then makes one move and answers where the program stands: its `position`, the `code` around it (the
current line marked `>`) and the watched variables.

| Parameter | Description |
|---|---|
| `action` | `step`, `continue`, `inspect`, `watch`, `wait` or `end` |
| `session` | The id `abap_debug` returned (default: your current capture or session) |
| `stepMode`, `count`, `until` | `step`: `over` (default), `into` or `out`; how many steps (default 1; past 20, a compact trace); end early on a line or a change |
| `toLine` | `continue`: run to this line of the source the program stands in, instead of the next breakpoint |
| `variable`, `condition`, `hits` | `watch`: a [watchpoint](#watchpoints) where the program stands — `continue` then also stops where the variable changes (and the condition holds), up to `hits` times (default 1) |
| `timeoutSeconds` | `continue`: how long to wait for the next stop (1-900, default 60) |
| `variables` | `step` and `continue`: the variables to watch from now on. `inspect`: read these now — any variable, structures expanded, tables' first rows (default: the whole frame) |
| `stack` | `inspect`: include the call stack |
| `terminate` | `end`: abort the program where it stands instead of letting it run to its end — e.g. before it commits |
| `maxSeconds`, `maxResultKB` | Budgets of this call, as for `abap_debug` |

**A held program holds an SAP work process** — and its caller's request — exactly as when a developer
stops at a breakpoint in Eclipse. So end the session when done: `end` lets the program run to its end,
removes the breakpoints and reports the trigger's outcome. A session is also released automatically:

- after `ABAP_DEBUGGER_IDLE_SECONDS` without a call (default 120 s);
- after `ABAP_DEBUGGER_SESSION_SECONDS` in all (default 15 min);
- when the server stops or the MCP client disconnects.

Every answer says how long the session has left. One session per user at a time: while it is open,
other captures for the same SAP user are refused.

**Moves that outlast their call.** A `continue` waiting for the next stop, or a long step run, answers
`running: true` once the call's time (`ABAP_DEBUGGER_CALL_SECONDS`) is up and goes on in the
background; `wait` returns its answer, and no other move starts meanwhile. `end` stops a move still
running and releases the program. `wait` with nothing running says where the program stands. The idle
time starts after each call — and, for a move that outlasted its call, once the move is done.

## `abap_breakpoints` — what the debugger left for your SAP user

| Parameter | Description |
|---|---|
| `action` | `list` or `delete` |
| `listener` | `delete`: also remove the debugger listener registered for your SAP user |

`list` shows your capture or interactive session on this server (with its breakpoints), the
breakpoints a capture could not remove — its server process was killed, or SAP refused the removal —
and who listens for your SAP user on SAP: your own capture, another debugger (Eclipse, VS Code, a
capture that crashed), or nobody. `delete` ends your capture or session and removes those leftovers;
with `listener: true` it also removes the listener — SAP removes listeners by user, so an Eclipse
session debugging as you loses its listener too. A listener a capture of this server still needs is
kept.

Each capture records its debugger identity in `ABAP_DEBUGGER_STATE_DIR` (default: a folder in the
system's temporary directory) before it arms anything, and drops the record once its breakpoints are
gone; the next capture of the same user removes what was left behind before it arms its own. SAP has
no request that lists every breakpoint of a user, so breakpoints set in Eclipse stay in Eclipse's
Breakpoints view. Left-over breakpoints stop nothing while no debugger listens for the user, but stop
the user's requests at odd places once one does.

## `abap_source` — the active source with line numbers

| Parameter | Description |
|---|---|
| `type`, `name` | The object: `CLAS`, `PROG` or `FUNC` — where breakpoints go — or `INTF`, `INCL`, `DDLS` (CDS view), `DCLS`, `DDLX`, `BDEF` (behavior definition), `SRVD` (service definition), `SRVB` (service binding); slash types such as `PROG/I` work too |
| `include` | `CLAS`: a local-class include instead of the main source — `implementations`, `testclasses` or `definitions` |
| `method` | `CLAS`: just this method, numbered as in the whole source |
| `lineStart`, `lineEnd` | A range of lines |
| `grep` | A case-insensitive regular expression: matching lines with one line of context |

At most 1,500 lines per call. The sources of classes, programs and function modules come with the
`breakpoints` item for a line; the others lead to them:

- **`SRVB`** has no source: the binding's kind (OData V2 or V4, UI or Web API), whether it is
  published, the service definition behind each service version and, once published, the root URL it
  is served at — `/sap/opu/odata4/…/srvd/…/0001/` (V4), `/sap/opu/odata/<ns>/<SERVICE>/` (V2) — the
  start of the `url` for `trigger: "http"`;
- **`SRVD`** lists the entities it exposes — CDS views (`DDLS`);
- **`DDLS`**: a projection names the view it projects, whose `BDEF` holds the behavior; a root entity's
  `BDEF` has its name;
- **`BDEF`** names its behavior pools (`implementation in class …`, per entity), whose
  `implementations` include holds the handler classes (`lhc_*`) to debug; a projection `BDEF` names
  none — follow its view to the base;
- **`INCL`**: no breakpoints in includes yet — set them in the class, program or function module that
  runs the code.

**From a Fiori app to the code.** The app's OData service is a service binding: find it with
`abap_search` (`types: ["SRVB"]`), then `SRVB` → `SRVD` → the CDS view of an entity → the `BDEF` of
the root view → the behavior pool and its handler methods.

The app's requests (the browser's network tab, or the data source in its `manifest.json`) name the
binding outright:

| URL | Binding | Service definition | Entity set |
|---|---|---|---|
| `/sap/opu/odata4/sap/zui_travel_o4/srvd/sap/zui_travel/0001/Travel` | `ZUI_TRAVEL_O4` | `ZUI_TRAVEL` | `Travel` |
| `/sap/opu/odata4/dmo/api_travel_u_v4/srvd_a2x/dmo/travel_u/0001/Travel` | `/DMO/API_TRAVEL_U_V4` | `/DMO/TRAVEL_U` | `Travel` |
| `/sap/opu/odata/sap/ZUI_TRAVEL_O2/Travel` | `ZUI_TRAVEL_O2` (or a SEGW service) | — | `Travel` |

A namespace other than `sap` in the URL (`dmo`) is the objects' namespace (`/DMO/`). A classic Gateway service (a SEGW project,
`IWPR`) runs its data-provider class instead: `abap_search` for `*_DPC_EXT` with the project's name.

## `abap_search` — find objects

The repository quick search, over every object type: each result's exact name, type, what it is
(`kind`: class, program, include, function module, CDS view, behavior definition, service definition,
service binding, BSP application…), package and description.

| Parameter | Description |
|---|---|
| `query` | A name or the start of one (`ZUI_TRAVEL` also finds `ZUI_TRAVEL_O4`), or a pattern with `*` anywhere (`*TRAVEL*`); exact names come first |
| `types` | Only these types, e.g. `["SRVB", "SRVD"]`, `["CLAS"]`, `["PROG/I"]` (default: every type) |
| `package` | Only objects of this package, or of the packages a pattern matches (`ZTRAVEL*`) |
| `includeTechnical` | Also list the objects SAP generates around a published OData service (`IWMO`, `IWSG`, `OA2S`, `SIA6`, `STOB`…), left out by default: on a service's name they would crowd out the binding and the definition |
| `maxResults` | At most this many results (default 30) |

`more` says when more objects match than shown, `technicalLeftOut` how many generated ones were left
out.

## Examples

Stop in a method while the class's unit tests run — stack and local variables:

```text
abap_debug {type: "CLAS", name: "ZCL_ORDER", breakpoints: [{method: "get_total"}]}
```

Two variables and three steps from a line:

```text
abap_debug {type: "CLAS", name: "ZCL_ORDER", line: 42, variables: ["LV_TOTAL", "LT_ITEMS"], steps: 3}
```

Five loop iterations, then the line after the loop — one run:

```text
abap_debug {type: "CLAS", name: "ZCL_ORDER", breakpoints: [{line: 42, hits: 5}, {line: 60}], variables: ["LV_TOTAL"]}
```

Only the 500th pass of the loop:

```text
abap_debug {type: "CLAS", name: "ZCL_ORDER", breakpoints: [{line: 42, condition: "sy-tabix = 500"}], variables: ["LS_ITEM"]}
```

A RAP validation, through its OData V4 service, stopping in two objects:

```text
abap_debug {type: "CLAS", name: "ZBP_I_TRAVEL",
            breakpoints: [{method: "lhc_travel~validate_dates"},
                          {type: "CLAS", name: "ZCL_TRAVEL_RULES", method: "check_dates"}],
            trigger: "http", url: "/sap/opu/odata4/sap/zui_travel/srvd/sap/ztravel/0001/Travel"}
```

Run `ZREPORT` yourself, as the same SAP user, while the capture waits:

```text
abap_debug {type: "PROG", name: "ZREPORT", line: 30, trigger: "none", timeoutSeconds: 120}
```

Where is this exception raised? Which code issues error ZSD 042, and for which order? Who commits?

```text
abap_debug {exceptionClass: "CX_SY_ITAB_LINE_NOT_FOUND", trigger: "unittest", triggerName: "ZCL_ORDER"}
abap_debug {type: "CLAS", name: "ZCL_ORDER", breakpoints: [{message: {id: "ZSD", number: "042", type: "E"}}], variables: ["LS_ORDER"]}
abap_debug {type: "CLAS", name: "ZCL_ORDER", breakpoints: [{statement: "COMMIT WORK", hits: 3}]}
```

Follow 2,000 statements — a compact trace of the lines, `LV_TOTAL` where it changed:

```text
abap_debug {type: "CLAS", name: "ZCL_ORDER", line: 42, steps: 2000, variables: ["LV_TOTAL"], maxSeconds: 600}
```

Step until `LV_STATUS` changes, and show where:

```text
abap_debug {type: "CLAS", name: "ZCL_ORDER", line: 42, until: {changed: "LV_STATUS"}}
```

Run on from the method's start and stop wherever `LV_STATUS` becomes `'E'`, deep in the calls included:

```text
abap_debug {type: "CLAS", name: "ZCL_ORDER", breakpoints: [{method: "process"}],
            watch: [{variable: "LV_STATUS", condition: "lv_status = 'E'"}]}
```

An interactive session — each answer shows the position, the code around it and the watched values:

```text
abap_debug         {type: "CLAS", name: "ZCL_ORDER", line: 42, interactive: true}
abap_debug_session {action: "step", variables: ["LV_TOTAL"]}
abap_debug_session {action: "step", stepMode: "into"}
abap_debug_session {action: "inspect", variables: ["LS_HEAD", "ME->MT_ITEMS"], stack: true}
abap_debug_session {action: "watch", variable: "ME->MV_STATE", hits: 3}
abap_debug_session {action: "continue"}
abap_debug_session {action: "continue", toLine: 80}
abap_debug_session {action: "end"}
```

## Limits

- **Per call:** 20 breakpoints and 50 stops; steps as far as `maxResultKB` (default 40 KB) and
  `maxSeconds` (default 120 s) allow, each capped by the server's ceiling. A one-shot capture then
  lets the program go on without stopping, an interactive session keeps it waiting; a warning says
  which bound ended the call. A client that cancels the call stops it the same way.
- **One capture per SAP user** at a time, and one capture or interactive session per MCP user. The
  server runs at most `ABAP_DEBUGGER_MAX_CAPTURES` captures (default 4) and keeps at most
  `ABAP_DEBUGGER_MAX_SESSIONS` sessions open (default 4) at once: each held program takes an SAP
  dialog work process (see [sizing](configuration.md#sizing-against-the-sap-system)).
- **Each call answers within `ABAP_DEBUGGER_CALL_SECONDS`** (default 50 s); what takes longer goes on
  in the background until `wait` picks it up.
- **Progress.** Clients that ask for progress notifications get one at most every two seconds while a
  call waits for the first stop or records stops and steps — some clients keep a long call alive on
  them.

**Several application servers** (the SAP BAIP, ABAP Environment and larger on-premise systems): the attach
must run on the server the program stopped on, whichever trigger ran it. The capture's debugger session
names that server on each of its requests (`X-sap-adt-server-instance`), and SAP runs them there,
forwarded over RFC from wherever the load balancer put the session — no server is searched for. One
harmless request first shows that SAP does; where it does not (an older release, or SAP cannot reach
the server — the RFC needs the `S_RFC` authorization for `SADT_REST` that Eclipse ADT needs too), the
capture sends no attach, which would fail and leave the program unattachable, and says why. Details in
[Reaching the debuggee's application server](adt-debugger-protocol.md#5-reaching-the-debuggees-application-server).
