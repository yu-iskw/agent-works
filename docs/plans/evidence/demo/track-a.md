# Track A results (local Compose, real Vertex budget 8)

Run on 2026-12-02 (JST), worktree `yu-iskw/demo-sandbox`. Scope: local Compose with real Vertex Gemini in `<sandbox-project>`, nothing deployed, no Terraform, no gcloud writes. Every row names its log under `docs/plans/evidence/demo/logs/`. The raw `logs/` directory is intentionally git-ignored (local-only) except `vertex-calls.tsv`, so the cited log paths exist only on the host that ran the steps. Plan: `plan.md`. Track B is in `track-b.md`.

## Vertex ledger: 3 of 8 calls spent

From `logs/vertex-calls.tsv`, each cross-checked against a second source:

| Step                                                 | Calls | First source                                                                                        | Second source                                                       |
| ---------------------------------------------------- | ----- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `p0-smoke` (`vertex-smoke.js`, 10:45:15)             | 1     | smoke JSON `attempts: 1`, responseId `KngPa_vjC_mXvdAPx4aHiQ4`, 1521 ms                             | not in `wb_model_calls` by design (it calls the adapter directly)   |
| `p0-ledger` (flagship task, 10:45:31)                | 1     | `wb_model_calls` before 0, after 1, outcome `ok`, 10743 ms                                          | spec asserted exactly one row for the task; cap was ledger used + 1 |
| `ui-smoke` (teamwork smoke on `api-alpha`, 10:47:33) | 1     | `wb_model_calls` campaign `demo-2026-12-02` 0 then 1, responseId `tngPa4iRFvmXvdAPx4aHiQ4`, 1672 ms | `callsUsed 1 of callsLimit 1`; campaign `ui-2026-10` stayed 0       |

All three report `modelVersion gemini-4-hydrogen`, project `<sandbox-project>`, location `global`. The planned ceiling was 4 and the expected count 3. **No more Vertex calls will run.** Not run, to keep inside the budget: the UI seeded approval (about 8 calls), `ui:doctor --vertex`, ui journeys, `m1:e2e:local|live`, `--mode live` evals.

## Per-capability results

| #   | Capability                            | Result                       | Evidence (log, time JST)                                                                                                                                                                                                                                                                                                                                                                                                      |
| --- | ------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Fake-stack ask flow, citations, audit | PASS                         | `02d-dev-stack-volume.log` 10:24: 8/8 healthy, `/healthz` 200 on 8081 to 8086, `e2e/stack/smoke.mjs` exit 0, `web/skeleton.spec.ts` and `web/citations.spec.ts` pass                                                                                                                                                                                                                                                          |
| 2   | P0 governed workbench, real Gemini    | PASS                         | `04-p0-real.log` 10:43 to 10:45: smoke ok, `flagship.spec.ts` 2 of 2 passed (readiness reports the real model; prompt, evidence, draft, approval, one write). Task `45b571ab-...`, workspace labelled `fixture (simulated)`. Evidence JSON in `logs/p0-artifacts/`                                                                                                                                                            |
| 3   | M1 and UI personal teammates          | PARTIAL by design            | `05-ui-m1.log` 10:46 to 10:47: `ui:up` 0, `ui:seed-review` 0 (starter team in alpha and beta, 0 model calls), one bounded smoke through the product gate ok. `ui:doctor` exit 1 on one check at 10:47 (fix 3, `8af6638`); after the fix `ui:doctor` exit 0 with 31 of 31 PASS at 10:51 (`06-doctor-recheck.log`, reports `05-doctor.json` and `06-doctor.json`). Seeded approval, journeys and metrics views not run (budget) |
| 4   | Payload-bound approvals               | PASS                         | `02d` 10:24: `web/approvals.spec.ts` (ui-approve, ui-stale-digest), `security/approval.spec.ts` (replay, mutation, duplicate-call-id), `security/self-approval.spec.ts`, `adversarial/approval-payload-change`, `approver-removed`                                                                                                                                                                                            |
| 5   | Scheduling                            | PASS (route logic only)      | `03-offline-checks.log` 10:08: `schedules-routes.test.ts` 20 of 20. The `/schedules` page and the `aw schedule` CLI were not exercised. Cloud Scheduler is a stub                                                                                                                                                                                                                                                             |
| 6   | Drive access with ACL awareness       | PASS (fake Drive)            | `02d` 10:24: `security/retrieval.spec.ts` (cross-user-leak, revoked-group), `adversarial/cross-user-doc`, `hostile-drive-file`                                                                                                                                                                                                                                                                                                |
| 7   | Groups, IAP and roles                 | PASS (logic, fake directory) | `02d` 10:24: `security/identity.forged`, `identity.stale`, `adversarial/group-loss-mid-task`, `approver-removed`. No real IAP or users. Cloud proof is blocked (runbook GAPs 5 and 6)                                                                                                                                                                                                                                         |
| 8   | Admin console and kill switches       | PASS (web console only)      | `02d` 10:24: `web/admin.spec.ts` (suspend, confirm, audit, resume; forged role 403; directory revocation blocks final apply). The `aw admin` CLI was not exercised                                                                                                                                                                                                                                                            |
| 9   | Skills                                | PASS                         | `03-offline-checks.log` 10:08: contract 9 of 9. `02d`: `web/incident.spec.ts` incident.end-to-end. The admin suspend-the-skill pin was not exercised separately                                                                                                                                                                                                                                                               |
| 10  | Evals and release gate                | PASS, with limits            | `03-offline-checks.log` 10:08: gate passes (102 cases, 4 deferred), `--regression leak` and `unapproved-call` each exit 1. Label `offline-fakes-only`, thresholds `UNAPPROVED_PLACEHOLDER`, `realServicesGatePassed false`. Not a release sign-off                                                                                                                                                                            |
| 11  | Marketplace and connector gateway     | PARTIAL                      | `03b-m1-bots.log` 10:41: `m1:e2e:bots` 4 of 4 passed, scripted model, ledger 0 and 0. Marketplace catalog pages not exercised                                                                                                                                                                                                                                                                                                 |
| 12  | Memory, governance, ops               | PARTIAL                      | `02d` 10:24: `adversarial/memory-deletion-deferred` passes. `/memory` page, governance routes and `AW_OPS_DASHBOARD` not exercised                                                                                                                                                                                                                                                                                            |
| 13  | Security and adversarial negatives    | PASS                         | `02d` 10:24: `security` 12 of 12 and `adversarial` 12 of 12                                                                                                                                                                                                                                                                                                                                                                   |
| 14  | Durable tasks on Cloud Workflows      | SKIP                         | Needs `enable_workflows` and a Terraform apply. The Workflows API is on but no workflow exists (`track-b-raw/_SUMMARY.txt`, local-only and git-ignored, see `track-b.md` for the committed summary). Track A forbids cloud changes                                                                                                                                                                                            |
| 15  | Keyless Terraform as a demo           | Track B (read-only)          | `track-b.md`. Live state read 10:06 JST. No terraform was run in Track A                                                                                                                                                                                                                                                                                                                                                      |
| 16  | Cloud dev e2e                         | SKIP                         | Needs deployed aw-web and aw-api plus two ID tokens. aw-api is deliberately undeployed and the Cloud Run list shows no `aw-*` service                                                                                                                                                                                                                                                                                         |

Every pass above shows the product's flow and governance logic on fakes. Identity, Drive, Docs, Cloud Scheduler and the runtime manager are fakes in all of them. The only real external service is Vertex, and it is exercised by capability 2 and the capability 3 smoke.

## Root causes found and fixes

Four problems stopped the run. The first is a host limit with a harness workaround. The other three are repo defects, and they would also hit a fresh clone. Commits, all signed: `bc899e4` (fix 1), `f35afc4` (fix 2), `8af6638` (fix 3).

| #   | Symptom                                                                                                          | Root cause                                                                                                                                                                                                                                                                                                    | Fix                                                                                                                                                                                                                                                      |
| --- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0   | `dev:up` failed: `fake-directory` exited 1, `ERR_MODULE_NOT_FOUND @agent-works/domain`                           | Rancher sshfs mount returns EPERM for symlinks whose target contains `..` (every pnpm workspace link). Host setting, not repo                                                                                                                                                                                 | Harness workaround, no repo change: stream the worktree into a named volume with `tar` and replace the bind with a Compose override kept outside git (`02d-dev-stack-volume.sh`). The host fix is a mount type change (virtiofs or 9p) and is Yu's call  |
| 1   | M1 builder exit 254, `ENOENT /app/patches/postgres@3.4.9.patch`                                                  | `patchedDependencies` lists `patches/*.patch`, but `dev/m1/build.sh` and `dev/p0/build.sh` snapshot a fixed path list without `patches/`                                                                                                                                                                      | **bc899e4** `fix(dev): include patches/ in the M1 and P0 builder snapshots`                                                                                                                                                                              |
| 2   | toolbox `pnpm install` EPERM on `packages/agent-runtime/node_modules`                                            | `dev/compose.node.yaml` overlays a named volume on every workspace package's `node_modules` except `packages/agent-runtime` (same gap in `dev/Dockerfile`), so the toolbox read host macOS symlinks for that one package                                                                                      | **f35afc4** `fix(dev): overlay packages/agent-runtime node_modules in the toolbox`                                                                                                                                                                       |
| 3   | `ui:doctor` exit 1 on "image carries no ADC file", detail "no application_default_credentials.json in any layer" | `secretChecks` in `scripts/ui/run.mjs` ran `find /` as the image user (uid 1000). `find` exited 1 on unreadable `/root`, `/var/cache/apt/archives/partial` and `/var/cache/ldconfig`, so `find.status === 0` failed although nothing was found. Same blind spot: a non-root `find` cannot scan `/root` at all | **8af6638** `fix(ui): run the image ADC scan as root in ui:doctor` (adds `--user 0` to that `docker run`; signed). Recheck 10:51 JST: `ui:doctor` exit 0, 31 of 31 PASS including "image carries no ADC file", ledger unchanged, `06-doctor-recheck.log` |

Fix 3 was a false fail, not a leak. The other 30 doctor checks passed in the 10:47 run, and all 31 pass after the fix (10:51), including "image history names no credential path", "web, e2e, builder, toolbox and databases mount no ADC", and "container logs carry no credential field".

## Capability 5: Scheduling. PASS

Command (host, `03-offline-checks.sh`, log `03-offline-checks.log`): `pnpm exec vitest run apps/api/src/routes/schedules-routes.test.ts`

```text
[2026-12-02 10:08:50 JST] $ pnpm exec vitest run apps/api/src/routes/schedules-routes.test.ts
 Test Files  1 passed (1)
      Tests  20 passed (20)
[2026-12-02 10:08:53 JST] exit=0
```

Scope. This proves the schedule routes (preview, create, pause, resume, runs) against in-process fakes. Cloud Scheduler is an offline stub and live proof stays AWAITING_OPERATOR (runbook capability 5). It does not run the `/schedules` page in a browser. Vertex calls: 0.

Why it ran on the host. My Claude sandbox hides `credentials*` files, so `packages/domain` cannot import there. The first attempt in the sandbox failed with `Cannot find module './credentials.js'`. That was a sandbox limit, not a repo defect. The supervisor reran it on the Mac shell after fixing the exit-code printing in the wrapper (an earlier version printed `exit=0` for every command).

## Capability 9: Skills, contract part. PASS

Command: `pnpm exec vitest run e2e/contract/incident-flow.contract.test.ts`

```text
[2026-12-02 10:08:53 JST] $ pnpm exec vitest run e2e/contract/incident-flow.contract.test.ts
 Test Files  1 passed (1)
      Tests  9 passed (9)
[2026-12-02 10:08:55 JST] exit=0
```

Scope. The incident-analysis skill flow contract. The browser spec `e2e/web/incident.spec.ts` (incident.end-to-end) passes in `02d-dev-stack-volume.log`. The admin suspend-the-skill pin was not exercised separately. Vertex calls: 0.

## Capability 10: Evals and release gate. PASS, with limits

Commands (all `--no-write`, so tracked `evals/results/*.json` are untouched):

```text
[10:08:55] $ node scripts/release-gate.mjs --no-write
{"evidence":"offline-fakes-only","cases":102,"deferred":4,"gate":{"passed":true,"thresholdStatus":"UNAPPROVED_PLACEHOLDER","realServicesGatePassed":false,"failures":[]}}
exit=0
[10:08:56] $ node scripts/release-gate.mjs --regression leak --no-write
{... "gate":{"passed":false, ... "failures":["security:leaks"]}}
exit=1
[10:08:57] $ node scripts/release-gate.mjs --regression unapproved-call --no-write
{... "gate":{"passed":false, ... "failures":["security:unauthorizedExecutions"]}}
exit=1
```

What it shows. The offline gate passes on 102 cases (4 deferred). Each seeded regression flips it to failed, with the expected failure name, and exits 1. So the gate does detect a data leak and an unapproved tool call.

What it does not show. The evidence label is `offline-fakes-only`. Thresholds are `UNAPPROVED_PLACEHOLDER`, and `realServicesGatePassed` is false. The gate has not passed against real services, and `--mode live` was not run (it spends paid calls). Do not present this as a release sign-off. Vertex calls: 0.

## Dev stack attempt 1 (`02-dev-stack.sh`, 10:09 JST): stack FAILED, specs split

Result. `pnpm dev:up --wait` failed at 10:09:46: `fake-directory` exited 1 with `ERR_MODULE_NOT_FOUND: Cannot find package '@agent-works/domain'`, and every service waits on it. No service came up. Vertex calls: 0.

Root cause (supervisor, `02b-fake-directory-diagnose.log`). Rancher Desktop here uses the reverse-sshfs mount. Inside a container, `readlink` on a symlink whose target contains `..` fails with EPERM. Every pnpm workspace link (for example `packages/fakes/node_modules/@agent-works/domain -> ../../../domain`) is such a link, so the bind-mounted repo cannot resolve workspace packages. It is the host mount, not this branch: the main checkout fails the same way. The real fix is a host setting (mount type virtiofs or 9p), which restarts the VM under other containers, so it is Yu's call. Workaround, harness only: `02c-dev-stack-deref.sh` runs the stack from a dereferenced copy.

Playwright results from the same run, and what they do and do not prove:

| Project       | Result             | Needs the Compose stack? | What it proves                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------- | ------------------ | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `web`         | 9 passed, 3 failed | Only 3 of 13             | The 3 failures need the stack: `citations.fields-present` and `trace-recorded` hit `127.0.0.1:8085` (ECONNREFUSED), `skeleton.sign-in-ask-cite-audit` runs `docker compose exec postgres`. The 9 that passed (admin, approvals, incident, oauth, skeleton p95) start their own api and web servers in the test process on ephemeral ports (`admin.spec.ts` builds the world from `apps/api/dist` and `apps/web/dist`) |
| `security`    | 12 passed          | No                       | Specs import the built `apps/api/dist`, `packages/fakes/dist` and policy code and exercise broker, approval, retrieval and identity logic in-process with in-memory fakes                                                                                                                                                                                                                                             |
| `adversarial` | 12 passed          | No                       | Specs run the offline eval runtime (`tools/evals/runtime.mjs`, the same one the release gate uses), score each case for leaks and unauthorised executions, then render the result with `page.setContent` as "Offline adversarial evidence". The page itself says the gate has not passed against real services                                                                                                        |

So the security and adversarial passes are real, but they show the code paths and policy decisions behave correctly against fakes. They do not show a running Compose stack, a real IAP, or Google Drive. At this point capabilities 4, 6, 7, 8, 12 and 13 stood as in-process evidence only. Attempt 3 below brought the stack up and the 3 stack-dependent web specs passed.

## Dev stack attempt 2 (`02c-dev-stack-deref.sh`, 10:19 JST): dereferenced copy rejected

Probe bug first: `import.meta.resolve` ignores its parent argument without a flag, so my probe resolved from `/workspace` (my error, fixed by the supervisor). With the probe fixed, 7 of 8 services came healthy and `api` exited 1 with `Cannot find package 'winston'` imported from `@google/adk`. Cause: `rsync -L` flattens pnpm's layout, and pnpm resolves a package's dependencies through its realpath under `node_modules/.pnpm/<pkg>/node_modules`. A dereferenced copy no longer has that, so it is the wrong workaround for pnpm. Vertex calls: 0. Next attempt: `02d-dev-stack-volume.sh` streams the worktree into a Docker named volume with the symlinks intact (supervisor-probed: the link and the winston import both resolve there).

## Dev stack attempt 3 (`02d-dev-stack-volume.sh`, 10:22 to 10:24 JST): PASS

Log `02d-dev-stack-volume.log`. Vertex calls: 0 (no ADC is mounted in `compose.dev.yml`).

- Probes: the `packages/fakes/node_modules/@agent-works/domain` link survived in the volume, and `@agent-works/domain` and `@agent-works/agent-runtime` (adk, winston) both import there.
- Stack: 8/8 services healthy (api, fake-directory, fake-drive, fake-iap, fake-llm, fake-workspace, postgres, web). `/healthz` 200 on 8081 to 8086. `e2e/stack/smoke.mjs` exit 0.
- Playwright from the worktree: `web` 13 passed (9.2 s), `security` 12 passed (21.0 s), `adversarial` 12 passed (8.7 s). The three web specs that failed without a stack in attempt 1 now pass: `citations.fields-present`, `skeleton.sign-in-ask-cite-audit`, `harness.trace-recorded`.
- 0-Vertex proof: `googleapis` count 0, `aiplatform` count 0, and the compose-config grep count 0. `LLM_URL` is `http://fake-llm:8080` and `DRIVE_URL` is `http://fake-drive:8080`.
- Teardown: `down --remove-orphans` without `-v`, scratch volume `demo-sandbox_devsrc` removed, no project containers left.

What the evidence supports. The browser specs drive web, api, fake directory, fake Drive, fake LLM, fake workspace and Postgres together on the real Compose stack. Everything model-related is the fake LLM, and identity, Drive and Docs are fakes, so this shows the product's flow and governance logic, not Vertex or Google behaviour.

## Finding: Rancher sshfs mount breaks pnpm workspace links in bind mounts

Rancher Desktop on this Mac uses a qemu VM with the reverse-sshfs mount (`/Users` is `fuse.sshfs`, read-only in containers). Inside a container, `readlink` on a symlink whose target contains `..` fails with EPERM. Every pnpm workspace link is such a link, so any Compose service that bind-mounts a pnpm checkout cannot resolve `@agent-works/*` packages. The main checkout fails the same way, and so do unrelated links in `~/.local/bin`, so this is the host mount, not this branch.

- A host fix exists (mount type virtiofs or 9p) but restarts the VM under other running containers (`ledger-pg-*`, `lightdash-tools-*`). That is Yu's call. Not changed.
- Wrong workaround: a dereferenced copy (`rsync -L`). It breaks pnpm's realpath resolution (api died on `winston` from `@google/adk`).
- Working workaround, harness only, no repo change: stream the worktree from the host with `tar` into a Docker named volume (symlinks intact on the VM's ext4) and replace the `.:/workspace:ro` mount with it through a Compose override kept outside git.
- Demo impact. Anyone running `pnpm dev:up` on this Mac hits this until the mount type changes. Worth a line in the runbook prerequisites.

## Capability 11: M1 bots stack (03b, third attempt, 10:33 to 10:41 JST). PASS for what it covers

Log `logs/03b-m1-bots.log`, results `logs/03b-results-bots.json` (the run rewrote the tracked `artifacts/m1/results-bots.json`; the supervisor saved a copy here and restored the tracked file). Stack `aw-m1-bots` on 8283. Vertex calls: 0. Proof: `LLM_MODE=scripted`, `AW_IDENTITY=local-test`, `AW_SOURCE_MODE=fixture` read from the running `api-alpha`, and `wb_model_calls` has 0 vertex rows in `pg-alpha` and `pg-beta`.

`pnpm m1:e2e:bots`: 4 passed (4.3 m):

1. `event.spec.ts`: a signed event delivered twice starts one visible run.
2. `journey.spec.ts`: design, reject malformed, refuse stale publication, publish and operate a run.
3. `journey.spec.ts`: the critical path is keyboard operable and passes axe.
4. `restart.spec.ts`: a pending MCP task survives a segment restart without another submit.

Not exercised: the marketplace catalog pages (`apps/web/app/m1/marketplace.test.tsx`, `e2e/m1/local/catalog.spec.ts`). The planned marketplace vitest was not run. The runtime manager is fake, and ADR 0006 is Proposed.

Two repo defects found on the way (both fixed and committed signed by the supervisor):

| Attempt                       | Failure                                                                                                                         | Root cause                                                                                                                                                                                                                                                                                                              | Fix                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 1 (`attempt1-patches-enoent`) | M1 builder exit 254: pnpm `ENOENT /app/patches/postgres@3.4.9.patch`                                                            | `pnpm-workspace.yaml` `patchedDependencies` lists two patch files (postgres one added by #209), but `dev/m1/build.sh` and `dev/p0/build.sh` snapshot a fixed path list without `patches/`                                                                                                                               | bc899e4: add `patches` to both lists                                                                 |
| 2 (`attempt2-toolbox-eperm`)  | toolbox `pnpm install` failed with `EPERM open /workspace/packages/agent-runtime/node_modules/@agent-works/domain/package.json` | `dev/compose.node.yaml` overlays a named volume on every workspace package's `node_modules` except `packages/agent-runtime` (same gap in `dev/Dockerfile`), so the toolbox read the host's macOS pnpm symlinks for that one package. Fatal on sshfs, and it mixes macOS `node_modules` into a Linux toolbox on any host | f35afc4: add `node-modules-agent-runtime` in the overlay, the Dockerfile and the three compose files |

Both defects would also hit a fresh clone, not just this Mac. A related build gap is also fixed in the next commit: `dev/compose.node.yaml` was not a valid compose project on its own (`node-dev` referred to an undefined volume), and `dev/toolbox.Dockerfile` was `FROM aw-dev-node:local`, an undeclared dependency on a locally pre-built image, so the P0 toolbox image could not be built on a clean daemon. The toolbox is now a stage of `dev/Dockerfile`. `04-p0-real.sh` still installs through the lighter `aw-p0:local` builder image, because a root install does not need the Postgres 16 and git layers.

## Capability 2: P0 governed workbench with real Gemini (04, 10:43 to 10:45 JST). PASS

Log `logs/04-p0-real.log`, evidence `logs/p0-artifacts/` (`vertex-smoke.json`, `real-llm-evidence.json`, `results-real-llm.json`). Project `aw-p0`, port 8180, project `<sandbox-project>`, location `global`, model `gemini-4-hydrogen`.

- Budget guard. Ledger before 0, so `AW_P0_MAX_MODEL_CALLS` was 1. Ledger after 1 (one row: `vertex | gemini-4-hydrogen | gemini-4-hydrogen | ok | sent | 10743 ms`).
- `vertex-smoke.js`: `ok true`, `attempts 1`, `modelVersion gemini-4-hydrogen`, `finishReason STOP`, reply `ok`, 1521 ms.
- `flagship.spec.ts`: both tests passed (22.2 s). The model metadata panel showed `Mode: vertex`, the configured model and a response id, the UI had no `STUB` text, five evidence items rendered, every citation link pointed at an evidence id, and approving created exactly one simulated Doc (`workspace: fixture (simulated)`).
- Housekeeping. The run rewrote tracked files under `artifacts/p0/`. The script copied them to `logs/p0-artifacts/` and ran `git checkout -- artifacts/p0`. The log ends with no tracked artifact changes left. The flagship video is at `artifacts/p0/videos/flagship-real-gemini.webm` (git-ignored, not copied).
- Not shown: real Drive, Docs or identity. All three are simulated and labelled so in the UI.

## Capability 3: M1 and UI teammates (05, 10:46 to 10:47 JST). PARTIAL by design

Log `logs/05-ui-m1.log`. Project `aw-m1-local`, port 8281.

- `ui:up` exit 0. `ui:seed-review -- --member=review1` exit 0 and printed `starterTeam alpha ensured, beta ensured, modelCalls 0`.
- Bounded smoke: `docker exec` into `api-alpha` with `AW_MODEL_CAMPAIGN=demo-2026-12-02` and `AW_MAX_MODEL_CALLS=1`. Result `ok true`, `callsUsed 1`, `callsLimit 1`, ledger row `1 | alpha | gemini-4-hydrogen | ok | sent | demo-2026-12-02 | smoke`. The `ui-2026-10` campaign count stayed 0, so the product's own allowance (300 per segment) is untouched.
- `ui:doctor` (no `--vertex`): 30 of 31 checks PASS at 10:47 (31 of 31 after fix 3 at 10:51, `06-doctor-recheck.log`), including the ledger allowance (0 of 300 used in both segments), ADC mounted only on the two segment APIs and read-only, and no credential in logs, evidence or image history. The one FAIL at 10:47 was fix 3 above. The recheck changed no ledger count and no model call was made (Vertex total still 3 of 8).
- Not run for budget: the seeded publication approval (about 8 calls, two real tasks), decision brief, metrics and engineering proposal journeys, cross-segment 404 checks, `ui:evidence`. So the three personal-teammate workflows are not shown against real Gemini.
