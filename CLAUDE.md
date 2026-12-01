# Watch My Code

A browser tool that runs the user's Python step by step and animates what their own code does,
including the moment it goes wrong. No AI at runtime. Fully static site.

## Rules
- Stop programs after 5000 steps
- Every object gets an id (from Python id()) so arrows link correctly
- Minimal comments, no verbose docstrings, no em dashes
- Plain JavaScript, no React

## Commands
- `npm run dev` starts Vite at http://localhost:5173 (also copies Pyodide into public/pyodide)
- `npm test` runs the tracer on the examples with local python3, then checks detection, captions and checks in Node
- `npm run build` builds the static site into dist/ (deploy target: Vercel, see vercel.json)

Run `npm test` and `npm run build` after every change.

## How it fits together
- `src/runner/tracer.py` runs code under sys.settrace inside Pyodide (Web Worker in `src/runner/worker.js`).
  A step means "this line just ran, here is the state after it". Bare `except:` handlers get a guard so they
  cannot swallow the 5000-step stop.
- Recording: `{ steps, output, error }`. Each step has `line`, `event` (line/call/return/exception), `fn`,
  `vars`, `stack`, `objects`, `out`. Objects are typed (`list`, `tuple`, `set`, `dict`, `obj`), references are `{ "ref": "#n" }`.
- `src/detect.js` picks the view, in this priority: bars (list of numbers changed in place), tree (.left/.right),
  linked list (.next), graph (dict of lists), grid (list of lists), boxes (everything else).
- `src/captions.js` describes each step by diffing it with the previous one. `src/checks.js` does pass/fail,
  stuck-loop detection and the sorting invariant.
- `src/views/*.js` each export `create*(el, rec, opt, ctx)` returning `{ render(i, dur) }`. Views keep their
  DOM between steps and animate with d3 keyed joins; `dur` follows the playback speed.
- `src/main.js` wires the editor, player, views, the "Your code" draft (localStorage) and the share link.

## Examples
`examples/*.py` each contain a real bug: bubble sort loses values, binary search gets stuck, BFS visits a node twice.
Keep the bugs.

## Edge-Case Hunter
After a normal run, test the user's main function on many small inputs,
find the smallest one that breaks it, and offer to animate that run.

- Supported kinds: "sort" (f(list) sorts it, returned or in place) and
  "search" (f(sorted_list, target) returns an index or -1/None/False)
- Right answers: sort -> sorted(input); search -> any i with arr[i] == target,
  or "not found" if target is absent
- Failures: wrong result, exception, or exceeding the step limit (infinite loop)
- Inputs: fixed edge cases first, then seeded random lists, length 0 to 8,
  values -5 to 5. Same code must always give the same result.
- Budget: about 300 inputs or 2 seconds, whichever comes first
- Logic lives in src/runner/hunter.py (pure Python, testable with pytest)
- The user's code is never edited. Failing inputs are run by calling the
  function directly.