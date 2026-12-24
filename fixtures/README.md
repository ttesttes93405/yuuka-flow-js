# Fixtures

Language-neutral test data for Yuuka JSON v1 (see "Flow format" in the [main README](../README.md#flow-format)). Shared by yuuka-flow-js and other implementations of the format.

- `valid/<case>.json` — must parse without issues.
- `invalid/<case>.json` — must be rejected. `invalid/<case>.expected.json` lists the expected issues, in order, as `[{ "code", "path" }]`. Messages are not compared.
- `runs/<case>.json` — scripted runs: `{ "flow", "choices", "expectedPath", "expectedEnd" }`.
  Each time a node is entered, its implementation returns the next port from `choices[node]`
  (terminal nodes return nothing). `expectedPath` is the list of transitions `{ from, port, to }`,
  starting with `{ "from": null, "port": null, "to": <entry> }`.

Every `valid/` case is a plain graph: nodes listed in `flowNodes` order, each port pointing to an existing node. Document-level problems (unknown fields, wrong types) belong in `invalid/`. Within a node, ports are listed in a meaningful order (for example, the order they were added).

| `valid/<case>` | Content |
|---|---|
| `minimal` | One entry node, no ports |
| `entry-to-end` | `Start --next--> End` |
| `empty-port` | `""` (and `" "`) as port IDs |
| `loop` | A loop and self-connections, no terminal node |
| `self-loop` | A self-connection, then a terminal node |
| `endless` | Two nodes pointing at each other |
| `unreachable` | Nodes that cannot be reached from the entry |
| `shared-port-names` | Different nodes using the same port IDs |
| `special-keys` | `__proto__`, `constructor`, `toString` as port IDs and node names |
| `untrimmed` | Names and port IDs with leading or trailing spaces (valid) |
| `screen` | A typical screen flow |

Case names are stable: other projects may match their own test data by file name. Renaming or removing a `valid/` case is a breaking change; adding one is not.

Issue order is document order: fields are checked in the order they appear, and missing required fields are reported after the fields of the same object.
Avoid integer-like keys (e.g. `"1"`) where order matters: JavaScript enumerates them before other keys.
