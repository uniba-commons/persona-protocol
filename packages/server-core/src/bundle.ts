import { NOT_JOINED_CODE, BUNDLE_NOT_FOUND_CODE } from '@uniba-commons/persona-core';

// Bundles (docs/spec P-26..P-32): a person's declaration that two of their
// personas may be treated as one person, within a scope and until withdrawn.
// A bundle moves nothing; declaring one goes through the claim table
// (performAccountLink with confirmBundle), and the moves here are the rest:
// resolve, withdraw and list.
//
// The scope is the application's. The kit stores it and hands it back to the
// application's `covers` predicate; it never reads it.

// One bundle as seen from one of its personas.
export type BundleEntry<User> = {
  // Opaque, stable id the persona uses to withdraw it. Not a credential.
  id: string;
  other: User;
  scope: unknown;
  // Epoch seconds after which the bundle no longer applies, or null.
  until: number | null;
};

// The optional half of the storage port. A store without it offers merge only
// in the row 5 preview — check supportsBundles(store) before offering more.
export type BundleStore<User> = {
  // Create the bundle between a and b, or replace the scope and expiry of the
  // one that exists (P-26: at most one per pair). Order does not matter.
  putBundle(a: User, b: User, scope: unknown, until: number | null): Promise<void>;
  // The bundle between a and b, in either order, or null.
  bundleBetween(a: User, b: User): Promise<{ scope: unknown; until: number | null } | null>;
  listBundles(user: User): Promise<BundleEntry<User>[]>;
  // Remove the bundle with this id if `user` is one of its personas. Returns
  // false otherwise — also when it belongs to others (P-30).
  removeBundle(user: User, id: string): Promise<boolean>;
};

const BUNDLE_METHODS = ['putBundle', 'bundleBetween', 'listBundles', 'removeBundle'] as const;

export const supportsBundles = <User>(store: object): store is BundleStore<User> =>
  BUNDLE_METHODS.every((m) => typeof (store as Record<string, unknown>)[m] === 'function');

const requireBundleStore = <User>(store: object): BundleStore<User> => {
  if (!supportsBundles<User>(store)) {
    const missing = BUNDLE_METHODS.filter((m) => typeof (store as Record<string, unknown>)[m] !== 'function');
    throw new Error(
      `persona: this store does not implement the bundle port (missing: ${missing.join(', ')}). ` +
        'Call supportsBundles(store) before offering bundles.',
    );
  }
  return store;
};

// Whether the application's scope covers a decision. The decision context is
// the application's too: who is asking, where.
export type ScopeCovers<Context> = (scope: unknown, context: Context) => boolean;

// P-31: resolve at decision time. Callers must not store the answer (P-31):
// a copy outlives a withdrawal.
export const isOnePerson = async <User extends { id: unknown }, Context>(opts: {
  a: User;
  b: User;
  context: Context;
  covers: ScopeCovers<Context>;
  // Epoch seconds; defaults to the real clock.
  now?: number;
  store: object;
}): Promise<boolean> => {
  const { a, b, context, covers } = opts;
  if (a.id === b.id) return true;
  const store = requireBundleStore<User>(opts.store);
  const bundle = await store.bundleBetween(a, b);
  if (!bundle) return false;
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  if (bundle.until !== null && now >= bundle.until) return false;
  return covers(bundle.scope, context);
};

export type BundleWithdrawal = {
  withdrawn: boolean;
  // A protocol state, or null when the call succeeded.
  code: string | null;
};

// P-30: either persona withdraws, in one step, on a credentialed request.
export const withdrawBundle = async <User extends { id: unknown }>(opts: {
  currentUser: User | null;
  id: string;
  store: object;
}): Promise<BundleWithdrawal> => {
  if (!opts.currentUser) return { withdrawn: false, code: NOT_JOINED_CODE };
  const store = requireBundleStore<User>(opts.store);
  const removed = await store.removeBundle(opts.currentUser, opts.id);
  return removed ? { withdrawn: true, code: null } : { withdrawn: false, code: BUNDLE_NOT_FOUND_CODE };
};

// The persona's own bundles. Another persona's bundles are never listed.
export const listBundles = async <User extends { id: unknown }>(opts: {
  currentUser: User | null;
  store: object;
}): Promise<BundleEntry<User>[]> => {
  if (!opts.currentUser) return [];
  return requireBundleStore<User>(opts.store).listBundles(opts.currentUser);
};
