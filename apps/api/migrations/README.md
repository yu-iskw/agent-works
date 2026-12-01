# Migration numbers

`openDatabase` applies `0001_audit.sql` and `0002_ask_reservation.sql`. A number is never reused.

| Number | Name              | Status                                                                 |
| ------ | ----------------- | ---------------------------------------------------------------------- |
| 0001   | `audit`           | Applied by `apps/api/src/db.ts`.                                       |
| 0002   | `ask_reservation` | Applied by `apps/api/src/db.ts` (PR #35). Do not use `0002_tasks`.     |
| 0003   | `approvals`       | Reserved by #51.                                                       |
| 0004   | `workflow`        | Reserved by #51.                                                       |
| 0005   | `credentials`     | Reserved by #51.                                                       |
| 0006   | `tasks`           | Reserved by #39 for the task ledger (#46). File name `0006_tasks.sql`. |
| 0007   | `task_dispatch`   | Task dispatch (#119). File name `0007_task_dispatch.sql`.              |
| 0008   | `task_history`    | Persisted task event reads (#97). File name `0008_task_history.sql`.   |

The task ledger applies `0006`–`0008` under its migration lock. `0008` indexes task history stored in the existing JSON outbox; dispatch envelopes use the existing `task_deliveries.payload` column. No public API schema changes.

`0009_approval_payload.sql` persists the canonical approval-bound delivery payload. The approval store applies it under its migration lock after `0003`.

The next free number after these reservations is `0010`.

## Offline schedules and event triggers

`0013_schedules.sql` is applied by `scheduling/migration.ts` under advisory
transaction lock 7013. It records its application in `schema_migrations`.
It creates `schedules`, `event_triggers`, `schedule_runs`, `received_events`
and the append-only `schedule_audit`. Timer slots are unique per schedule and
fire time; verified event receipts are unique per source and source event ID.
The service uses the same lock for atomic claims and fenced run updates.
Do not reuse migration number `0013`.

`0017_workbench.sql`, `0018_teamwork.sql` and `0019_teamwork_dependencies.sql` are applied in that
order by `workbench/migration.ts` under advisory transaction lock 7017. `0018` extends the P0
workbench tables for M1 teamwork and adds the `tw_*` tables. `0019` adds
`tw_assignments.depends_on`. A migration that any database has applied is never edited; a change
goes into a new number, written idempotently when an earlier draft may already exist somewhere.

## Enterprise production v1 (0024 to 0030)

Every migration below is opt-in. Each is applied on demand by the module named in the table, under the lock shown, and only when the capability that reads it is switched on (see `docs/plans/enterprise-production-v1/integration/flags.md`). With every flag off none of them runs. None is edited after it has been applied anywhere.

| Number | Name                 | Applied by                            | Lock | Used by                               |
| ------ | -------------------- | ------------------------------------- | ---- | ------------------------------------- |
| 0024   | `standing_grants`    | `authority-lifecycle/migration.ts`    | 7024 | AGT-03 grants, `AW_STANDING_GRANTS`   |
| 0025   | `admission`          | `admission/migration.ts`              | 7025 | SCH-06, `AW_ADMISSION`, ops dashboard |
| 0026   | `schedule_row_claim` | `workerReady` (`worker/migration.ts`) | 7014 | SCH-01 row claim, worker              |
| 0027   | `dispatch_outbox`    | `outboxReady` (`outbox/migration.ts`) | 7013 | SCH-02, `AW_OUTBOX_PUBLISHER`         |
| 0028   | `execution_worker`   | `workerReady` (`worker/migration.ts`) | 7014 | SCH-05, delivery, sweeper, worker     |
| 0029   | `graph_execution`    | `teamwork/graph-migration.ts`         | 7017 | AGT-01, teamwork runtime              |
| 0030   | `routines`           | `scheduling/routines/migration.ts`    | 7030 | SCH-04, needs 0024                    |

`workerReady` applies 0013, 0026, 0027 and 0028 as needed.

## Teammate bots (0031 onward)

Opt-in like the table above: each is applied only when `AW_BOT_WORKFLOWS=on` in the teamwork segment.

| Number | Name             | Applied by                                        | Lock | Used by                                                           |
| ------ | ---------------- | ------------------------------------------------- | ---- | ----------------------------------------------------------------- |
| 0031   | `bots`           | `teamwork/bots/migration.ts`                      | 7017 | Bot revisions and run contracts, `AW_BOT_WORKFLOWS`               |
| 0032   | `skill_packages` | `teamwork/skill-packages/migration.ts`            | 7017 | Curated skill package records                                     |
| 0033   | `bot_execution`  | `teamwork/bots/migration.ts` (with 0031)          | 7017 | Durable execution results, deadlines, owner binding and step cost |
| 0034   | `bot_triggers`   | `teamwork/bots/migration.ts` (with 0031 and 0033) | 7017 | Bot schedule cursors                                              |

## Principals (0035)

`openDatabase` applies `0035_principals.sql` under lock 7001 with `0001` and `0002`. `principals` maps each IAP `sub` to its email ([ADR 0009](../../../docs/adr/0009-workforce-access-via-iap-and-cloud-identity-groups.md)).

The next free number is `0036`.
