import { fmt, isRef, same, key } from '../values.js'
import { mountSvg, size, placeholder } from './util.js'

const PAIRS = [['r', 'c'], ['row', 'col'], ['i', 'j'], ['y', 'x'], ['nr', 'nc'], ['ni', 'nj']]
const VISITED = /visit|seen|done|explored|closed|path/i

function cellsOf(step, ref) {
  const o = step.objects[ref]
  if (!o || o.type !== 'list') return null
  return o.items.map(r => {
    const row = isRef(r) ? step.objects[r.ref] : null
    return row && row.items ? row.items : []
  })
}

function coordList(step, o) {
  const its = o.type === 'dict' ? o.entries.map(e => e[0]) : o.items
  if (!its || !its.length) return null
  const out = []
  for (const it of its) {
    const t = isRef(it) ? step.objects[it.ref] : null
    if (!t || t.type !== 'tuple' || t.items.length !== 2 || !t.items.every(Number.isInteger)) return null
    out.push(t.items)
  }
  return out
}

export function createGrid(el, rec, opt) {
  const values = new Set()
  for (const s of rec.steps) {
    const g = cellsOf(s, opt.ref)
    if (g) for (const row of g) for (const v of row) if (values.size < 12) values.add(key(v))
  }
  const categorical = values.size <= 8
  const palette = [...values]

  function render(i) {
    const step = rec.steps[i]
    const grid = cellsOf(step, opt.ref)
    if (!grid) {
      placeholder(el, `${opt.name} does not exist yet`)
      return
    }
    const prev = i > 0 ? cellsOf(rec.steps[i - 1], opt.ref) : null
    const rows = grid.length
    const cols = Math.max(...grid.map(r => r.length))
    const { w, h } = size(el)
    const cs = Math.max(12, Math.min(56, (w - 40) / cols, (h - 50) / rows))
    const ox = (w - cs * cols) / 2
    const oy = Math.max(24, (h - cs * rows) / 2)
    const svg = mountSvg(el)
    svg.attr('width', w).attr('height', h)

    const top = step.stack[step.stack.length - 1].vars
    const marks = new Map()
    const mark = (r, c, name) => {
      const k = r + ',' + c
      if (!marks.has(k)) marks.set(k, [])
      marks.get(k).push(name)
    }
    for (const [a, b] of PAIRS) {
      if (Number.isInteger(top[a]) && Number.isInteger(top[b])) mark(top[a], top[b], `${a},${b}`)
    }
    const tint = new Set()
    for (const [name, v] of Object.entries(top)) {
      if (!isRef(v)) continue
      const o = step.objects[v.ref]
      if (!o) continue
      if (o.type === 'tuple' && o.items.length === 2 && o.items.every(Number.isInteger)) mark(o.items[0], o.items[1], name)
      else if (VISITED.test(name)) {
        const list = coordList(step, o)
        if (list) list.forEach(([r, c]) => tint.add(r + ',' + c))
      }
    }

    const nums = grid.flat().filter(v => typeof v === 'number')
    const lo = Math.min(...nums, 0)
    const hi = Math.max(...nums, 1)
    const g = svg.append('g').attr('transform', `translate(${ox},${oy})`)
    const showText = cs >= 18
    grid.forEach((row, r) => {
      row.forEach((v, c) => {
        const changed = prev && prev[r] && !same(prev[r][c], v)
        const cls = ['gcell']
        if (categorical) cls.push('c' + (palette.indexOf(key(v)) % 8))
        if (changed) cls.push('changed')
        if (tint.has(r + ',' + c)) cls.push('visited')
        const cell = g.append('g').attr('transform', `translate(${c * cs},${r * cs})`)
        const rect = cell.append('rect').attr('class', cls.join(' ')).attr('width', cs - 2).attr('height', cs - 2).attr('rx', 3)
        if (!categorical && typeof v === 'number') rect.style('fill-opacity', 0.15 + 0.75 * ((v - lo) / (hi - lo || 1)))
        if (showText) cell.append('text').attr('class', 'gcell-val').attr('x', (cs - 2) / 2).attr('y', (cs - 2) / 2 + 4).text(fmt(v, null, 0, 4))
      })
    })
    for (const [k, names] of marks) {
      const [r, c] = k.split(',').map(Number)
      const inside = r >= 0 && r < rows && c >= 0 && c < (grid[r] || []).length
      if (!inside) {
        g.append('text').attr('class', 'grid-note bad').attr('x', 0).attr('y', -8).text(`${names.join(', ')} = (${r}, ${c}) is outside the grid`)
        continue
      }
      g.append('rect').attr('class', 'gmark').attr('x', c * cs - 2).attr('y', r * cs - 2).attr('width', cs + 2).attr('height', cs + 2).attr('rx', 4)
      g.append('text').attr('class', 'tag').attr('x', c * cs + cs / 2).attr('y', r * cs - 6).text(names.join(' '))
    }
    for (let r = 0; r < rows; r++) g.append('text').attr('class', 'idx-label').attr('x', -10).attr('y', r * cs + cs / 2 + 3).text(r)
    for (let c = 0; c < cols; c++) g.append('text').attr('class', 'idx-label').attr('x', c * cs + cs / 2 - 1).attr('y', rows * cs + 14).text(c)
  }
  return { render }
}
