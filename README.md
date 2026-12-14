# yuuka-flow

A small TypeScript runtime for YuukaFlow.

It loads a flow exported from flow-editor (Yuuka JSON v1), runs your code for each node, and moves to the next node based on the port your code returns. Node names and ports are checked at compile time.

## Install

```sh
npm install yuuka-flow@file:../yuuka-flow-js
```

## Usage

```sh
npx yuuka-flow gen flows/screen.yuuka.json   # creates flows/screen.yuuka.ts
```

```ts
import { defineImplementations, on, runFlow, waitFor } from 'yuuka-flow'
import { screenFlow } from './flows/screen.yuuka'

const impl = defineImplementations<MyContext>()(screenFlow, {
  Home: (ctx, { signal }) => waitFor(signal, { Open: on(openButton, 'click') }),
  Detail: (ctx, { signal }) => waitFor(signal, { Back: on(backButton, 'click') }),
})

await runFlow(screenFlow, impl, context)
```

## Development

```sh
npm install
npm test
npm run build
```
