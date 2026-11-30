# Watch My Code

Paste Python, press Run, and watch your own code execute one line at a time,
including the moment it goes wrong. Runs entirely in the browser. No server, no AI.

## Run locally

```bash
npm install
npm run dev
```

`npm run dev` and `npm run build` copy Pyodide from `node_modules` into `public/pyodide`,
so the site has no CDN dependency.

## Test

```bash
npm test
```

Runs the tracer against the examples with local CPython, then checks detection, captions and checks in Node.

## Deploy

Vercel picks up `vercel.json`: build `npm run build`, output `dist`.

## How it works

- `src/runner/tracer.py` runs the code under `sys.settrace` inside Pyodide (in a Web Worker).
  Each step is "this line just ran, here is the state after it". Stops after 5000 steps.
- `src/detect.js` picks a view: bars, tree, linked list, graph, grid, or boxes.
- `src/captions.js` describes each step in plain words by diffing it against the previous one.
- `src/checks.js` reports pass/fail, finds where a stuck loop starts repeating, and for sorts,
  the first step where a value was lost.

## Recording format

```json
{
  "steps": [{
    "line": 7, "event": "line", "fn": "bubble_sort",
    "vars": { "arr": { "ref": "#1" }, "j": 0 },
    "stack": [{ "fn": "<module>", "line": 13, "vars": {} }, { "fn": "bubble_sort", "line": 7, "vars": {} }],
    "objects": { "#1": { "type": "list", "items": [2, 2, 9, 1, 7, 3] } },
    "out": 0
  }],
  "output": "",
  "error": null
}
```

Objects are typed (`list`, `tuple`, `set`, `dict`, `obj`) and references are `{ "ref": "#n" }`, so a
string like `"#1"` is never confused with a pointer. Ids come from Python `id()` and stay stable for the whole run.
`event` is `line`, `call`, `return` or `exception`.
