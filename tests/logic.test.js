import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { detect } from '../src/detect.js'
import { caption } from '../src/captions.js'
import { runChecks } from '../src/checks.js'

const trace = (path) => {
  const code = readFileSync(path, 'utf8')
  const json = execFileSync('python3', ['-c', 'import sys;sys.path.insert(0,"src/runner");import tracer;print(tracer.run(sys.stdin.read()))'], { input: code, maxBuffer: 1 << 28 })
  return { rec: JSON.parse(json), code }
}

let failed = 0
const check = (cond, msg) => { console.log((cond ? 'ok   ' : 'FAIL ') + msg); if (!cond) failed++ }

for (const [file, kind] of [['examples/bubble_sort.py', 'bars'], ['examples/binary_search.py', 'boxes'], ['examples/bfs.py', 'graph']]) {
  const { rec, code } = trace(file)
  const opts = detect(rec)
  check(opts[0].kind === kind, `${file}: view ${opts[0].kind}`)
  const lines = code.split('\n')
  const caps = rec.steps.slice(0, 400).map((_, i) => caption(rec, i, lines))
  const checks = runChecks(rec, code, opts)
  console.log('   ', checks.map(c => `${c.ok ? 'PASS' : 'FAIL'} ${c.title}: ${c.detail}`).join('\n    '))
  if (process.env.V) caps.slice(0, 40).forEach((c, i) => console.log(i, c.line, c.text, '|', c.notes.join(' / ')))
  console.log('    last:', JSON.stringify(caption(rec, rec.steps.length - 1, lines).notes))
}

const { rec } = trace('/dev/stdin' === '' ? '' : 'tests/fixtures/index_error.py')
const c = caption(rec, rec.steps.length - 1, readFileSync('tests/fixtures/index_error.py', 'utf8').split('\n'))
check(c.notes.some(n => n.includes('asked for index 6')), 'IndexError explained: ' + c.notes.join(' / '))
process.exit(failed ? 1 : 0)
