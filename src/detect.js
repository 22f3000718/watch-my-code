import { isRef, isPrim, isNum, allVars, same } from './values.js'

const isTreeNode = o => o && o.type === 'obj' && ('left' in o.attrs || 'right' in o.attrs)
const isListNode = o => o && o.type === 'obj' && 'next' in o.attrs

function seqItems(o) {
  return o && (o.type === 'list' || o.type === 'tuple' || o.type === 'set') ? o.items : null
}

function isAdjacency(o, objects) {
  if (!o || o.type !== 'dict' || o.entries.length < 2) return false
  const keys = new Set(o.entries.map(e => JSON.stringify(e[0])))
  let linked = 0
  for (const [k, v] of o.entries) {
    if (!isPrim(k)) return false
    const its = seqItems(isRef(v) ? objects[v.ref] : null)
    if (!its) return false
    for (const it of its) {
      let target = it
      if (isRef(it)) {
        const t = objects[it.ref]
        if (!t || t.type !== 'tuple' || !t.items.length || !isPrim(t.items[0])) return false
        target = t.items[0]
      } else if (!isPrim(it)) return false
      if (keys.has(JSON.stringify(target))) linked++
    }
  }
  return linked > 0
}

function isGrid(o, objects) {
  if (!o || o.type !== 'list' || o.items.length < 2) return false
  let width = -1
  for (const row of o.items) {
    if (!isRef(row)) return false
    const r = objects[row.ref]
    if (!r || r.type !== 'list' || r.items.length < 2 || !r.items.every(isPrim)) return false
    if (width === -1) width = r.items.length
    if (r.items.length !== width) return false
  }
  return true
}

const isNumList = o => o && o.type === 'list' && !o.cls && o.items.length >= 2 && o.items.every(isNum)

export function detect(rec) {
  const found = { tree: false, linked: false, graph: null, bars: null }
  const grids = new Map()
  const lastSeen = {}
  const changes = {}
  const names = {}

  rec.steps.forEach(step => {
    const objs = step.objects
    for (const o of Object.values(objs)) {
      if (isTreeNode(o)) found.tree = true
      if (isListNode(o)) found.linked = true
    }
    for (const { name, value } of allVars(step)) {
      if (!isRef(value)) continue
      const o = objs[value.ref]
      const r = value.ref
      if (!names[r]) names[r] = name
      if (!found.graph && isAdjacency(o, objs)) found.graph = { ref: r, name }
      if (isGrid(o, objs)) {
        const snap = JSON.stringify(o.items.map(row => objs[row.ref].items))
        const g = grids.get(r) || { ref: r, name, changes: 0, last: snap }
        if (g.last !== snap) g.changes++
        g.last = snap
        grids.set(r, g)
      }
      if (isNumList(o)) {
        if (lastSeen[r] && !same(lastSeen[r], o.items) && lastSeen[r].length === o.items.length) {
          changes[r] = (changes[r] || 0) + 1
        }
        lastSeen[r] = o.items
      }
    }
  })

  let best = null
  for (const [r, n] of Object.entries(changes)) if (!best || n > changes[best]) best = r
  if (best) found.bars = { ref: best, name: names[best] }

  const options = []
  if (found.bars) options.push({ kind: 'bars', label: `Bars: ${found.bars.name}`, ...found.bars })
  if (found.tree) options.push({ kind: 'tree', label: 'Tree' })
  if (found.linked) options.push({ kind: 'linked', label: 'Linked list' })
  if (found.graph) options.push({ kind: 'graph', label: `Graph: ${found.graph.name}`, ...found.graph })
  const sortedGrids = [...grids.values()].sort((a, b) => b.changes - a.changes)
  for (const g of sortedGrids) options.push({ kind: 'grid', label: `Grid: ${g.name}`, ref: g.ref, name: g.name })
  options.push({ kind: 'boxes', label: 'Boxes' })
  return options
}
