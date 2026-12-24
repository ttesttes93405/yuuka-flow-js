# yuuka-flow

[English](README.md) | 繁體中文

執行 **Yuuka JSON v1** 流程的小型 TypeScript runtime。

一個流程（flow）由多個有名稱的節點（node）組成，每個節點有指向其他節點的輸出 port。你為每個節點寫一個函式，函式回傳一個 port，runtime 就會移動到該 port 指向的節點。沒有 port 的節點是終點：它執行完，流程就結束。

- 節點名稱和 port 在編譯時檢查。
- 嚴格驗證，並提供明確的問題代碼。
- 可在瀏覽器和 Node.js（≥ 20）使用，沒有執行期相依套件。

## 安裝

尚未發布到 npm，請從 GitHub 安裝（安裝時會自動建置）：

```sh
npm install https://github.com/ttesttes93405/yuuka-flow-js
```

## 流程格式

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

| 欄位 | 型別 | 規則 |
|---|---|---|
| `format` | string | 必須是 `"yuuka-flow"` |
| `version` | number | 必須是 `1` |
| `name` | string | 流程名稱，不可空白 |
| `entryNodeName` | string | `flowNodes` 中某個節點的 `name` |
| `flowNodes` | array | 至少一個節點。順序會保留，但不影響流程的執行 |
| `flowNodes[].name` | string | 不可空白，且在流程中不可重複 |
| `flowNodes[].outputPorts` | object | Port ID → 目標節點的名稱。`{}` 代表這個節點是終點 |

- 所有欄位都是必填。任何一層出現未知欄位都是錯誤：要新增欄位，就需要新的 `version`。
- 名稱和 port ID 採完全比對：區分大小寫，也不會去除空格（`"Home"` 和 `"Home "` 是兩個節點）。「不可空白」是指至少要有一個非空白字元。
- Port ID 可以是任何字串。`""` 是合法的（常用來表示預設出口），只有空白的字串，以及 `__proto__`、`constructor` 這類名稱也合法。
- 每個 port 都必須指向存在的節點。迴圈、指向自己的節點、無法到達的節點、沒有終點的流程，以及不同節點使用相同的 port ID，都是合法的。
- `format` 或 `version` 錯誤時會直接拒絕，不檢查其餘內容。其他情況會依文件中的順序，一次回報所有問題。有一個例外：只要有節點的名稱缺漏或不是字串，就不會檢查 `entryNodeName` 和 port 的目標是否存在。

## 用法

### 1. 產生有型別的模組

```sh
npx yuuka-flow gen flows/screen.yuuka.json     # 產生 flows/screen.yuuka.ts
npx yuuka-flow gen flows/*.yuuka.json --check  # CI 用：產生的檔案不存在或過期時會失敗
```

產生的檔案以 `as const` 匯出流程，所以 TypeScript 知道每個節點名稱和 port。

變數名稱來自流程名稱：`ScreenFlow` 和 `screen flow` 都會變成 `screenFlow`。空格、`_`、`.` 和 `-` 用來分隔單字。結果必須是由英文字母、數字、`_` 和 `$` 組成的合法變數名稱，而且不能是保留字。否則即使流程本身合法（例如名稱是 `花`），`gen` 也會回報錯誤。

### 2. 實作節點並執行

```ts
import { defineImplementations, on, runFlow, waitFor } from 'yuuka-flow'
import { screenFlow } from './flows/screen.yuuka'

const impl = defineImplementations<AppContext>()(screenFlow, {
  Home: (ctx, { signal }) => waitFor(signal, { Open: on(openButton, 'click'), Quit: on(quitButton, 'click') }),
  Detail: (ctx, { signal }) => waitFor(signal, { Back: on(backButton, 'click') }),
  Exit: (ctx) => ctx.close(),
})

const { endNode } = await runFlow(screenFlow, impl, context, {
  signal: controller.signal,             // 選用：停止流程
  onTransition: (t) => console.log(t),   // 選用：{ flowPath, from, port, to }
})
```

上面的 import 路徑適用於 bundler（`"moduleResolution": "bundler"`）。使用 `"moduleResolution": "nodenext"` 時要加上副檔名：`'./flows/screen.yuuka.js'`。

缺少節點或 port 錯誤都是型別錯誤。多餘的節點只有在物件像上面這樣直接寫在呼叫裡時，才是型別錯誤。如果先把物件存進變數，TypeScript 不會擋下多餘的節點，`runFlow` 會在一開始就 reject，代碼是 `extra-implementation`。

只回傳一個 port 的 `async` 函式需要加 `as const`，否則 TypeScript 會把它推斷成一般的 `string`：

```ts
Save: async (ctx) => {
  await ctx.save()
  return 'Done' as const
},
```

- **`step.signal`** 會在節點結束時立刻 abort，所以 listener 會自動清除。
- **`waitFor(signal, sources)`** 會 resolve 為最先觸發的 source 的 key。Source 是一個函式 `(signal, fire, fail) => void`：事件發生時呼叫 `fire()`；呼叫 `fail(error)` 則會讓等待 reject，節點也會因此失敗。
- **`on(target, type, guard?)`** 可以用任何 `EventTarget` 的事件建立 source。`guard` 回傳 `false` 時會忽略該事件；丟出錯誤時，等待會以該錯誤 reject。
- **`subflow(childFlow, childImpl)`** 把另一個流程當成節點執行。子流程結束時所在的節點，就是父節點回傳的 port。

### 停止流程

`options.signal` abort 時，`runFlow` 會立刻以 `signal.reason` reject。它**不會**等目前的節點結束，所以清理工作要同步完成，不要用 `await`：

- `step.signal` 上的 listener 會在 `controller.abort()` 期間執行，這是最安全的位置。
- `finally` 裡的程式碼會晚一點執行。如果要重新啟動流程，請先等舊的 `runFlow` reject。如果 `finally` 區塊在清理之前又用了 `await`，新的流程可能會先開始，舊的清理工作就會改到新的畫面。

如果迴圈從不等待任何事，`runFlow` 會不時讓 event loop 執行（每 1000 步，或大約半秒），這樣 signal 仍然可以停止它。在這段短暫停頓中發生的事件，不會有任何節點收到。會等待事件或計時器的流程不會被暫停。

### 在執行期驗證流程

```ts
import { parseFlow } from 'yuuka-flow'

const result = parseFlow(jsonTextOrObject)
if (result.ok) console.log(result.flow)
else for (const { code, path, message } of result.issues) console.error(code, path, message)
```

`parseFlow` 是同步函式，接受 JSON 文字或已解析的物件，而且不會修改輸入。`assertFlow` 的功能相同，但失敗時會丟出 `FlowParseError`。問題代碼（`FlowIssueCode`）是公開 API 的一部分。

## Fixtures

[`fixtures/`](fixtures/) 是不限程式語言的測試案例（合法的流程、不合法的流程與預期的問題，以及照腳本執行的案例）。它們包含在套件裡，此格式的其他實作可以用來做契約測試。請從 `node_modules/yuuka-flow/fixtures/` 以檔案方式讀取，不能用 `yuuka-flow/fixtures/...` import。

## 開發

```sh
npm install
npm test        # 型別檢查 + Vitest
npm run build   # 輸出到 dist/
```

## 授權

[MIT](LICENSE)
