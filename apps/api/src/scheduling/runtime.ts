import { randomUUID } from 'node:crypto';

import {
  GroupsUnavailable,
  groupsSnapshotStale,
  maxSnapshotAgeMs,
  readInBackground,
  rolesAt,
} from '../auth/directory.js';
import { applyBudgetMigration } from '../finops/migration.js';
import { createPostgresBudgetPort } from '../finops/postgres-budget.js';
import { createPostgresSchedulePort } from '../ports/schedule-postgres.js';
import { createLocalEngine } from '../workflow/local-engine.js';
import {
  createPostgresWorkflowLog,
  createPostgresWorkflowPort,
} from '../workflow/postgres-workflow.js';

import { ScheduleDenied } from './authority.js';
import { createScheduleCancel } from './cancel.js';
import { readScheduleConfiguration } from './configuration.js';
import { createLocalConsentRegistry } from './consent.js';
import { createEventIngestor } from './ingestion.js';
import { createLocalKeyRegistry, publicSigningKey } from './keys.js';
import { createScheduler } from './service.js';
import { createScheduleWorker } from './worker.js';

import type { AuthorityResolver } from './authority.js';
import type { ScheduleConfiguration } from './configuration.js';
import type { SchedulerDeps } from './service.js';
import type { GroupReader } from '../auth/directory.js';
import type { VerifyAssertion } from '../auth/iap.js';
import type { BudgetPort } from '../finops/budget-port.js';
import type { DispatchPort } from '../ports/dispatch-port.js';
import type { LedgerPort } from '../ports/ledger-port.js';
import type { SkillRegistry } from '../skills/registry.js';
import type { SuspensionEnforcer } from '../suspension/enforcement.js';
import type { LocalEngine } from '../workflow/local-engine.js';
import type postgres from 'postgres';
export type ScheduleRuntimeOptions = {
  sql: postgres.Sql;
  verify: VerifyAssertion;
  dispatch: DispatchPort;
  ledger: LedgerPort;
  skills: SkillRegistry;
  suspension: SuspensionEnforcer;
  groups: GroupReader;
  now: () => Date;
  configurationPath?: string;
  /** Wraps the sponsor-authority resolver, e.g. with the routine grant check. Absent keeps it as is. */
  guardAuthority?: (base: AuthorityResolver) => AuthorityResolver;
};
export function createScheduleRuntime(options: ScheduleRuntimeOptions) {
  const config = readScheduleConfiguration(options.configurationPath);
  const store = createPostgresSchedulePort(options.sql);
  const authority = (options.guardAuthority ?? ((base) => base))(runtimeAuthority(options, config));
  const consent = createLocalConsentRegistry(config.consents);
  const keys = createLocalKeyRegistry(
    config.keys.map((key) =>
      key.algorithm === 'HS256'
        ? {
            id: key.id,
            source: key.source,
            algorithm: key.algorithm,
            secret: Buffer.from(key.material, 'base64'),
            revoked: key.revoked,
          }
        : {
            ...publicSigningKey(key.id, key.source, key.algorithm, key.material),
            revoked: key.revoked,
          },
    ),
  );
  const limit = {
    approval: 'PLACEHOLDER' as const,
    estimatedCostMicros: 1000000000000,
    inferenceSteps: 1000000,
    parallelism: 1000000,
  };
  const deps: SchedulerDeps = {
    store,
    authority,
    consent,
    suspension: options.suspension,
    budget: schedulingBudget(options.sql),
    budgetPolicy: { task: limit, user: limit, mode: 'observe' },
    model: 'gemini',
    now: options.now,
    owner: randomUUID(),
    dispatch: options.dispatch,
    cancel: createScheduleCancel(options.ledger),
    findTask: async (subject, idempotencyKey) => {
      const rows = await options.sql<
        { task_id: string }[]
      >`select task_id from task_claims where subject=${subject} and idempotency_key=${idempotencyKey}`;
      return rows.at(0)?.task_id;
    },
    taskStatus: async (subject, id) => (await options.ledger.read(subject, id))?.status,
    engine: lazyEngine(options),
  };
  // Requests get 503 for stale groups; only the worker's ticks retry in the background.
  const scheduler = createScheduler(deps);
  const worker = createScheduleWorker(
    createScheduler({ ...deps, authority: inBackground(authority, options.now) }),
    () => console.error('schedule worker operation failed'),
  );
  return Promise.resolve({
    routes: { verify: options.verify, store, scheduler, authority },
    events: createEventIngestor({ store, scheduler, keys, now: options.now }),
    worker,
    scheduler,
    store,
    consent,
  });
}
function runtimeAuthority(
  options: ScheduleRuntimeOptions,
  config: ScheduleConfiguration,
): AuthorityResolver {
  return async (spec) => {
    const snapshot = await options.groups(spec.sponsor.sub);
    const roles = rolesAt(snapshot, options.now().getTime());
    const configured = config.authorities.find(
      (v) =>
        v.subject === spec.sponsor.sub &&
        v.privilege.skill.id === spec.maxPrivilege.skill.id &&
        v.privilege.skill.version === spec.maxPrivilege.skill.version,
    );
    const skill = options.skills.get(spec.task.skillId);
    const privilege = configured?.privilege ?? {
      ...spec.maxPrivilege,
      scopes: [],
      sources: [],
      regions: [],
      budgetUsd: 0,
      deadlineSeconds: 1,
    };
    const active =
      roles.includes('Employee') &&
      configured !== undefined &&
      skill !== undefined &&
      skill.manifest.version === spec.maxPrivilege.skill.version &&
      skill.validate(spec.task) &&
      skill.manifest.tools.every((v) => spec.maxPrivilege.scopes.includes(v));
    return {
      active,
      subject: snapshot.sub,
      teams: snapshot.groups,
      privilege,
      context: {
        userSubject: snapshot.sub,
        enterpriseId: spec.sponsor.enterpriseId,
        authorizedGroups: [...snapshot.groups],
        groupsObservedAt: snapshot.observedAt,
        allowedSources: privilege.sources,
        taskPurpose: spec.purpose,
        classificationCeiling: privilege.classification,
        allowedRegions: privilege.regions,
        resultCountLimit: 10,
      },
    };
  };
}

/**
 * A scheduled run has no caller waiting: retry, then fail the run instead of returning 503. Once a
 * retry window runs out, later reads within 60 s try once, so an outage costs one window per
 * tick rather than one per schedule.
 */
function inBackground(authority: AuthorityResolver, now: () => Date): AuthorityResolver {
  let outageUntil = 0;
  return async (spec) => {
    const current =
      now().getTime() < outageUntil
        ? await authority(spec).catch((error: unknown) => {
            if (error instanceof GroupsUnavailable) return groupsSnapshotStale;
            throw error;
          })
        : await readInBackground(() => authority(spec));
    if (current !== groupsSnapshotStale) return current;
    outageUntil = now().getTime() + maxSnapshotAgeMs;
    throw new ScheduleDenied(groupsSnapshotStale);
  };
}

function lazyEngine(options: ScheduleRuntimeOptions): Pick<LocalEngine, 'run'> {
  let engine: LocalEngine | undefined;
  return {
    run(plan) {
      engine ??= createLocalEngine({
        workflow: createPostgresWorkflowPort(options.sql),
        log: createPostgresWorkflowLog(options.sql),
        ledger: options.ledger,
        now: options.now,
      });
      return engine.run(plan);
    },
  };
}
function schedulingBudget(sql: postgres.Sql): BudgetPort {
  const budget = createPostgresBudgetPort(sql);
  let ready: Promise<void> | undefined;
  const ensure = () => (ready ??= applyBudgetMigration(sql));
  return {
    async reserve(charge, policy) {
      await ensure();
      return budget.reserve(charge, policy);
    },
    async release(id) {
      await ensure();
      return budget.release(id);
    },
    async events() {
      await ensure();
      return budget.events();
    },
  };
}
