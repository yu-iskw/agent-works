# 9. Workforce access via IAP and Cloud Identity Groups

Date: 2026-11-30

## Status

Proposed

## Context

Yu answered the access consult on 2026-11-30:

- Only accounts in the company Google Workspace organization may sign in. The test tenant is an organizational unit (OU) inside that organization.
- Production needs device and context rules, and it must block a caller before sign-in. That needs IAP in production.
- A public `run.app` URL is acceptable when IAP checks every request.
- "Gate the app by a Google Group at IAP, and have aw-api read roles from the Cloud Identity Groups API with its own service account and a 60-second cache."
- The organization's Workspace edition is not known yet. "Ideally, no matter what Google Workspace edition should work."
- "Yes, give dev, QA and prod their own three groups (for example agent-users-dev), with the addresses set per environment."
- "Return 503 with a retry hint when the groups snapshot is stale."
- "Background checks retry a few times over about a minute, then treat the user as holding no roles and fail the run or block the approval with a clear reason."

[ADR 0003](0003-pilot-decisions.md) allows a separate test tenant or an OU, and it bans binding human users in infrastructure until named owners exist. [ADR 0007](0007-dev-c-06-ownership.md), still Proposed, lifts that ban for C-06 in `dev`.

The dev Terraform in `infra/terraform/environments/dev/main.tf` turns on IAP for `aw-web` only. `aw-api` takes internal traffic only, and its only invokers are the `aw-web` and scheduler service accounts. `createIapVerifier` in `apps/api/src/auth/iap.ts` verifies the `x-goog-iap-jwt-assertion` header.

`apps/api/src/auth/directory.ts` maps the groups `agent-users`, `agent-reviewers` and `agent-admins` to the roles Employee, Reviewer and Admin. It reads group snapshots from a fake directory at `DIRECTORY_URL` and accepts a snapshot up to 300 s old. The [IAP groups spike](../spikes/iap-groups.md) proposes a 60 s revocation lag, still unmeasured.

The approval role check (`rolesFor` in `apps/api/src/routes/approvals.ts`) has only the IAP `sub`. Two tables keep an owner email: `wb_tasks.owner_email` and `tw_bots.owner_email`. The bot run re-check in `apps/api/src/teamwork/bots/execution/recheck.ts` reads `tw_bots.owner_email`. No table maps every `sub` to an email.

## Decision

**Gate.** IAP runs directly on Cloud Run in dev, QA and prod. Each environment has its own three groups, `agent-users-<env>`, `agent-reviewers-<env>` and `agent-admins-<env>`, and never uses another environment's groups. Groups belong to the whole organization, not to an OU, so one shared set would let test accounts through the prod gate. Each environment's aw-api settings and Terraform tfvars set the addresses. IAP binds `agent-users-<env>` through the environment's `iap_members` variable. The two role groups nest inside `agent-users-<env>`, so their members also pass the gate.

**Roles.** aw-api reads roles from the Cloud Identity Groups API with [`groups.memberships.list`](https://docs.cloud.google.com/identity/docs/reference/rest/v1/groups.memberships/list) starting from its environment's three groups. It calls the API as its own service account, which holds the Workspace Groups Reader admin role. Nothing uses domain-wide delegation. A nested group is listed as a member, and aw-api expands it itself.

**Cache.** aw-api keeps one snapshot of the three expanded groups and fails closed. A snapshot's age counts from the start of its refresh. aw-api has no refresh timer. It refreshes on demand, and concurrent requests share one in-flight refresh. A request that sees a snapshot older than 30 s also starts a refresh in the background. aw-api never caches a failed refresh and never uses a snapshot older than 60 s. A request that needs roles gets 503 only when the refresh it waits on fails or times out. The 503 carries a `Retry-After` header set to the refresh timeout plus a 1 s margin, and aw-web passes both to the browser. A check with no caller waiting, such as an approval re-check or a scheduled run, retries a few times over about a minute. It then treats the user as holding no roles and fails the run or blocks the approval with the reason "stale groups snapshot".

**Principals.** A `principals` table maps the IAP `sub` to the user's email. aw-api writes the row after it verifies an IAP assertion. Approval re-checks and scheduled runs look up the email in this table. A `sub` with no row has no roles.

**Service-to-service calls.** aw-web sends its own service-account ID token to aw-api in `Authorization`. Cloud Run checks that token for the invoker role. The user identity stays in `x-goog-iap-jwt-assertion`, and aw-api verifies it with `createIapVerifier`.

**Test tenant.** This record amends the **Test tenant** clause of ADR 0003 and nothing else. The test tenant is an OU inside the company Workspace organization, not a separate tenant.

## Alternatives considered

- **Google ID token through `gcloud run services proxy`, for dev without IAP.** Rejected after a check. Cloud Run strips the signature from the token the proxy sends in `X-Serverless-Authorization`. gcloud tokens carry the gcloud client ID `32555940559.apps.googleusercontent.com` as their audience, so the services cannot verify them.
- **Admin SDK Directory API with domain-wide delegation.** Rejected. [RFC-001 section 5.3](../rfcs/RFC-001-Enterprise-Gemini-Style-Agent-Platform.md#53-oauth-20-for-workspace-apis) keeps domain-wide delegation out of scope by default.
- **Transitive membership calls, `checkTransitiveMembership` or `searchTransitiveGroups`.** Rejected. Google documents both ([check][check-transitive], [search][search-transitive]) only for Workspace Enterprise Standard, Enterprise Plus and Enterprise for Education, and for Cloud Identity Premium. Other editions get 403.
- **Admin SDK Directory [`members.hasMember`](https://developers.google.com/workspace/admin/directory/reference/rest/v1/members/hasMember), with an admin role on the service account.** Rejected. Google expands nesting, but each check covers one user and one group, so calls grow with users against a [limit](https://developers.google.com/workspace/admin/directory/v1/limits) of 2,400 queries per minute per user per project. Listing takes one call per 1,000 members of each group.
- **Flat role groups and one direct membership check.** Rejected. Every reviewer and admin must also be added to `agent-users-<env>` by hand. A group that an admin nests anyway leaves its members with no roles.
- **A group gate at IAP and no roles in the app.** Rejected. It cannot tell a reviewer or an admin from an employee.
- **A role table in the app.** Rejected. It is a second source of truth next to the Workspace groups.
- **A load balancer in front of IAP.** Rejected. It adds cost, and it changes the IAP audience that `createIapVerifier` checks.

## Consequences

- A Workspace admin does these steps by hand, outside Terraform, like the other items in [DESIGN.md section 9](../../infra/terraform/DESIGN.md#9-what-stays-manual-console-by-yu):
  - create the test OU;
  - create the nine groups, nested as **Gate** describes;
  - assign the Groups Reader admin role to each environment's aw-api service account;
  - set up the Internal IAP brand and OAuth consent screen in each of the dev, QA and prod projects.
- Each project enables `cloudidentity.googleapis.com`. Google publishes no request quota for that API, so read it on the project's quota page in the Cloud console.
- A new `DIRECTORY_PROVIDER` setting, read by `loadConfig` in `apps/api/src/config.ts`, chooses the role source. Prod-like environments use the Cloud Identity Groups API, and the fake directory stays for the local stack and CI.
- In `apps/api/src/auth/directory.ts`, `maxSnapshotAgeMs` drops from 300 s to 60 s, and the `@company.example` addresses in `roleGroups` become per-environment settings. `rolesAt` stops turning a stale snapshot into an empty role list, and every request path that needs roles returns the **Cache** 503 instead. `apps/api/src/scheduling/runtime.ts` also calls `rolesAt` and follows the **Cache** retry. The aw-web handlers that call aw-api forward `Retry-After`, which they drop today.
- The 60 s cutoff in `rolesAt` stays inclusive (`<=`), and the runbook adds an alert on Groups API refresh failures.
- Only `dev` has an `iap_members` variable today, in `infra/terraform/environments/dev/variables.tf`. QA and prod add it with their Terraform environments.
- The role lookup works on any Workspace edition. The `groups.memberships.list` reference names no edition requirement, and a service account can hold any admin role except Super Admin ([assign roles][assign-roles]).
- Before Accept:
  - In `dev`, confirm that Groups Reader can list the three dev groups and that `agent-users-dev` lists the two role groups as members. Google's [Groups API setup guide](https://docs.cloud.google.com/identity/docs/how-to/setup) uses the broader Group Administrator role.
  - Confirm a Chrome Enterprise Premium license, which device attributes in IAP access levels require ([IAP context-aware access][iap-caa]), or limit the production rules to attributes that need none.
  - Accept this record together with ADR 0007, which covers `dev` only. The QA and prod bindings still need the named owners that ADR 0003 requires, or a record that amends its **Ownership** clause.
- On Accept, link this record to ADR 0003 as an amendment (`adr link 9 Amends 3 "Amended by"`), as ADR 0008 was linked. Do not use `create-adr.sh --proposes 3`, which marks all of ADR 0003 Superseded.

[check-transitive]: https://docs.cloud.google.com/identity/docs/reference/rest/v1/groups.memberships/checkTransitiveMembership
[search-transitive]: https://docs.cloud.google.com/identity/docs/reference/rest/v1/groups.memberships/searchTransitiveGroups
[assign-roles]: https://knowledge.workspace.google.com/admin/users/assign-specific-admin-roles
[iap-caa]: https://docs.cloud.google.com/iap/docs/cloud-iap-context-aware-access-howto
