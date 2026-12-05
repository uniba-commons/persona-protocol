import type { AccountLinkStore } from '../src/account_link.js';
import type { AccountBindingRef, RevocationStore } from '../src/revocation.js';
import type { BundleEntry, BundleStore } from '../src/bundle.js';

// In-memory implementation of the AccountLink storage port, mirroring the
// Ruby spec fake so both languages run the same conformance vectors.

export type FakeUser = { id: number };

type AgentBinding = { userId: number; agentUid: string; userAgent?: string };
type AccountBinding = { userId: number; provider: string; subject: string };
type Bundle = { id: string; a: number; b: number; scope: unknown; until: number | null };

export class FakeAccountLinkStore
  implements AccountLinkStore<FakeUser>, RevocationStore<FakeUser>, BundleStore<FakeUser>
{
  users: FakeUser[] = [];
  agentBindings: AgentBinding[] = [];
  accountBindings: AccountBinding[] = [];
  private nextId = 0;

  async holderFor(provider: string, subject: string): Promise<FakeUser | null> {
    const binding = this.accountBindings.find((b) => b.provider === provider && b.subject === subject);
    return binding ? this.user(binding.userId) : null;
  }

  async withinTransaction<T>(fn: () => Promise<T>): Promise<T> {
    return fn();
  }

  async createGuest(agentUid: string, userAgent?: string): Promise<FakeUser> {
    const guest = { id: ++this.nextId };
    this.users.push(guest);
    this.agentBindings.push({ userId: guest.id, agentUid, userAgent });
    return guest;
  }

  async addAccountBinding(user: FakeUser, provider: string, subject: string): Promise<void> {
    this.accountBindings.push({ userId: user.id, provider, subject });
  }

  async hasAgentBinding(user: FakeUser, agentUid: string): Promise<boolean> {
    return this.agentBindings.some((b) => b.userId === user.id && b.agentUid === agentUid);
  }

  async addAgentBinding(user: FakeUser, agentUid: string, userAgent?: string): Promise<void> {
    this.agentBindings.push({ userId: user.id, agentUid, userAgent });
  }

  async mergePreview(source: FakeUser, target: FakeUser): Promise<unknown> {
    return { sourceId: source.id, targetId: target.id };
  }

  // --- optional revocation port (P-20..P-23, P-24 "list") ---

  // Claim codes the persona has issued and not yet consumed; the port only
  // needs to know whether any remain (P-22a).
  redeemableClaimCodes = new Set<number>();

  async listAccountBindings(user: FakeUser): Promise<AccountBindingRef[]> {
    return this.accountBindings
      .filter((b) => b.userId === user.id)
      .map((b) => ({ provider: b.provider, subject: b.subject }));
  }

  async revokeAccountBinding(user: FakeUser, provider: string, subject: string): Promise<boolean> {
    const i = this.accountBindings.findIndex(
      (b) => b.userId === user.id && b.provider === provider && b.subject === subject,
    );
    if (i === -1) return false;
    this.accountBindings.splice(i, 1);
    return true;
  }

  async revokeAgentBinding(user: FakeUser, agentUid: string): Promise<boolean> {
    const i = this.agentBindings.findIndex((b) => b.userId === user.id && b.agentUid === agentUid);
    if (i === -1) return false;
    this.agentBindings.splice(i, 1);
    return true;
  }

  async countAgentBindings(user: FakeUser): Promise<number> {
    return this.agentBindings.filter((b) => b.userId === user.id).length;
  }

  async hasRedeemableClaimCode(user: FakeUser): Promise<boolean> {
    return this.redeemableClaimCodes.has(user.id);
  }

  async merge(source: FakeUser, target: FakeUser): Promise<void> {
    for (const b of this.agentBindings) if (b.userId === source.id) b.userId = target.id;
    for (const b of this.accountBindings) if (b.userId === source.id) b.userId = target.id;
    // P-32: the source's bundles move to the target; one between the two is
    // discarded.
    this.bundles = this.bundles.filter((x) => !this.pairIs(x, source.id, target.id));
    for (const x of this.bundles) {
      if (x.a === source.id) x.a = target.id;
      if (x.b === source.id) x.b = target.id;
    }
    this.users = this.users.filter((u) => u.id !== source.id);
  }

  // --- optional bundle port (P-26..P-32) ---

  bundles: Bundle[] = [];
  private nextBundle = 0;

  private pairIs(x: Bundle, a: number, b: number): boolean {
    return (x.a === a && x.b === b) || (x.a === b && x.b === a);
  }

  async putBundle(a: FakeUser, b: FakeUser, scope: unknown, until: number | null): Promise<void> {
    const existing = this.bundles.find((x) => this.pairIs(x, a.id, b.id));
    if (existing) {
      existing.scope = scope;
      existing.until = until;
      return;
    }
    this.bundles.push({ id: `bundle-${++this.nextBundle}`, a: a.id, b: b.id, scope, until });
  }

  async bundleBetween(a: FakeUser, b: FakeUser): Promise<{ scope: unknown; until: number | null } | null> {
    const x = this.bundles.find((y) => this.pairIs(y, a.id, b.id));
    return x ? { scope: x.scope, until: x.until } : null;
  }

  async listBundles(user: FakeUser): Promise<BundleEntry<FakeUser>[]> {
    return this.bundles
      .filter((x) => x.a === user.id || x.b === user.id)
      .map((x) => ({ id: x.id, other: this.user(x.a === user.id ? x.b : x.a)!, scope: x.scope, until: x.until }));
  }

  async removeBundle(user: FakeUser, id: string): Promise<boolean> {
    const i = this.bundles.findIndex((x) => x.id === id && (x.a === user.id || x.b === user.id));
    if (i === -1) return false;
    this.bundles.splice(i, 1);
    return true;
  }

  // Helpers for assertions (not part of the port).

  user(id: number): FakeUser | null {
    return this.users.find((u) => u.id === id) ?? null;
  }

  userForAgent(agentUid: string): FakeUser | null {
    const binding = this.agentBindings.find((b) => b.agentUid === agentUid);
    return binding ? this.user(binding.userId) : null;
  }
}
