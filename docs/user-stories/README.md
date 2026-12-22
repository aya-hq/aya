# User stories

A story says what a user needs, why, and the cases that must hold. Write one for a large or risky feature; a small change does not need one.

- Each story has its own file here, `US-<n>-<name>.md`. Its cases are list items with an ID: `- **US-1.5.2** A staged edit counts.`
- An ID never changes its meaning and is never reused, because tests cite it. A case that no longer holds stays, its text starting with "Withdrawn." and the reason.
- Every other case has a test that cites it at the start of its title: `[US-1.5.2] line counts: staged edit`. One test may cite several cases: `[US-1.5.2 US-1.5.3]`.
- When you change a case's text, check that its tests still prove it.

`tests/user-stories.test.mjs` fails on a duplicate ID, a case without a test, a withdrawn case that still has one, and a test citing an unknown ID. Whether a test proves its case is for the reviewer to judge.
