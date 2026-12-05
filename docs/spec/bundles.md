# Bundles

A person may hold more than one persona in one application: a name for one
place, another name for another. Until they say otherwise, those personas are
different people to the application. A **bundle** is the person's declaration
that two of their personas may be treated as one person — within a scope they
choose, until they withdraw it.

A bundle is not a merge. A merge ([P-13](/spec/claims#p-13)) moves everything
into one persona and retires the other; it cannot be undone. A bundle moves
nothing: both personas keep their bindings and their data, and the declaration
can be withdrawn at any time.

```
persona A ──┐                       persona A        persona B
            │ merge (P-13)            │                 │
            ▼                         └── bundle (P-26) ┘
persona B   (A retired)                  scope · until
```

### P-26 — A bundle is a pairwise declaration {#p-26}

A bundle joins exactly two personas. It is unordered — neither side is the main
one — and it carries:

- a **scope**: where, and to whom, the two may be treated as one person. Its
  contents are the application's (a place, a set of places, a named viewer, the
  whole application); the protocol treats it as opaque and only asks whether it
  covers a given decision ([P-31](#p-31)).
- an optional **expiry**, after which the bundle no longer applies.

Bundles do not compose. A bundle between A and B and another between B and C
**MUST NOT** be read as a bundle between A and C: a person who
showed one name to one party and a second name to another has not shown the
first to the second. Two personas are bundled only by a bundle between them.

There is at most one bundle between a given pair. Declaring again replaces its
scope and expiry.

### P-27 — Personas are not one person without a bundle {#p-27}

An application **MUST NOT** treat two personas as one person unless a bundle
between them covers the decision at hand. Arriving from the same browser, the
same network address, or under the same display name is **not** evidence, and
**MUST NOT** be used to bundle or merge personas, or to act as if they were.

What the application can observe is not limited by this rule; what it does with
the observation is. The protocol promises that personas are not *treated* as one
person until bundled. It does not promise that they cannot be *told apart* as
one person by a party who observes their traffic.

The only evidence that two personas are one person's is the confirm request of
[P-28](#p-28), on which the person presents both.

### P-28 — Declaring a bundle {#p-28}

A bundle is declared through the [claim table](/spec/claims). The acting
browser is joined as one persona and presents a subject — a claim code, or a
provider-verified `(provider, subject)` pair — whose holder is another persona
(row 5). Where the implementation supports bundles, the preview **MUST** offer
both outcomes: bundle (row 6a, reversible) and merge (row 6b, not reversible).

- The preview changes nothing ([P-6](/spec/invariants#p-6)). A claim code
  presented for the preview is not consumed by it.
- The preview **MUST** state the bundles each of the two personas already
  holds, with their scopes. Whether a new scope overlaps one of them is for the
  person to see before they choose: two bundles that apply in the same place
  let the parties there infer a link that neither bundle declares
  ([P-27](#p-27) does not prevent the inference, only the treatment).
- The bundle is created only on a confirmed second request that carries the
  browser's credential ([P-8](/spec/invariants#p-8)) and names the scope. The
  person chooses the scope; an implementation **SHOULD NOT** present the widest
  scope as a default.
- A claim code presented to confirm a bundle **MUST** be consumed by that
  confirmation ([P-7](/spec/invariants#p-7)), exactly as it would be by a merge.
- [P-12](/spec/claims#p-12) applies: the holder is re-resolved at confirm time.

### P-29 — A bundle moves nothing {#p-29}

Declaring a bundle **MUST NOT** move, copy or add any binding or domain data.
After a row 6a confirmation:

- the subject's holder is unchanged ([P-13a](/spec/claims#p-13a)): a bundle never
  makes one persona's subject resolve to the other;
- the acting browser still resolves to the acting persona;
- both personas exist.

A bundle is not a recovery route. A preview under
[P-22a](/spec/account-linking#p-22a) **MUST NOT** count a bundle among the routes
that survive a revocation.

### P-30 — Withdrawing a bundle {#p-30}

Either persona of a bundle **MAY** withdraw it, by a credentialed request
([P-8](/spec/invariants#p-8)) and in a single step: withdrawing discards nothing
that a preview would need to warn about. The other persona's consent is not
needed.

- A browser **MUST NOT** be able to withdraw a bundle that its persona is not
  part of. Withdrawing a bundle that does not exist and one that belongs to
  others **MUST** be indistinguishable to the caller (`BUNDLE_NOT_FOUND`).
- Withdrawal takes effect for every decision made after it. What was disclosed
  while the bundle applied is not recalled, and **MUST NOT** be rewritten.

### P-31 — Resolve the bundle at decision time {#p-31}

Whether two personas are one person **MUST** be resolved when the decision is
made: a bundle between them exists, has not expired, and its scope covers the
decision — who is asking, where, and when. Outside its scope, or after its
expiry or withdrawal, the two are different people ([P-27](#p-27)).

- The result of a resolution **MUST NOT** be copied into other records (access
  grants, roles, keys). A copy outlives a withdrawal, and the person would lose
  the ability to take the bundle back.
- A bundle is disclosed only within its scope, and never beyond the
  application. No party outside it is answered whether two personas are one
  person; a person who wants another application to know shows it there,
  themselves.

### P-32 — Merging a bundled persona {#p-32}

A merge moves the source persona's bundles to the target along with its other
data ([P-13](/spec/claims#p-13)): a bundle between the source and a third
persona becomes a bundle between the target and that persona, with its scope and
expiry unchanged. A bundle between the source and the target **MUST** be
discarded — the two are now one persona.

Within a moved bundle's scope, the target's name now appears as one person with
the third persona, which it did not before. A merge cannot be undone, so the
row 5 preview **MUST** list the source's bundles that the merge would move
([P-28](#p-28)'s list of the acting persona's bundles is that list).

## The moves

| Move | Who | Steps | Answers |
| --- | --- | --- | --- |
| **declare** | the acting persona, presenting the other's subject | preview, then confirm ([P-28](#p-28)) | the bundle, or the preview |
| **withdraw** | either persona of the bundle | one ([P-30](#p-30)) | the withdrawal, or `BUNDLE_NOT_FOUND` |
| **list** | a persona, for its own bundles | one | the other persona, scope and expiry per bundle; never a credential |
| **resolve** | the application, at a decision | one ([P-31](#p-31)) | one person or not |
