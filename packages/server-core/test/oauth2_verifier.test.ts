import { describe, it, expect } from 'vitest';
import { createOAuth2VerifierProvider, discordProvider, githubProvider, stableId, unibaAuthProvider } from '../src/index.js';
import { beginAccountLink, completeAccountLink, handleOidcCallback } from '../src/oidc_flow.js';
import { createProviderRegistry } from '../src/oidc.js';
import { createLinkStore } from '../src/link_store.js';
import { FakeAccountLinkStore } from './fake_store.js';

// Behaviour of the identity-endpoint verifier beyond the shared vectors
// (conformance/identity-endpoint.json): authorize URLs, construction guards,
// and attributes reaching the application through the link flow.

const client = { clientId: 'client-1', clientSecret: 'secret-1', redirectUri: 'https://app.example.test/cb' };

describe('identity-endpoint verifier — authorize', () => {
  it('github sends a PKCE challenge and stashes the verifier', async () => {
    const { url, stash } = await githubProvider(client).authorize('st-1');
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(u.searchParams.get('state')).toBe('st-1');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(stash?.codeVerifier).toBeTruthy();
  });

  it('discord asks only for identify and sends no PKCE', async () => {
    const { url, stash } = await discordProvider(client).authorize('st-1');
    const u = new URL(url);
    expect(u.searchParams.get('scope')).toBe('identify');
    expect(u.searchParams.get('prompt')).toBe('consent');
    expect(u.searchParams.has('code_challenge')).toBe(false);
    expect(stash).toBeUndefined();
  });

  it('uniba-auth asks only for openid and switches hosts for staging', async () => {
    const prod = new URL((await unibaAuthProvider(client).authorize('s')).url);
    expect(prod.host).toBe('auth.uniba.jp');
    expect(prod.searchParams.get('scope')).toBe('openid');
    const stg = new URL((await unibaAuthProvider({ ...client, environment: 'staging' }).authorize('s')).url);
    expect(stg.host).toBe('auth-stg.uniba.jp');
  });
});

describe('identity-endpoint verifier — construction', () => {
  const base = {
    name: 'x', authorizationEndpoint: 'https://idp.test/authorize', tokenEndpoint: 'https://idp.test/token',
    identityEndpoint: 'https://idp.test/me', ...client,
  };

  it('refuses plain-http endpoints', () => {
    expect(() => createOAuth2VerifierProvider({ ...base, identityEndpoint: 'http://idp.test/me' })).toThrow(/https/);
    expect(() => createOAuth2VerifierProvider({ ...base, tokenEndpoint: 'http://idp.test/token' })).toThrow(/https/);
  });

  it('refuses a missing client secret', () => {
    expect(() => createOAuth2VerifierProvider({ ...base, clientSecret: '' })).toThrow(/secret/);
  });

  it('returns null when the network fails', async () => {
    const provider = createOAuth2VerifierProvider({ ...base, fetch: (async () => { throw new Error('down'); }) as typeof fetch });
    expect(await provider.verify({ code: 'c' })).toBeNull();
  });

  it('returns null without a code', async () => {
    expect(await createOAuth2VerifierProvider(base).verify({})).toBeNull();
  });
});

describe('stableId', () => {
  it('accepts non-empty strings and non-negative safe integers only', () => {
    expect(stableId('a')).toBe('a');
    expect(stableId(42)).toBe('42');
    expect(stableId('')).toBeNull();
    expect(stableId(-1)).toBeNull();
    expect(stableId(1.5)).toBeNull();
    expect(stableId(2 ** 60)).toBeNull();
    expect(stableId(true)).toBeNull();
    expect(stableId(null)).toBeNull();
  });
});

describe('attributes through the link flow', () => {
  const memoryKv = () => {
    const m = new Map<string, string>();
    return {
      get: (k: string) => m.get(k) ?? null,
      set: (k: string, v: string) => void m.set(k, v),
      delete: (k: string) => void m.delete(k),
    };
  };

  it('hands the settled link the provider attributes, never the access token', async () => {
    const fetchImpl = (async (_i: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? Response.json({ access_token: 'at-secret' })
        : Response.json({ id: 'mem_A', teams: [{ id: 'team_x' }] })) as typeof fetch;
    const registry = createProviderRegistry([unibaAuthProvider({ ...client, fetch: fetchImpl })]);
    const linkStore = createLinkStore({ kv: memoryKv() });
    const { state } = await beginAccountLink({ registry, linkStore, providerName: 'uniba-auth' });
    const cb = await handleOidcCallback({ registry, linkStore, state, params: { code: 'c' } });
    expect(cb).not.toBeNull();

    const store = new FakeAccountLinkStore();
    const done = await completeAccountLink({ linkStore, store, linkToken: cb!.linkToken, currentUser: null, agentUid: 'a-1' });
    expect(done?.attributes).toEqual({ teams: ['team_x'] });
    expect(JSON.stringify(done)).not.toContain('at-secret');
  });
});
