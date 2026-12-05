---
'@uniba-commons/persona-core': minor
'@uniba-commons/persona-server-core': minor
'@uniba-commons/persona-conformance': minor
---

Add bundles (P-26..P-32): a person may declare two of their personas one person,
within a scope and until they withdraw it. The row 5 preview offers a bundle
beside the merge; `performAccountLink` takes `confirmBundle` for row 6a, and
`isOnePerson`, `withdrawBundle` and `listBundles` cover the rest. The bundle
store is an optional port (`supportsBundles`), so existing stores keep offering
merge only. `BUNDLE_NOT_FOUND` joins the wire names; `bundle.json` holds the
shared vectors.
