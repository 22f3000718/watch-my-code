import { fmt, isRef, isNum } from './values.js'
import { explainError } from './captions.js'

function signature(step) {
  return JSON.stringify([step.line, step.stack.map(f => [f.fn, f.vars]), step.objects])
}

function findRepeat(rec) {
  const seen = new Map()
  for (let i = 0; i < rec.steps.length; i++) {
    const sig = signature(rec.steps[i])
    if (seen.has(sig)) return [seen.get(sig), i]
    seen.set(sig, i)
  }
  return null
}

function counts(arr) {
  const m = new Map()
  for (const v of arr) m.set(v, (m.get(v) || 0) + 1)
  return m
}

function multisetDiff(a, b) {
  const ca = counts(a)
  const cb = counts(b)
  const lost = [...ca].filter(([v, n]) => (cb.get(v) || 0) < n).map(([v]) => v)
  const extra = [...cb].filter(([v, n]) => (ca.get(v) || 0) < n).map(([v]) => v)
  return { lost, extra }
}

function finishCheck(rec, lines) {
  const err = rec.error
  if (!err) return { ok: true, title: 'Ran to the end', detail: 'No errors.', step: rec.steps.length - 1 }
  if (err.type === 'StepLimit') {
    const rep = findRepeat(rec)
    let detail = 'Stopped after 5000 steps. The program is probably stuck in a loop.'
    let step = rec.steps.length - 1
    if (rep) {
      const [a, b] = rep
      const s = rec.steps[a]
      const vars = Object.entries(s.vars).filter(([, v]) => !isRef(v)).map(([n, v]) => `${n} = ${fmt(v, s.objects)}`).slice(0, 4)
      detail = `Step ${a + 1} and step ${b + 1} are exactly the same (line ${s.line}${vars.length ? ', ' + vars.join(', ') : ''}). Nothing changes between them, so the loop can never end.`
      step = a
    }
    return { ok: false, title: 'Stuck in a loop', detail, step }
  }
  if (err.type === 'SyntaxError' || err.type === 'IndentationError') {
    return { ok: false, title: `${err.type} on line ${err.line}`, detail: err.msg, step: null, line: err.line }
  }
  const last = rec.steps.length - 1
  const title = err.type === 'AssertionError' ? `assert failed on line ${err.line}` : `${err.type} on line ${err.line}`
  const explain = last >= 0 ? explainError(rec, rec.steps[last], lines[err.line - 1] || '') : []
  const detail = err.type === 'AssertionError' ? explain.join(' ') : [`${err.type}: ${err.msg}.`, ...explain].join(' ')
  return { ok: false, title, detail, step: last >= 0 ? last : null }
}

function sortChecks(rec, ref, name) {
  const seq = []
  rec.steps.forEach((s, i) => {
    const o = s.objects[ref]
    if (o && o.items && o.items.every(isNum)) seq.push([i, o.items])
  })
  if (seq.length < 2) return []
  const [, first] = seq[0]
  const out = []
  let broken = null
  for (const [i, items] of seq) {
    if (items.length !== first.length) continue
    const d = multisetDiff(first, items)
    if (d.lost.length || d.extra.length) {
      broken = { i, ...d }
      break
    }
  }
  if (broken) {
    const s = rec.steps[broken.i]
    const parts = []
    if (broken.lost.length) parts.push(`${broken.lost.join(', ')} disappeared`)
    if (broken.extra.length) parts.push(`${broken.extra.join(', ')} now appears ${broken.extra.length === 1 ? 'twice' : 'too often'}`)
    const badValues = [...new Set([...broken.lost, ...broken.extra])]
    out.push({ ok: false, title: `${name} lost values while sorting`, detail: `At line ${s.line}: ${parts.join(' and ')}. A sort should only move values around.`, step: broken.i, ref, badValues })
  } else {
    out.push({ ok: true, title: `${name} keeps the same values`, detail: 'Values only moved, none were lost or copied.', step: null })
  }
  const [li, last] = seq[seq.length - 1]
  const want = [...first].sort((a, b) => a - b)
  const ok = last.length === want.length && last.every((v, k) => v === want[k])
  let bad = -1
  for (let k = 1; k < last.length; k++) if (last[k - 1] > last[k]) { bad = k; break }
  out.push({
    ok,
    title: ok ? `${name} ends sorted` : `${name} ends wrong`,
    detail: ok
      ? `[${last.join(', ')}]`
      : `Ends as [${last.join(', ')}], expected [${want.join(', ')}].` + (bad > 0 ? ` First problem at index ${bad}: ${last[bad - 1]} > ${last[bad]}.` : ''),
    step: li,
  })
  return out
}

export function runChecks(rec, source, options) {
  const lines = source.split('\n')
  const out = [finishCheck(rec, lines)]
  const bars = options.find(o => o.kind === 'bars')
  if (bars && /sort/i.test(source)) out.push(...sortChecks(rec, bars.ref, bars.name))
  return out
}
