---
"@uniba-commons/persona-server-core": minor
"@uniba-commons/persona-hono": minor
"@uniba-commons/persona-conformance": minor
---

Add the identity-endpoint verifier (P-16) for OAuth 2.0 providers without an id_token, with `githubProvider`, `discordProvider` and `slackProvider` presets. `Identity` may carry `attributes`, which `completeAccountLink` returns once a link settles. `unibaAuthProvider` now takes the member id and team ids from `/api/v0/me` and no longer accepts `issuer` or `allowedEmailDomain`. New vectors: `identity-endpoint.json`.
