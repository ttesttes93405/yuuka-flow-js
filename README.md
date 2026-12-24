# yuuka-flow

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

## Usage

### 1. Generate a typed module

```sh
npx yuuka-flow gen flows/screen.yuuka.json   # writes flows/screen.yuuka.ts
npx yuuka-flow gen flows/*.json --check      # CI: fails if a generated file is out of date
```

The generated file exports the flow `as const`, so TypeScript knows every node name and port.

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

A missing node, an extra node or a wrong port is a type error.

- **`step.signal`** is aborted as soon as the node finishes, so listeners are cleaned up automatically.
- **`waitFor(signal, sources)`** resolves with the key of the first source that fires.
- **`on(target, type, guard?)`** creates a source from any `EventTarget` event.
- **`subflow(childFlow, childImpl)`** runs another flow as a node. The child's end node becomes the port returned by the parent node.

### Validate a flow at runtime

```ts
import { parseFlow } from 'yuuka-flow'

const result = parseFlow(jsonTextOrObject)
if (result.ok) console.log(result.flow)
else for (const { code, path, message } of result.issues) console.error(code, path, message)
```

`parseFlow` is synchronous. It accepts JSON text or a parsed object and never changes its input. `assertFlow` does the same but throws `FlowParseError`. Issue codes (`FlowIssueCode`) are part of the public API.

## Fixtures

[`fixtures/`](fixtures/) holds language-neutral test cases (valid flows, invalid flows with expected issues, and scripted runs). They are included in the package, so other implementations of the format can use them for contract tests.

## Development

```sh
npm install
npm test        # type check + Vitest
npm run build   # outputs dist/
```
