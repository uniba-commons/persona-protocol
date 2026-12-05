// The claim decision table (docs/spec §6): binds a verified identity
// (provider + subject) — or any claim subject — to a persona. Mirrors the
// Ruby implementation (gems/persona/lib/persona/account_link.rb); both are
// checked against the same conformance vectors.
//
// All persistence goes through a storage port so the decision logic stays
// host-agnostic. User objects are the host's own; the only requirement is a
// stable `id`.

import { supportsBundles, type BundleEntry } from './bundle.js';

export type ClaimIdentity = {
  provider: string;
  subject: string;
};

export type AccountLinkStore<User extends { id: unknown }> = {
  // The persona currently bound to (provider, subject), if any.
  holderFor(provider: string, subject: string): Promise<User | null>;
  // Atomic scope for the mutating half of the decision table.
  withinTransaction<T>(fn: () => Promise<T>): Promise<T>;
  // A fresh persona already bound to agentUid, with the application's usual
  // join side effects run.
  createGuest(agentUid: string, userAgent?: string): Promise<User>;
  addAccountBinding(user: User, provider: string, subject: string): Promise<void>;
  hasAgentBinding(user: User, agentUid: string): Promise<boolean>;
  addAgentBinding(user: User, agentUid: string, userAgent?: string): Promise<void>;
  // MUST NOT change data (P-6). The preview value is opaque to the kit.
  mergePreview(source: User, target: User): Promise<unknown>;
  // Move all bindings and domain records from source to target, then retire
  // source (P-13).
  merge(source: User, target: User): Promise<void>;
};

export type AccountLinkResult<User> = {
  user: User;
  // Set only when the browser must persist a (new) agent_uid — i.e. the
  // anonymous cases (the credential-echo exception, H-3 / C-3).
  agentUid: string | null;
  merged: boolean;
  // Row 6a: the acting persona and the holder were bundled (P-28). Nothing
  // moved; the browser still resolves to the acting persona.
  bundled: boolean;
  // Present only when confirmation is required, in which case NOTHING was
  // changed (P-6).
  mergePreview: unknown | null;
  // With a preview: whether the caller may offer a bundle beside the merge
  // (the store implements the bundle port).
  canBundle: boolean;
  // With a preview, when canBundle: the bundles each persona already holds
  // (P-28). The acting persona's are also the ones a merge would move to the
  // holder (P-32), so the preview must show them either way.
  existingBundles: { acting: BundleEntry<User>[]; holder: BundleEntry<User>[] } | null;
};

export const performAccountLink = async <User extends { id: unknown }>(opts: {
  identity: ClaimIdentity;
  currentUser: User | null;
  agentUid: string;
  userAgent?: string;
  // Row 6b: confirm a merge.
  confirmMerge?: boolean;
  // Row 6a: confirm a bundle with this scope and expiry (epoch seconds or
  // null). Requires a store that implements the bundle port.
  confirmBundle?: { scope: unknown; until?: number | null };
  store: AccountLinkStore<User>;
}): Promise<AccountLinkResult<User>> => {
  const { identity, currentUser, agentUid, userAgent, confirmMerge = false, confirmBundle, store } = opts;
  if (confirmMerge && confirmBundle) throw new TypeError('persona: confirm a merge or a bundle, not both');
  if (confirmBundle && !supportsBundles(store)) {
    throw new Error('persona: confirmBundle needs a store that implements the bundle port (supportsBundles)');
  }

  let holder = await store.holderFor(identity.provider, identity.subject);

  // Conflict peek: the browser is joined as someone other than the subject's
  // current holder. Return the preview without touching data so the user can
  // still cancel; the client re-sends with confirmMerge.
  if (currentUser && holder && currentUser.id !== holder.id && !confirmMerge && !confirmBundle) {
    return {
      user: currentUser,
      agentUid: null,
      merged: false,
      bundled: false,
      mergePreview: await store.mergePreview(currentUser, holder),
      canBundle: supportsBundles(store),
      existingBundles: supportsBundles<User>(store)
        ? { acting: await store.listBundles(currentUser), holder: await store.listBundles(holder) }
        : null,
    };
  }

  // Row 6a: bundle the two and move nothing (P-29). The holder keeps the
  // subject and the browser keeps resolving to the acting persona.
  if (currentUser && holder && currentUser.id !== holder.id && confirmBundle && supportsBundles<User>(store)) {
    const other = holder;
    return store.withinTransaction(async () => {
      await store.putBundle(currentUser, other, confirmBundle.scope, confirmBundle.until ?? null);
      return {
        user: currentUser,
        agentUid: null,
        merged: false,
        bundled: true,
        mergePreview: null,
        canBundle: false,
        existingBundles: null,
      };
    });
  }

  return store.withinTransaction(async () => {
    // Subject not yet linked to any persona: bind it to the acting persona,
    // creating a fresh guest first if the browser is anonymous.
    if (!holder) {
      holder = currentUser ?? (await store.createGuest(agentUid, userAgent));
      await store.addAccountBinding(holder, identity.provider, identity.subject);
    }

    let merged = false;
    if (currentUser && currentUser.id !== holder.id) {
      await store.merge(currentUser, holder);
      merged = true;
    }

    // Ensure this browser's agent_uid resolves to the holder. For a joined
    // browser that was just merged, merge already moved its binding; for an
    // anonymous browser adopting an existing holder, add it now.
    if (!(await store.hasAgentBinding(holder, agentUid))) {
      await store.addAgentBinding(holder, agentUid, userAgent);
    }

    return {
      user: holder,
      agentUid: currentUser ? null : agentUid,
      merged,
      bundled: false,
      mergePreview: null,
      canBundle: false,
      existingBundles: null,
    };
  });
};
