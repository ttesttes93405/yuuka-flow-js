# Fixtures

Language-neutral test data for Yuuka JSON v1 (see `docs/spec.md` §2 and §8). Shared by yuuka-flow-js and the C# parser.

- `valid/<case>.json` — must parse without issues.
- `invalid/<case>.json` — must be rejected. `invalid/<case>.expected.json` lists the expected issues, in order, as `[{ "code", "path" }]`. Messages are not compared.
- `runs/<case>.json` — scripted runs: `{ "flow", "choices", "expectedPath", "expectedEnd" }`.
  Each time a node is entered, its implementation returns the next port from `choices[node]`
  (terminal nodes return nothing). `expectedPath` is the list of transitions `{ from, port, to }`,
  starting with `{ "from": null, "port": null, "to": <entry> }`.

Issue order is document order: fields are checked in the order they appear, and missing required fields are reported after the fields of the same object.
Avoid integer-like keys (e.g. `"1"`) where order matters: JavaScript enumerates them before other keys.
