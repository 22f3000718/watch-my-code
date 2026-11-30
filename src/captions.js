import { fmt, isRef, same, key } from './values.js'
import { subscripts, evalInt } from './expr.js'

const indent = s => (s.match(/^\s*/) || [''])[0].length

function frameAt(step, depth) {
  return step.stack[depth] || null
}

function nameFor(step, ref) {
  const top = step.stack[step.stack.length - 1].vars
  for (const [n, v] of Object.entries(top)) if (isRef(v) && v.ref === ref) return n
  for (let d = step.stack.length - 2; d >= 0; d--) {
    for (const [n, v] of Object.entries(step.stack[d].vars)) if (isRef(v) && v.ref === ref) return n
  }
  for (const [r, o] of Object.entries(step.objects)) {
    if (o.type !== 'obj') continue
    for (const [a, v] of Object.entries(o.attrs)) {
      if (isRef(v) && v.ref === ref) {
        const owner = nameFor0(step, r)
        if (owner) return `${owner}.${a}`
      }
    }
  }
  return null
}

function nameFor0(step, ref) {
  for (const fr of [...step.stack].reverse()) {
    for (const [n, v] of Object.entries(fr.vars)) if (isRef(v) && v.ref === ref) return n
  }
  return null
}

function diffSeq(name, a, b, ref, objs, notes) {
  const A = a.items
  const B = b.items
  const f = v => fmt(v, objs)
  const kind = b.type === 'set' ? 'set' : 'list'
  if (kind === 'set') {
    const as = new Set(A.map(key))
    const bs = new Set(B.map(key))
    const added = B.filter(x => !as.has(key(x)))
    const removed = A.filter(x => !bs.has(key(x)))
    added.forEach(x => notes.push(`Added ${f(x)} to ${name}`))
    removed.forEach(x => notes.push(`Removed ${f(x)} from ${name}`))
    return
  }
  if (A.length === B.length) {
    const ch = []
    for (let i = 0; i < A.length; i++) if (!same(A[i], B[i])) ch.push(i)
    if (ch.length === 2 && same(A[ch[0]], B[ch[1]]) && same(A[ch[1]], B[ch[0]])) {
      notes.push(`Swapped ${name}[${ch[0]}] and ${name}[${ch[1]}] (${f(A[ch[0]])} ↔ ${f(A[ch[1]])})`)
      return
    }
    ch.slice(0, 3).forEach(i => notes.push(`${name}[${i}] became ${f(B[i])} (was ${f(A[i])})`))
    if (ch.length > 3) notes.push(`…and ${ch.length - 3} more items of ${name} changed`)
    return
  }
  if (A.length === 1 && !B.length) {
    notes.push(`Took ${f(A[0])} out of ${name}, now empty`)
  } else if (B.length === A.length + 1 && same(A, B.slice(0, A.length))) {
    notes.push(`Added ${f(B[B.length - 1])} to the end of ${name}`)
  } else if (B.length === A.length + 1 && same(A, B.slice(1))) {
    notes.push(`Added ${f(B[0])} to the front of ${name}`)
  } else if (B.length === A.length - 1 && same(B, A.slice(0, B.length))) {
    notes.push(`Took ${f(A[A.length - 1])} off the end of ${name}`)
  } else if (B.length === A.length - 1 && same(B, A.slice(1))) {
    notes.push(`Took ${f(A[0])} off the front of ${name}`)
  } else {
    notes.push(`${name} is now ${f({ ref })}`)
  }
}

function diffObjects(prev, cur, notes) {
  for (const [ref, b] of Object.entries(cur.objects)) {
    const a = prev.objects[ref]
    if (!a || same(a, b)) continue
    const name = nameFor(cur, ref) || 'a ' + (b.cls || b.type)
    const f = v => fmt(v, cur.objects)
    if (b.type === 'list' || b.type === 'set') {
      diffSeq(name, a, b, ref, cur.objects, notes)
    } else if (b.type === 'dict') {
      const old = new Map(a.entries.map(([k, v]) => [key(k), v]))
      const now = new Set(b.entries.map(([k]) => key(k)))
      for (const [k, v] of b.entries) {
        if (!old.has(key(k))) notes.push(`${name}[${f(k)}] set to ${f(v)}`)
        else if (!same(old.get(key(k)), v)) notes.push(`${name}[${f(k)}] became ${f(v)} (was ${fmt(old.get(key(k)), prev.objects)})`)
      }
      for (const [k] of a.entries) if (!now.has(key(k))) notes.push(`Removed key ${fmt(k, prev.objects)} from ${name}`)
    } else if (b.type === 'obj') {
      for (const [k, v] of Object.entries(b.attrs)) {
        if (!(k in a.attrs)) notes.push(`${name}.${k} set to ${f(v)}`)
        else if (!same(a.attrs[k], v)) notes.push(`${name}.${k} became ${f(v)} (was ${fmt(a.attrs[k], prev.objects)})`)
      }
    }
  }
}

function diffVars(prev, cur, notes, loopLine) {
  const d = cur.stack.length - 1
  const pf = frameAt(prev, d)
  const cf = cur.stack[d]
  const before = pf && pf.fn === cf.fn ? pf.vars : {}
  const changed = []
  for (const [n, v] of Object.entries(cf.vars)) {
    if (!(n in before)) changed.push(`${n} = ${fmt(v, cur.objects)}`)
    else if (!same(before[n], v) && !(isRef(v) && isRef(before[n]))) changed.push(`${n} became ${fmt(v, cur.objects)} (was ${fmt(before[n], prev.objects)})`)
    else if (isRef(v) && isRef(before[n]) && v.ref !== before[n].ref) changed.push(`${n} now points to ${fmt(v, cur.objects)}`)
  }
  if (loopLine && changed.length) notes.push('Next round of the loop: ' + changed.join(', '))
  else notes.push(...changed)
  return changed.length
}

function nextSameFrame(rec, i) {
  const depth = rec.steps[i].stack.length
  for (let j = i + 1; j < rec.steps.length; j++) {
    const s = rec.steps[j]
    if (s.stack.length < depth) return null
    if (s.stack.length === depth) return s
  }
  return null
}

function branch(rec, i, lines) {
  const step = rec.steps[i]
  const text = lines[step.line - 1] || ''
  const m = text.match(/^\s*(if|elif|while)\s+(.*):\s*(#.*)?$/)
  if (!m) return null
  const next = nextSameFrame(rec, i)
  if (!next || next.event === 'exception') return null
  const base = indent(text)
  let inBody = next.line > step.line
  for (let l = step.line + 1; inBody && l <= next.line; l++) {
    const t = lines[l - 1] || ''
    if (t.trim() && !t.trim().startsWith('#') && indent(t) <= base) inBody = false
  }
  return `Checked ${m[2].trim()} → ${inBody ? 'True' : 'False'}`
}

export function explainError(rec, step, lineText) {
  const exc = step.exc || rec.error
  if (!exc) return []
  const out = []
  if (exc.type === 'IndexError') {
    for (const { name, expr } of subscripts(lineText)) {
      const top = step.stack[step.stack.length - 1].vars
      const v = name in top ? top[name] : step.stack[0].vars[name]
      const o = isRef(v) ? step.objects[v.ref] : null
      if (!o || !o.items) continue
      const n = o.len || o.items.length
      const idx = evalInt(expr, step)
      if (idx === null || (idx < n && idx >= -n)) continue
      const range = n ? `indexes 0 to ${n - 1}` : 'it is empty'
      out.push(`${name}[${expr.trim()}] asked for index ${idx}, but ${name} has ${n} item${n === 1 ? '' : 's'} (${range}).`)
      return out
    }
    out.push('The code asked for a position that is past the end of the list.')
  } else if (exc.type === 'KeyError') {
    out.push(`The key ${exc.msg} is not in the dictionary.`)
  } else if (exc.type === 'ZeroDivisionError') {
    out.push('The code divided by zero.')
  } else if (exc.type === 'NameError') {
    out.push('A name is used before it was given a value. Check the spelling.')
  } else if (exc.type === 'RecursionError') {
    out.push('The function kept calling itself and never reached a stopping case.')
  } else if (exc.type === 'AssertionError') {
    out.push('The assert on this line came out False' + (exc.msg ? `: ${exc.msg}` : '.'))
  } else if (/NoneType/.test(exc.msg)) {
    out.push('Something here is None. A variable you expected to hold a value holds None.')
  } else if (exc.type === 'StepLimit') {
    out.push('The program never finished. It is probably stuck in a loop.')
  }
  return out
}

export function caption(rec, i, lines) {
  const step = rec.steps[i]
  const prev = i > 0 ? rec.steps[i - 1] : null
  const text = (lines[step.line - 1] || '').trim()
  const notes = []
  let tone = 'normal'

  if (step.event === 'call') {
    const args = Object.entries(step.vars).map(([n, v]) => `${n}=${fmt(v, step.objects, 0, 30)}`)
    notes.push(`Called ${step.fn}(${args.join(', ')})`)
    return { line: step.line, text, notes, tone }
  }
  if (step.event === 'exception') {
    tone = 'bad'
    notes.push(`${step.exc.type}: ${step.exc.msg}`)
    notes.push(...explainError(rec, step, lines[step.line - 1] || ''))
    return { line: step.line, text, notes, tone }
  }

  const b = branch(rec, i, lines)
  if (b) notes.push(b)
  if (prev) {
    const isFor = /^for\s/.test(text)
    const n = diffVars(prev, step, notes, isFor)
    diffObjects(prev, step, notes)
    if (isFor && !n) {
      const next = nextSameFrame(rec, i)
      if (next && (next.line < step.line || indent(lines[next.line - 1] || '') <= indent(lines[step.line - 1]))) notes.push('Loop finished')
    }
    if (step.out > prev.out) {
      const printed = rec.output.slice(prev.out, step.out).replace(/\n$/, '')
      notes.push(`Printed ${printed.length > 60 ? printed.slice(0, 59) + '…' : printed}`)
    }
  }
  if (step.event === 'return') notes.push(`${step.fn} returned ${fmt(step.ret, step.objects)}`)
  if (!notes.length) {
    const d = text.match(/^(def|class)\s+(\w+)/)
    if (d) notes.push(`Defined ${d[1] === 'def' ? 'function' : 'class'} ${d[2]}`)
    else if (/^(import|from)\s/.test(text)) notes.push('Imported ' + text.replace(/^from\s+\S+\s+import\s+|^import\s+/, ''))
    else notes.push('Nothing changed')
  }
  if (i === rec.steps.length - 1 && rec.error && rec.error.type === 'StepLimit') {
    tone = 'bad'
    notes.unshift('Stopped after 5000 steps', ...explainError(rec, step, ''))
  } else if (i === rec.steps.length - 1 && !rec.error) {
    tone = 'done'
    notes.unshift('Program finished')
  }
  return { line: step.line, text, notes, tone }
}
