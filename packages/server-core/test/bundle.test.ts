import { describe, it, expect } from 'vitest';
import { NOT_JOINED_CODE } from '@uniba-commons/persona-core';
import { performAccountLink } from '../src/account_link.js';
import { isOnePerson, withdrawBundle, listBundles, supportsBundles } from '../src/bundle.js';
import { FakeAccountLinkStore } from './fake_store.js';

// Behaviour around the bundle vectors (conformance/bundle.json): what happens
// without the optional port, and the guards the vectors do not reach.

// The same store with the optional bundle port hidden.
const withoutBundles = (store: FakeAccountLinkStore) =>
  Object.assign(Object.create(store), {
    putBundle: undefined,
    bundleBetween: undefined,
    listBundles: undefined,
    removeBundle: undefined,
  });

const twoPersonas = async () => {
  const store = new FakeAccountLinkStore();
  const a = await store.createGuest('agent-a');
  const b = await store.createGuest('agent-b');
  await store.addAccountBinding(b, 'idp', 'subject-b');
  return { store, a, b };
};

describe('bundles', () => {
  it('offers only a merge when the store has no bundle port', async () => {
    const { store, a } = await twoPersonas();
    const plain = withoutBundles(store);
    expect(supportsBundles(plain)).toBe(false);
    const r = await performAccountLink({
      identity: { provider: 'idp', subject: 'subject-b' },
      currentUser: a,
      agentUid: 'agent-a',
      store: plain,
    });
    expect(r.mergePreview).not.toBeNull();
    expect(r.canBundle).toBe(false);
  });

  it('refuses to confirm a bundle without the port', async () => {
    const { store, a } = await twoPersonas();
    await expect(
      performAccountLink({
        identity: { provider: 'idp', subject: 'subject-b' },
        currentUser: a,
        agentUid: 'agent-a',
        confirmBundle: { scope: ['x'] },
        store: withoutBundles(store),
      }),
    ).rejects.toThrow(/bundle port/);
  });

  it('refuses to confirm a merge and a bundle at once', async () => {
    const { store, a } = await twoPersonas();
    await expect(
      performAccountLink({
        identity: { provider: 'idp', subject: 'subject-b' },
        currentUser: a,
        agentUid: 'agent-a',
        confirmMerge: true,
        confirmBundle: { scope: ['x'] },
        store,
      }),
    ).rejects.toThrow(/not both/);
    expect(store.users).toHaveLength(2);
  });

  it('treats a persona as one person with itself, with no bundle', async () => {
    const { store, a } = await twoPersonas();
    expect(await isOnePerson({ a, b: a, context: {}, covers: () => false, store })).toBe(true);
  });

  it('needs a joined browser to withdraw or list', async () => {
    const { store } = await twoPersonas();
    expect(await withdrawBundle({ currentUser: null, id: 'bundle-1', store })).toEqual({
      withdrawn: false,
      code: NOT_JOINED_CODE,
    });
    expect(await listBundles({ currentUser: null, store })).toEqual([]);
  });
});
