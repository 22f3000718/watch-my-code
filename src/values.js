export const isRef = v => v !== null && typeof v === 'object' && 'ref' in v
export const isRepr = v => v !== null && typeof v === 'object' && 'repr' in v
export const isPrim = v => v === null || typeof v !== 'object'
export const isNum = v => typeof v === 'number'

export function deref(step, v) {
  return isRef(v) ? step.objects[v.ref] || null : null
}

export function items(o) {
  if (!o) return []
  if (o.type === 'dict') return o.entries.map(e => e[0])
  return o.items || []
}

function quote(s) {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'"
  return q + s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n') + q
}

export function fmt(v, objects, depth = 0, max = 60) {
  const s = fmtInner(v, objects, depth, new Set())
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

function fmtInner(v, objects, depth, seen) {
  if (v === null) return 'None'
  if (v === true) return 'True'
  if (v === false) return 'False'
  if (typeof v === 'string') return quote(v)
  if (typeof v === 'number') return String(v)
  if (isRepr(v)) return v.repr
  if (!isRef(v)) return String(v)
  const o = objects && objects[v.ref]
  if (!o) return '…'
  if (depth > 2 || seen.has(v.ref)) return o.type === 'obj' ? o.cls + '(…)' : '[…]'
  seen = new Set(seen).add(v.ref)
  const f = x => fmtInner(x, objects, depth + 1, seen)
  const more = o.len ? ', …' : ''
  if (o.type === 'list') {
    const body = '[' + o.items.map(f).join(', ') + more + ']'
    return o.cls ? `${o.cls}(${body})` : body
  }
  if (o.type === 'tuple') return '(' + o.items.map(f).join(', ') + (o.items.length === 1 ? ',' : '') + more + ')'
  if (o.type === 'set') return o.items.length ? '{' + o.items.map(f).join(', ') + more + '}' : 'set()'
  if (o.type === 'dict') return '{' + o.entries.map(([k, x]) => f(k) + ': ' + f(x)).join(', ') + more + '}'
  if (o.type === 'obj') {
    const a = Object.entries(o.attrs)
    if (a.length === 1) return `${o.cls}(${f(a[0][1])})`
    return `${o.cls}(${a.map(([k, x]) => k + '=' + f(x)).join(', ')})`
  }
  return '?'
}

export function key(v) {
  return typeof v === 'string' ? 's:' + v : JSON.stringify(v)
}

export function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function topVars(step) {
  return step.stack[step.stack.length - 1].vars
}

export function allVars(step) {
  const out = []
  step.stack.forEach((fr, fi) => {
    for (const [name, value] of Object.entries(fr.vars)) out.push({ name, value, frame: fi, top: fi === step.stack.length - 1 })
  })
  return out
}

const POINTER = /^(i|j|k|l|r|p|q|lo|hi|low|high|mid|middle|left|right|start|end|stop|idx|index|pos|ptr|cur|curr|pivot|min_?i(dx)?|max_?i(dx)?|smallest|largest|[a-z]+_(i|idx|index|pos))$/

export function pointers(step, length) {
  const out = []
  for (const [name, v] of Object.entries(topVars(step))) {
    if (typeof v !== 'number' || !Number.isInteger(v)) continue
    if (!POINTER.test(name)) continue
    if (v < -1 || v > length) continue
    out.push({ name, index: v })
  }
  return out
}
