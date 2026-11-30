import { deref, isRef } from './values.js'

function tokenize(s) {
  const re = /\s*(\d+|[A-Za-z_]\w*|\/\/|[-+*%()])/y
  const out = []
  let m
  re.lastIndex = 0
  while (re.lastIndex < s.length) {
    if (/^\s*$/.test(s.slice(re.lastIndex))) break
    if (!(m = re.exec(s))) return null
    out.push(m[1])
  }
  return out
}

export function evalInt(src, step) {
  const toks = tokenize(src)
  if (!toks || !toks.length) return null
  const vars = step.stack[step.stack.length - 1].vars
  const glob = step.stack[0].vars
  let pos = 0
  const peek = () => toks[pos]
  const look = name => (name in vars ? vars[name] : glob[name])

  function atom() {
    const t = toks[pos++]
    if (t === undefined) throw 0
    if (t === '(') {
      const v = sum()
      if (toks[pos++] !== ')') throw 0
      return v
    }
    if (t === '-') return -atom()
    if (/^\d+$/.test(t)) return Number(t)
    if (t === 'len' && peek() === '(') {
      pos++
      const name = toks[pos++]
      if (toks[pos++] !== ')') throw 0
      const o = deref(step, look(name))
      if (!o) throw 0
      return o.len || (o.type === 'dict' ? o.entries.length : o.items.length)
    }
    const v = look(t)
    if (typeof v !== 'number' || !Number.isInteger(v)) throw 0
    return v
  }
  function prod() {
    let v = atom()
    while (['*', '//', '%'].includes(peek())) {
      const op = toks[pos++]
      const r = atom()
      if (op === '*') v *= r
      else if (r === 0) throw 0
      else if (op === '//') v = Math.floor(v / r)
      else v = ((v % r) + r) % r
    }
    return v
  }
  function sum() {
    let v = prod()
    while (peek() === '+' || peek() === '-') {
      const op = toks[pos++]
      const r = prod()
      v = op === '+' ? v + r : v - r
    }
    return v
  }
  try {
    const v = sum()
    return pos === toks.length ? v : null
  } catch {
    return null
  }
}

export function subscripts(line) {
  const out = []
  const re = /([A-Za-z_]\w*)\s*\[/g
  let m
  while ((m = re.exec(line))) {
    let depth = 1
    let i = re.lastIndex
    const start = i
    while (i < line.length && depth) {
      if (line[i] === '[') depth++
      else if (line[i] === ']') depth--
      i++
    }
    if (depth) break
    out.push({ name: m[1], expr: line.slice(start, i - 1) })
  }
  return out
}

export function touchedIndexes(line, step, ref) {
  const vars = step.stack[step.stack.length - 1].vars
  const glob = step.stack[0].vars
  const hits = []
  for (const { name, expr } of subscripts(line || '')) {
    const v = name in vars ? vars[name] : glob[name]
    if (!isRef(v) || v.ref !== ref) continue
    const idx = evalInt(expr, step)
    if (idx !== null) hits.push({ index: idx, expr: `${name}[${expr.trim()}]` })
  }
  return hits
}
