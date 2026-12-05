# Conformance

Implementations are assessed against the requirement IDs throughout this spec.
The same vectors run against every language implementation, so a Ruby backend and
a TypeScript backend cannot drift. Fixtures live under `conformance/` in the
repository.

## The suites

1. **Claim decision table** — the six rows of [Claims](/spec/claims), plus
   [P-12](/spec/claims#p-12) holder re-resolution. Encoded as
   `{browser_state, holder_state, confirm} -> {action, echo, merged}` vectors run
   against each implementation's claim logic.
2. **Session cookie** — [C-1](/spec/cookie-profile#c-1) sign/verify vectors (key,
   payload, expiry, token), including tampered, expired, and malformed negatives.
3. **Wire names** — the `X-Agent-Id` / `agent_id` / `NOT_JOINED` constants agree
   across language packages.
4. **Identity endpoint** — [P-16](/spec/account-linking#p-16) verification
   through a provider's identity endpoint: recorded token and identity-endpoint answers,
   and the identity each must yield (or none), including which attributes are
   kept.
5. **Bundles** — [P-26](/spec/bundles#p-26)…[P-32](/spec/bundles#p-32): declaring
   through the claim table, resolving at decision time against a scope and an
   expiry, withdrawal by either side, no composition, and what a merge does to
   bundles. Scope contents are the application's; the vectors use a toy scope
   (a list of places) to exercise the rules.

## Running them

Both suites load the shared JSON fixtures directly:

```bash
cd gems/persona && bundle exec rspec   # Ruby runner
npm test                               # TypeScript runner (vitest)
```

A vector that only one implementation can satisfy is a spec bug, not an
implementation detail — raise it against the spec rather than special-casing a
runner.
