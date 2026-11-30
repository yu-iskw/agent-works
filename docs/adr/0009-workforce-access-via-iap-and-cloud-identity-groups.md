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

[ADR 0003](0003-pilot-decisions.md) allows a separate test tenant or an OU, and it bans binding human users in infrastructure until named owners exist. [ADR 0007](0007-dev-c-06-ownership.md), still Proposed, lifts that ban for C-06 in `dev`.

The dev Terraform in `infra/terraform/environments/dev/main.tf` turns on IAP for `aw-web` only. `aw-api` takes internal traffic only, and its only invokers are the `aw-web` and scheduler service accounts. `createIapVerifier` in `apps/api/src/auth/iap.ts` verifies the `x-goog-iap-jwt-assertion` header.

`apps/api/src/auth/directory.ts` maps the groups `agent-users`, `agent-reviewers` and `agent-admins` to the roles Employee, Reviewer and Admin. It reads group snapshots from a fake directory at `DIRECTORY_URL` and accepts a snapshot up to 300 s old. The [IAP groups spike](../spikes/iap-groups.md) proposes a revocation lag of at most 60 s. Nobody has measured the end-to-end lag, IAP included.

The approval role check (`rolesFor` in `apps/api/src/routes/approvals.ts`) has only the IAP `sub`. Two tables keep an owner email: `wb_tasks.owner_email` and `tw_bots.owner_email`. The bot run re-check in `apps/api/src/teamwork/bots/execution/recheck.ts` reads `tw_bots.owner_email`. No table maps every `sub` to an email.

## Decision

**Gate.** IAP runs directly on Cloud Run in every environment: dev, QA and prod. IAP binds one group, `agent-users`. The `agent-reviewers` and `agent-admins` groups are nested inside `agent-users`, so every reviewer and admin also passes the gate.

**Roles.** aw-api reads roles from the Cloud Identity Groups API with `checkTransitiveMembership`. It calls the API as its own service account, which holds the Workspace Groups Reader admin role. Nothing uses domain-wide delegation.

**Cache.** aw-api caches each membership result for 60 s and fails closed. It never caches an error and never serves a result older than 60 s. When the API cannot answer, the request gets no roles or a 503.

**Principals.** A `principals` table maps the IAP `sub` to the user's email. aw-api writes the row after it verifies an IAP assertion. Approval re-checks and scheduled runs look up the email in this table. A `sub` with no row has no roles.

**Service-to-service calls.** aw-web sends its own service-account ID token to aw-api in `Authorization`. Cloud Run checks that token for the invoker role. The user identity stays in `x-goog-iap-jwt-assertion`, and aw-api verifies it with `createIapVerifier`.

**Test tenant.** This record amends the **Test tenant** clause of ADR 0003 and nothing else. The test tenant is an OU inside the company Workspace organization, not a separate tenant.

## Alternatives considered

- **Google ID token through `gcloud run services proxy`, for dev without IAP.** Rejected after a check. The proxy sends the token in `X-Serverless-Authorization`, and Cloud Run strips its signature before the app sees it. gcloud tokens also carry the gcloud client ID `32555940559.apps.googleusercontent.com` as their audience. The services cannot verify such a token.
- **Admin SDK Directory API with domain-wide delegation.** Rejected. [RFC-001 section 5.3](../rfcs/RFC-001-Enterprise-Gemini-Style-Agent-Platform.md#53-oauth-20-for-workspace-apis) keeps domain-wide delegation out of scope by default.
- **A group gate at IAP and no roles in the app.** Rejected. It cannot tell a reviewer or an admin from an employee.
- **A role table in the app.** Rejected. It is a second source of truth next to the Workspace groups.
- **A load balancer in front of IAP.** Rejected. It adds cost, and it changes the IAP audience that `createIapVerifier` checks.

## Consequences

- A Workspace admin does these steps by hand, outside Terraform, like the other items in [DESIGN.md section 9](../../infra/terraform/DESIGN.md#9-what-stays-manual-console-by-yu):
  - create the test OU;
  - create `agent-users`, `agent-reviewers` and `agent-admins`, with the two role groups nested in `agent-users`;
  - assign the Groups Reader admin role to the aw-api service account;
  - set up the Internal IAP brand and OAuth consent screen.
- Each project enables `cloudidentity.googleapis.com`.
- A new `DIRECTORY_PROVIDER` setting, read by `loadConfig` in `apps/api/src/config.ts`, chooses the role source. Prod-like environments use the Cloud Identity Groups API instead of the fake directory. The fake directory stays for the local stack and CI.
- `maxSnapshotAgeMs` in `apps/api/src/auth/directory.ts` drops from 300 s to 60 s.
- Confirm the organization's Workspace edition before Accept. Google documents [`checkTransitiveMembership`](https://docs.cloud.google.com/identity/docs/reference/rest/v1/groups.memberships/checkTransitiveMembership) only for Workspace Enterprise Standard, Enterprise Plus and Enterprise for Education, and for Cloud Identity Premium. Other editions get 403, so every user would pass IAP and have no roles.
- Binding `agent-users` at IAP binds human users in infrastructure. Accept this record together with ADR 0007, which covers `dev` only. The QA and prod bindings still need the named owners that ADR 0003 requires, or a record that amends its **Ownership** clause.
- On Accept, link this record to ADR 0003 as an amendment (`adr link 9 Amends 3 "Amended by"`), as ADR 0008 was linked. Do not use `create-adr.sh --proposes 3`, which marks all of ADR 0003 Superseded.
