# @uniba-commons/persona-hono

## 0.2.0

### Minor Changes

- 21622b4: Add the identity-endpoint verifier (P-16) with `githubProvider` and `discordProvider` presets, and a `slackProvider` preset on the id_token verifier. `Identity` may carry `attributes`, which `completeAccountLink` returns once a link settles. `unibaAuthProvider` now takes the member id and team ids from `/api/v0/me` and no longer accepts `issuer` or `allowedEmailDomain`. New vectors: `identity-endpoint.json`.
- 613bc7d: Make `contextKey` compose with the built-in gates. `personaMiddleware` honoured
  the option but `requireJoined` and `requirePersona` read `c.get('persona')`
  unconditionally, so setting `contextKey` turned both gates into blanket
  rejections — a joined persona was rejected along with everyone else.

  The middleware now records the key it wrote to, and the gates read that key. An
  app that mirrored the persona onto a second variable to work around this can
  drop that shim. Both gates also accept an explicit `contextKey`, for a gate that
  runs without `personaMiddleware` ahead of it.

  Note for anyone who pinned the old behaviour in a test: a gated request that was
  rejected under a custom `contextKey` now succeeds.

### Patch Changes

- Updated dependencies [21622b4]
  - @uniba-commons/persona-server-core@0.2.0
