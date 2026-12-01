import { localRoleGroups, rolesFrom } from '../auth/directory.js';

import type { Membership } from '../auth/directory.js';

/** A directory answer whose roles follow from its groups, as the fake directory's reader maps them. */
export function withRoles<T extends Omit<Membership, 'roles'>>(snapshot: T): T & Membership {
  return { ...snapshot, roles: rolesFrom(snapshot.groups, localRoleGroups) };
}
