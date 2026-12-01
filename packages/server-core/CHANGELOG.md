# @uniba-commons/persona-server-core

## 0.2.0

### Minor Changes

- 21622b4: Add the identity-endpoint verifier (P-16) with `githubProvider` and `discordProvider` presets, and a `slackProvider` preset on the id_token verifier. `Identity` may carry `attributes`, which `completeAccountLink` returns once a link settles. `unibaAuthProvider` now takes the member id and team ids from `/api/v0/me` and no longer accepts `issuer` or `allowedEmailDomain`. New vectors: `identity-endpoint.json`.
