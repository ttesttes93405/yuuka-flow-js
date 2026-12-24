# yuuka-flow

English | [繁體中文](README.zh-TW.md)

A small TypeScript runtime for flows written in **Yuuka JSON v1**.

A flow is a set of named nodes. Each node has output ports that point to other nodes. You write one function per node; the function returns a port, and the runtime moves to the node that port points to. A node without ports is a terminal: when it finishes, the flow ends.

- Node names and ports are checked at compile time.
- Strict validation with clear issue codes.
- Works in browsers and Node.js (≥ 20). No runtime dependencies.

## Install

Not published to npm yet. Install from GitHub (the package builds itself on install):

```sh
npm install https://github.com/ttesttes93405/yuuka-flow-js
```

## Flow format

```json
{
  "format": "yuuka-flow",
  "version": 1,
  "name": "ScreenFlow",
  "entryNodeName": "Home",
  "flowNodes": [
    { "name": "Home", "outputPorts": { "Open": "Detail", "Quit": "Exit" } },
    { "name": "Detail", "outputPorts": { "Back": "Home" } },
    { "name": "Exit", "outputPorts": {} }
  ]
}
```

| Field | Type | Rule |
|---|---|---|
| `format` | string | Must be `"yuuka-flow"` |
| `version` | number | Must be `1` |
| `name` | string | Flow name, not blank |
| `entryNodeName` | string | The `name` of a node in `flowNodes` |
| `flowNodes` | array | At least one node. The order is kept, but does not change how the flow runs |
| `flowNodes[].name` | string | Not blank, and unique in the flow |
| `flowNodes[].outputPorts` | object | Port ID → name of the target node. `{}` makes the node a terminal |

- All fields are required. An unknown field, at any level, is an error: a new field needs a new `version`.
- Names and port IDs are compared exactly: case matters and spaces are not trimmed (`"Home"` and `"Home "` are two nodes). "Not blank" means at least one character that is not whitespace.
- A port ID can be any string. `""` is valid (often used for a default exit), and so are blank strings and names like `__proto__` or `constructor`.
- Every port must point to an existing node. Loops, a node that points to itself, nodes that cannot be reached, a flow without a terminal, and the same port ID on different nodes are all valid.
- A wrong `format` or `version` is rejected without checking the rest. Otherwise all issues are reported together, in document order. One exception: if the name of any node is missing or is not a string, the parser does not check whether `entryNodeName` and the port targets exist.

## Usage

### 1. Generate a typed module

```sh
npx yuuka-flow gen flows/screen.yuuka.json     # writes flows/screen.yuuka.ts
npx yuuka-flow gen flows/*.yuuka.json --check  # CI: fails if a generated file is missing or out of date
```

The generated file exports the flow `as const`, so TypeScript knows every node name and port.

The variable name comes from the flow name: `ScreenFlow` and `screen flow` both become `screenFlow`. Spaces, `_`, `.` and `-` separate words. The result must be a valid variable name made of English letters, digits, `_` and `$`, and not a reserved word. Otherwise `gen` reports an error, even if the flow itself is valid (for example, a flow named `花`).

### 2. Implement the nodes and run

```ts
import { defineImplementations, on, runFlow, waitFor } from 'yuuka-flow'
import { screenFlow } from './flows/screen.yuuka'

const impl = defineImplementations<AppContext>()(screenFlow, {
  Home: (ctx, { signal }) => waitFor(signal, { Open: on(openButton, 'click'), Quit: on(quitButton, 'click') }),
  Detail: (ctx, { signal }) => waitFor(signal, { Back: on(backButton, 'click') }),
  Exit: (ctx) => ctx.close(),
})

const { endNode } = await runFlow(screenFlow, impl, context, {
  signal: controller.signal,             // optional: stop the flow
  onTransition: (t) => console.log(t),   // optional: { flowPath, from, port, to }
})
```

The import path above works with bundlers (`"moduleResolution": "bundler"`). With `"moduleResolution": "nodenext"`, add the extension: `'./flows/screen.yuuka.js'`.

A missing node or a wrong port is a type error. An extra node is a type error only when the object is written directly in the call, as above. If the object is stored in a variable first, TypeScript lets the extra node pass, and `runFlow` rejects at the start with the code `extra-implementation`.

An `async` function that returns only one port needs `as const`, because TypeScript widens the string otherwise:

```ts
Save: async (ctx) => {
  await ctx.save()
  return 'Done' as const
},
```

- **`step.signal`** is aborted as soon as the node finishes, so listeners are cleaned up automatically.
- **`waitFor(signal, sources)`** resolves with the key of the first source that fires. A source is a function `(signal, fire, fail) => void`: call `fire()` when the event happens, or `fail(error)` to reject the wait, which fails the node.
- **`on(target, type, guard?)`** creates a source from any `EventTarget` event. If `guard` returns `false`, the event is ignored. If it throws, the wait rejects with that error.
- **`subflow(childFlow, childImpl)`** runs another flow as a node. The child's end node becomes the port returned by the parent node.

### Stopping a flow

When `options.signal` aborts, `runFlow` rejects with `signal.reason` right away. It does **not** wait for the current node to finish, so clean up synchronously, without `await`:

- A listener on `step.signal` runs during `controller.abort()`. This is the safest place.
- Code in `finally` runs a little later. If you start the flow again, first wait until the old `runFlow` has rejected. If the `finally` block itself uses `await` before it cleans up, the new run can start first, and the old cleanup then changes the new screen.

If a loop never waits for anything, `runFlow` lets the event loop run from time to time (after 1000 steps, or about half a second), so the signal can still stop it. Events that arrive during such a short pause are not seen by any node. Flows that wait for events or timers are not paused.

### Validate a flow at runtime

```ts
import { parseFlow } from 'yuuka-flow'

const result = parseFlow(jsonTextOrObject)
if (result.ok) console.log(result.flow)
else for (const { code, path, message } of result.issues) console.error(code, path, message)
```

`parseFlow` is synchronous. It accepts JSON text or a parsed object and never changes its input. `assertFlow` does the same but throws `FlowParseError`. Issue codes (`FlowIssueCode`) are part of the public API.

## Fixtures

[`fixtures/`](fixtures/) holds language-neutral test cases (valid flows, invalid flows with expected issues, and scripted runs). They are included in the package, so other implementations of the format can use them for contract tests. Read them as files from `node_modules/yuuka-flow/fixtures/`; they cannot be imported as `yuuka-flow/fixtures/...`.

## Development

```sh
npm install
npm test        # type check + Vitest
npm run build   # outputs dist/
```

## License

[MIT](LICENSE)
