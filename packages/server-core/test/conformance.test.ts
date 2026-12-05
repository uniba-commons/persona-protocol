import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  AGENT_ID_HEADER,
  AGENT_ID_PARAM,
  NOT_JOINED_CODE,
  ACCOUNT_LINKING_DISABLED_CODE,
  INVALID_ACCOUNT_LINK_CODE,
  BINDING_NOT_FOUND_CODE,
  BUNDLE_NOT_FOUND_CODE,
} from '@uniba-commons/persona-core';
import { performAccountLink } from '../src/account_link.js';
import { isOnePerson, withdrawBundle, listBundles } from '../src/bundle.js';
import { normalizeClaimCode, formatClaimCode, digestClaimCode } from '../src/claim_code.js';
import { createSessionCodec, type SessionPayload } from '../src/session.js';
import { FakeAccountLinkStore, type FakeUser } from './fake_store.js';
import { githubProvider, discordProvider, unibaAuthProvider } from '../src/oauth2_verifier.js';

// Shared cross-language vectors (conformance/ at the repository root); see
// conformance/README.md for the vector formats.
const fixture = (name: string): any =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../../conformance/${name}`, import.meta.url)), 'utf8'));

describe('conformance: wire names', () => {
  const vectors = fixture('wire-names.json');

  it('matches the exported constants', () => {
    expect(AGENT_ID_HEADER).toBe(vectors.agent_id_header);
    expect(AGENT_ID_PARAM).toBe(vectors.agent_id_param);
    expect(NOT_JOINED_CODE).toBe(vectors.not_joined_code);
    expect(ACCOUNT_LINKING_DISABLED_CODE).toBe(vectors.account_linking_disabled_code);
    expect(INVALID_ACCOUNT_LINK_CODE).toBe(vectors.invalid_account_link_code);
    expect(BINDING_NOT_FOUND_CODE).toBe(vectors.binding_not_found_code);
    expect(BUNDLE_NOT_FOUND_CODE).toBe(vectors.bundle_not_found_code);
  });
});

describe('conformance: claim codes', () => {
  const vectors = fixture('claim-code.json');

  it('normalizes pasted input', () => {
    for (const v of vectors.normalize) expect(normalizeClaimCode(v.input), v.input).toBe(v.normalized);
  });

  it('formats for display', () => {
    for (const v of vectors.format) expect(formatClaimCode(v.input), v.input).toBe(v.formatted);
  });

  it('digests the normalized code', async () => {
    for (const v of vectors.digest) expect(await digestClaimCode(v.input), v.input).toBe(v.sha256_hex);
  });
});

describe('conformance: session cookie', () => {
  const vectors = fixture('session-cookie.json');

  it('verifies (or rejects) every vector', async () => {
    const codec = createSessionCodec({ secret: vectors.secret });
    for (const v of vectors.vectors) {
      const payload = await codec.verify(v.token, { at: v.verify_at });
      if (v.valid) {
        expect(payload, v.id).toEqual(v.payload);
      } else {
        expect(payload, v.id).toBeNull();
      }
    }
  });
});

describe('conformance: claim decision table', () => {
  const table = fixture('claim-decision.json');
  const identity = table.identity as { provider: string; subject: string };

  for (const kase of table.cases) {
    it(kase.id, async () => {
      const store = new FakeAccountLinkStore();
      const given = kase.given;
      const expected = kase.expect;

      // Arrange the holder and the acting browser per the vector.
      let holder: FakeUser | null = null;
      if (given.holder && typeof given.holder === 'object') {
        holder = await store.createGuest(given.holder.agent_uid);
        await store.addAccountBinding(holder, identity.provider, identity.subject);
        // P-21: a revoked binding leaves the subject with no holder, so the
        // table is entered as if it had never been linked.
        if (given.holder.then_revoked) {
          await store.revokeAccountBinding(holder, identity.provider, identity.subject);
        }
      }
      let currentUser: FakeUser | null = null;
      if (given.browser === 'joined') {
        currentUser = await store.createGuest(given.agent_uid);
        if (given.holder === 'current') {
          await store.addAccountBinding(currentUser, identity.provider, identity.subject);
          holder = currentUser;
        }
      }

      const personasBefore = store.users.length;
      const agentBindingsBefore = store.agentBindings.length;
      const accountBindingsBefore = store.accountBindings.length;

      const result = await performAccountLink({
        identity,
        currentUser,
        agentUid: given.agent_uid,
        confirmMerge: given.confirm_merge,
        confirmBundle: given.confirm_bundle,
        store,
      });

      if ('personas_delta' in expected) {
        expect(store.users.length - personasBefore, 'personas_delta').toBe(expected.personas_delta);
      }
      if ('result_user' in expected) {
        if (expected.result_user === 'current') expect(result.user.id, 'result_user').toBe(currentUser!.id);
        if (expected.result_user === 'holder') expect(result.user.id, 'result_user').toBe(holder!.id);
        if (expected.result_user === 'new') {
          expect(result.user.id, 'result_user').not.toBe(currentUser?.id);
          expect(result.user.id, 'result_user').not.toBe(holder?.id);
        }
      }
      if ('subject_holder' in expected) {
        const subjectHolder = await store.holderFor(identity.provider, identity.subject);
        const target =
          expected.subject_holder === 'result' ? result.user
          : expected.subject_holder === 'current' ? currentUser
          : holder;
        expect(subjectHolder?.id, 'subject_holder').toBe(target!.id);
      }
      if ('result_has_agent_binding' in expected) {
        expect(await store.hasAgentBinding(result.user, given.agent_uid), 'result_has_agent_binding')
          .toBe(expected.result_has_agent_binding);
      }
      if ('agent_bindings_delta' in expected) {
        expect(store.agentBindings.length - agentBindingsBefore, 'agent_bindings_delta')
          .toBe(expected.agent_bindings_delta);
      }
      if ('account_bindings_delta' in expected) {
        expect(store.accountBindings.length - accountBindingsBefore, 'account_bindings_delta')
          .toBe(expected.account_bindings_delta);
      }
      if ('merged' in expected) expect(result.merged, 'merged').toBe(expected.merged);
      if ('bundled' in expected) expect(result.bundled, 'bundled').toBe(expected.bundled);
      if ('merge_preview' in expected) {
        expect(result.mergePreview !== null, 'merge_preview').toBe(expected.merge_preview);
      }
      if ('echoed_agent_uid' in expected) {
        expect(result.agentUid, 'echoed_agent_uid').toBe(expected.echoed_agent_uid);
      }
      if ('current_retired' in expected) {
        expect(store.user(currentUser!.id) === null, 'current_retired').toBe(expected.current_retired);
      }
      if (expected.browser_binding_moved_to_holder) {
        expect(store.userForAgent(given.agent_uid)?.id, 'browser_binding_moved_to_holder').toBe(holder!.id);
      }
    });
  }
});

describe('conformance: bundles', () => {
  const table = fixture('bundle.json');
  const provider = 'example-idp';
  // The vectors' toy scope: a list of places.
  const covers = (scope: unknown, context: { place: string }) =>
    Array.isArray(scope) && scope.includes(context.place);

  for (const kase of table.cases) {
    it(kase.id, async () => {
      const store = new FakeAccountLinkStore();
      const byName = new Map<string, FakeUser>();
      for (const name of kase.personas) {
        const user = await store.createGuest(`agent-${name}`);
        await store.addAccountBinding(user, provider, `subject-${name}`);
        byName.set(name, user);
      }
      const nameOf = (u: FakeUser | null) => [...byName].find(([, v]) => v.id === u?.id)?.[0] ?? null;
      const snapshot = () => JSON.stringify([store.users, store.agentBindings, store.accountBindings, store.bundles]);
      const claim = (step: any, extra: object) =>
        performAccountLink({
          identity: { provider, subject: `subject-${step.holder}` },
          currentUser: byName.get(step.acting)!,
          agentUid: `agent-${step.acting}`,
          store,
          ...extra,
        });

      for (const step of kase.steps) {
        const label = `${kase.id}: ${step.op}`;
        if (step.op === 'preview') {
          const before = snapshot();
          const r = await claim(step, {});
          expect(r.mergePreview !== null, label).toBe(step.expect.merge_preview);
          expect(r.canBundle, label).toBe(step.expect.can_bundle);
          expect(snapshot() !== before, label).toBe(step.expect.changed);
          if ('acting_bundles' in step.expect) {
            expect(r.existingBundles!.acting.map((e) => nameOf(e.other)).sort(), label).toEqual(step.expect.acting_bundles);
            expect(r.existingBundles!.holder.map((e) => nameOf(e.other)).sort(), label).toEqual(step.expect.holder_bundles);
          }
        } else if (step.op === 'declare') {
          const r = await claim(step, { confirmBundle: { scope: step.scope, until: step.until } });
          if (step.expect) {
            expect(r.bundled, label).toBe(step.expect.bundled);
            expect(r.merged, label).toBe(step.expect.merged);
            expect(nameOf(r.user), label).toBe(step.expect.result_user);
          }
        } else if (step.op === 'merge') {
          const r = await claim(step, { confirmMerge: true });
          expect(r.merged, label).toBe(true);
        } else if (step.op === 'resolve') {
          const one = await isOnePerson({
            a: byName.get(step.a)!,
            b: byName.get(step.b)!,
            context: { place: step.place },
            covers,
            now: step.now,
            store,
          });
          expect(one, `${label} ${step.a}~${step.b} @${step.place} t=${step.now}`).toBe(step.expect);
        } else if (step.op === 'withdraw') {
          let id: string = step.bundle_id;
          if (step.bundle_of) {
            const [x, y] = step.bundle_of;
            const entries = await listBundles({ currentUser: byName.get(x)!, store });
            id = entries.find((e) => e.other.id === byName.get(y)!.id)!.id;
          }
          const r = await withdrawBundle({ currentUser: byName.get(step.by)!, id, store });
          expect(r, label).toEqual(step.expect);
        } else if (step.op === 'list') {
          const entries = await listBundles({ currentUser: byName.get(step.of)!, store });
          expect(entries.map((e) => nameOf(e.other)).sort(), label).toEqual(step.expect);
        } else if (step.op === 'state') {
          const e = step.expect;
          if (e.personas) expect(store.users.map((u) => nameOf(u)).sort(), label).toEqual(e.personas);
          for (const [n, h] of Object.entries(e.subject_holder ?? {})) {
            expect(nameOf(await store.holderFor(provider, `subject-${n}`)), `${label} holder of ${n}`).toBe(h);
          }
          for (const [n, p] of Object.entries(e.agent_resolves ?? {})) {
            expect(nameOf(store.userForAgent(`agent-${n}`)), `${label} agent-${n}`).toBe(p);
          }
        } else {
          throw new Error(`unknown step ${step.op}`);
        }
      }
    });
  }
});

describe('session codec round-trip (sign side of C-1)', () => {
  it('signs and verifies its own tokens', async () => {
    const codec = createSessionCodec({ secret: 'roundtrip-secret' });
    const token = await codec.sign({ sub: 'persona-9', bid: 'browser-9' }, 3600, { at: 1_000_000 });
    const payload = await codec.verify<SessionPayload & { sub: string }>(token, { at: 1_000_001 });
    expect(payload?.sub).toBe('persona-9');
    expect(payload?.exp).toBe(1_003_600);
    // Expired for a later clock; rejected under a different secret.
    expect(await codec.verify(token, { at: 1_003_600 })).toBeNull();
    const other = createSessionCodec({ secret: 'different-secret' });
    expect(await other.verify(token, { at: 1_000_001 })).toBeNull();
  });
});

describe('conformance: identity-endpoint verifier', () => {
  const vectors = fixture('identity-endpoint.json');
  const presets: Record<string, typeof githubProvider> = {
    github: githubProvider,
    discord: discordProvider,
    'uniba-auth': unibaAuthProvider,
  };

  for (const v of vectors.cases) {
    it(v.name, async () => {
      let tokenBody: URLSearchParams | null = null;
      let identityHeaders: Headers | null = null;
      const urls: string[] = [];
      const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        urls.push(input.toString());
        if (init?.method === 'POST') {
          tokenBody = new URLSearchParams(init.body as string);
          return Response.json(v.token_response.body, { status: v.token_response.status });
        }
        if (!v.identity_response) throw new Error('identity endpoint must not be reached');
        identityHeaders = new Headers(init?.headers);
        return Response.json(v.identity_response.body, { status: v.identity_response.status });
      }) as typeof fetch;

      const provider = presets[v.preset]!({
        clientId: vectors.client.client_id,
        clientSecret: vectors.client.client_secret,
        redirectUri: vectors.client.redirect_uri,
        fetch: fetchImpl,
      });
      expect(await provider.verify({ code: vectors.code })).toEqual(v.expect);
      const endpoints = vectors.endpoints[v.preset];
      expect(urls).toEqual(v.identity_response ? [endpoints.token, endpoints.identity] : [endpoints.token]);

      if (v.expect_token_request) {
        for (const [k, want] of Object.entries(v.expect_token_request)) expect(tokenBody!.get(k), k).toBe(want);
      }
      if (v.expect_identity_request) {
        expect(identityHeaders!.get('authorization')).toBe(v.expect_identity_request.authorization);
        if (v.expect_identity_request.has_user_agent) expect(identityHeaders!.get('user-agent')).toBeTruthy();
      }
    });
  }
});
