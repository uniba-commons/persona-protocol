# Conformance fixtures

Published as **`@uniba-commons/persona-conformance`** — the frozen, versioned
vectors every persona-protocol implementation must pass, so independent codecs
cannot drift from the wire contract. Data only; no runtime code.

Shared test vectors run against every language implementation
(docs/spec/conformance.md). Runners live with each implementation's test suite:

- Ruby: `gems/persona/spec/conformance_spec.rb`
- TypeScript: `packages/server-core/test/conformance.test.ts`

## Files

- `wire-names.json` — the fixed wire names and protocol-state codes
  (`NOT_JOINED`, plus the link flow's `ACCOUNT_LINKING_DISABLED`,
  `INVALID_ACCOUNT_LINK` and `BINDING_NOT_FOUND` — docs/spec P-25, and
  `BUNDLE_NOT_FOUND` — P-30). Runners
  assert their language's exported constants equal these values.
- `claim-decision.json` — the §6 claim decision table. Each case sets up a
  browser state and a holder state against an in-memory storage port, runs
  the implementation's claim logic, and asserts the outcome. Keys in
  `expect` are optional — runners check only the keys present:
  - `personas_delta` — net persona-count change (a confirmed merge is -1:
    none created, the source retired)
  - `result_user` — who the browser resolves to afterwards
    (`"new"` / `"current"` / `"holder"`)
  - `subject_holder` — who holds the subject afterwards

  A `holder` object may carry `then_revoked: true`: the holder is created and
  bound, then the binding is revoked before the case runs. Revocation frees the
  subject (P-21), so the table is entered with no holder — the case pins that a
  re-link is a fresh bind and not a conflict.
    (`"result"` / `"current"` / `"holder"`)
  - `result_has_agent_binding` — the result user is bound to
    `given.agent_uid`
  - `account_bindings_delta` / `agent_bindings_delta` — binding-count change
  - `merged` / `merge_preview` / `bundled` — result flags

  `given.confirm_bundle` (`{scope, until}`) confirms row 6a instead of a merge;
  `given.confirm_merge` confirms row 6b.
  - `echoed_agent_uid` — the credential-echo exception (string or null)
  - `current_retired` — the acting persona no longer exists
  - `browser_binding_moved_to_holder` — `given.agent_uid` now resolves to
    the holder
- `bundle.json` — bundles (P-26..P-32). Each case names its personas; the
  runner creates each one joined, bound to agent_uid `agent-<name>` and to the
  account `example-idp` / `subject-<name>`, then runs the steps in order:
  - `preview` — the acting persona presents the holder's subject without
    confirming; `expect` checks `merge_preview`, `can_bundle`, `changed`
    (whether any persona, binding or bundle changed), and, when present,
    `acting_bundles` / `holder_bundles` (the other personas in each side's
    existing bundles, sorted).
  - `declare` — the same, confirmed as a bundle with `scope` and `until`
    (epoch seconds, or null).
  - `merge` — the same, confirmed as a merge.
  - `resolve` — whether `a` and `b` are one person for a decision at `place`
    and time `now`; `expect` is a boolean.
  - `withdraw` — persona `by` withdraws the bundle between `bundle_of` (or the
    id `bundle_id`); `expect` checks `withdrawn` and `code`.
  - `list` — the other personas in `of`'s bundles, as a sorted list of names.
  - `state` — `personas` (sorted names that still exist), `subject_holder`
    (name → holder name), `agent_resolves` (name → persona name).

  The vectors' scope is a toy: a list of places, covering a decision whose
  place is in the list. Real scopes are the application's.
- `claim-code.json` — normalization, display formatting, and digest vectors
  for single-use claim codes (P-7).
- `session-cookie.json` — cookie-profile session verification vectors (C-1):
  a fixed secret plus tokens that must verify (returning the payload) or be
  rejected (tampered, expired, malformed). `verify_at` pins the clock in
  epoch seconds. Signing is covered by round-trip properties in each
  implementation, not by fixed bytes — token bytes depend on payload
  serialization order, which the protocol does not constrain. These vectors
  therefore pin *verification within an implementation*, not cross-
  implementation cookie interop: a cookie signed by one codec is not guaranteed
  to verify under another until a canonical serialization is frozen (see C-1 in
  the cookie-profile spec).

- `identity-endpoint.json` — the identity-endpoint verifier (P-16), for
  providers whose stable account id comes from an identity endpoint. Each case configures a preset with the shared
  `client`, answers the token endpoint and the identity endpoint with the
  recorded `{status, body}`, calls `verify({code})`, and compares the identity
  exactly (`null` = failed verification, so a field the vector does not list
  must not appear). A `null` `identity_response` means the identity endpoint
  must not be reached. `expect_token_request` / `expect_identity_request`
  check what was sent.

## Which vectors bind you

Vectors bind by transport **profile** and capability **level** — you conform
against only the ones your implementation reaches. A header-profile, level-1
consumer needs `wire-names.json` and nothing else.

|                                     | Level 1 — anonymous identity + join      | Level 2 — + claims (account linking / claim codes) |
| ----------------------------------- | ---------------------------------------- | -------------------------------------------------- |
| **Header profile** (`X-Agent-Id`)   | `wire-names.json`                        | **+** `claim-decision.json`, `claim-code.json`     |
| **Cookie profile** (session cookie) | `wire-names.json`, `session-cookie.json` | **+** `claim-decision.json`, `claim-code.json`     |

- `wire-names.json` binds every implementation — the wire names are shared by
  both profiles (`NOT_JOINED` rides the cookie profile too, C-4/H-4).
- `session-cookie.json` binds only the cookie profile (C-1).
- `claim-code.json` binds implementations that issue single-use claim codes to
  restore or move a persona across browsers (P-7).
- `claim-decision.json` binds implementations that graft a persona onto a
  verified account — the §6 account-link decision table.
- `bundle.json` binds implementations that support bundles (P-26). Without
  them, the 6a case of `claim-decision.json` does not apply either.
- `identity-endpoint.json` binds implementations that ship the named provider
  presets. Its cases are keyed by preset, so an implementation of the verifier
  without those presets takes the rules (stable id, failure handling, what is
  kept) from P-16 rather than from these cases.

## Use (consumers)

Adopt these as tests against *your own* implementation — you need not depend on
the reference libraries to conform. Pin a version; the vectors are what a
release freezes.

```ts
import cases from '@uniba-commons/persona-conformance/claim-decision.json' with { type: 'json' }
// drive your account-link logic through each case and assert the expected outcome
```

## Adding a vector

Fixtures are hand-written JSON (session tokens are generated by
`session-cookie.gen.mjs` next to this file). Keep them implementation-free:
a vector that only one implementation can satisfy is a spec bug — raise it
against the spec (docs/spec/) instead of special-casing a runner.
