import * as d3 from 'd3'
import { fmt, isRef, isPrim, key } from '../values.js'
import { mountSvg, size, primTags, tagText, fitViewBox } from './util.js'

const R = 20
const CURRENT = /^(node|u|cur|curr|current|vertex|vert|at|here|pos)$/
const VISITED = /visit|seen|done|explored|closed|marked|discovered/i
const FRONTIER = /^(q|queue|frontier|stack|todo|open|fringe|pq|heap|to_visit|worklist)$/i

function adjacency(step, ref) {
  const o = step.objects[ref]
  if (!o || o.type !== 'dict') return null
  const out = []
  for (const [k, v] of o.entries) {
    const list = isRef(v) ? step.objects[v.ref] : null
    const nbs = []
    for (const it of (list && list.items) || []) {
      if (isPrim(it)) nbs.push({ to: it })
      else if (isRef(it)) {
        const t = step.objects[it.ref]
        if (t && t.type === 'tuple' && t.items.length) nbs.push({ to: t.items[0], w: t.items[1] })
      }
    }
    out.push({ k, nbs })
  }
  return out
}

const label = (v, n) => (typeof v === 'string' ? (v.length > n ? v.slice(0, n - 1) + '…' : v) : fmt(v, null, 0, n))

export function createGraph(el, rec, opt) {
  const ref = opt.ref
  const names = new Map()
  const edgeSet = new Map()
  for (const s of rec.steps) {
    const adj = adjacency(s, ref)
    if (!adj) continue
    for (const { k, nbs } of adj) {
      names.set(key(k), k)
      for (const { to, w } of nbs) {
        names.set(key(to), to)
        edgeSet.set(key(k) + '>' + key(to), { s: key(k), t: key(to), w })
      }
    }
  }
  const directed = [...edgeSet.values()].some(e => !edgeSet.has(e.t + '>' + e.s))
  const nodes = [...names].map(([id, v]) => ({ id, v }))
  const links = [...edgeSet.values()].filter(e => directed || e.s <= e.t).map(e => ({ source: e.s, target: e.t, w: e.w }))
  const sim = d3.forceSimulation(nodes)
    .force('link', d3.forceLink(links).id(d => d.id).distance(90))
    .force('charge', d3.forceManyBody().strength(-420))
    .force('center', d3.forceCenter(0, 0))
    .force('collide', d3.forceCollide(R * 1.8))
    .stop()
  for (let k = 0; k < 400; k++) sim.tick()
  const b = { x0: d3.min(nodes, d => d.x) - 40, x1: d3.max(nodes, d => d.x) + 40, y0: d3.min(nodes, d => d.y) - 40, y1: d3.max(nodes, d => d.y) + 40 }
  const keys = new Set(names.keys())

  function collections(step) {
    const out = []
    const seen = new Set()
    const graph = step.objects[ref]
    const inner = new Set(graph ? graph.entries.map(e => isRef(e[1]) && e[1].ref).filter(Boolean) : [])
    for (const [fi, fr] of step.stack.entries()) {
      if (fi !== 0 && fi !== step.stack.length - 1) continue
      for (const [name, v] of Object.entries(fr.vars)) {
        if (!isRef(v) || v.ref === ref || inner.has(v.ref) || seen.has(v.ref)) continue
        const o = step.objects[v.ref]
        if (!o) continue
        const its = o.type === 'dict' ? o.entries.map(e => e[0]) : o.items
        if (!its || !its.every(x => isPrim(x) && keys.has(key(x)))) continue
        seen.add(v.ref)
        const role = VISITED.test(name) || (o.type === 'set' && !FRONTIER.test(name)) ? 'visited' : FRONTIER.test(name) || o.cls === 'deque' ? 'frontier' : 'list'
        const values = o.type === 'dict' ? o.entries : null
        out.push({ name, role, items: its, values, type: o.type })
      }
    }
    return out
  }

  function render(i) {
    const step = rec.steps[i]
    el.innerHTML = ''
    const wrap = document.createElement('div')
    wrap.className = 'graph-wrap'
    const area = document.createElement('div')
    area.className = 'graph-area'
    const chips = document.createElement('div')
    chips.className = 'chips'
    wrap.append(area, chips)
    el.appendChild(wrap)

    const tags = primTags(step, keys)
    const cols = collections(step)
    renderChips(chips, cols)
    const svg = mountSvg(area)
    fitViewBox(svg, b)
    const { w, h } = size(area)
    svg.attr('width', w).attr('height', h)
    const visited = new Set()
    const frontier = new Set()
    let labels = null
    for (const c of cols) {
      if (c.role === 'visited') c.items.forEach(x => visited.add(key(x)))
      if (c.role === 'frontier') c.items.forEach(x => frontier.add(key(x)))
      if (c.values && !labels && c.values.every(e => isPrim(e[1]) && !keys.has(key(e[1])))) labels = c
    }
    let current = null
    for (const [k, list] of tags) if (list.some(t => t.top && CURRENT.test(t.name))) current = k
    if (!current) for (const [k, list] of tags) if (list.some(t => t.top)) { current = k; break }
    const hot = new Set([...tags].filter(([, l]) => l.some(t => t.top)).map(([k]) => k))

    const adj = adjacency(step, ref) || []
    const live = new Set()
    for (const { k, nbs } of adj) for (const { to } of nbs) live.add(key(k) + '>' + key(to))

    const eg = svg.append('g')
    for (const l of links) {
      const s = l.source
      const t = l.target
      const on = live.has(s.id + '>' + t.id) || (!directed && live.has(t.id + '>' + s.id))
      const isHot = current && ((s.id === current && hot.has(t.id)) || (t.id === current && hot.has(s.id)))
      const dx = t.x - s.x
      const dy = t.y - s.y
      const len = Math.hypot(dx, dy) || 1
      const ux = dx / len
      const uy = dy / len
      eg.append('line')
        .attr('class', 'gedge' + (on ? '' : ' gone') + (isHot ? ' hot' : ''))
        .attr('x1', s.x + ux * R).attr('y1', s.y + uy * R)
        .attr('x2', t.x - ux * (R + (directed ? 4 : 0))).attr('y2', t.y - uy * (R + (directed ? 4 : 0)))
        .attr('marker-end', directed ? (isHot ? 'url(#arrow-hot)' : 'url(#arrow)') : null)
      if (l.w !== undefined && isPrim(l.w)) {
        eg.append('text').attr('class', 'edge-w').attr('x', (s.x + t.x) / 2).attr('y', (s.y + t.y) / 2 - 4).text(fmt(l.w))
      }
    }

    const ng = svg.append('g')
    for (const n of nodes) {
      const cls = ['gnode']
      if (visited.has(n.id)) cls.push('visited')
      if (frontier.has(n.id)) cls.push('frontier')
      if (n.id === current) cls.push('current')
      const g = ng.append('g').attr('class', cls.join(' ')).attr('transform', `translate(${n.x},${n.y})`)
      g.append('circle').attr('r', R)
      g.append('text').attr('class', 'node-val').attr('dy', 5).text(label(n.v, 5))
      const tl = tags.get(n.id)
      if (tl) g.append('text').attr('class', 'tag').attr('y', -R - 8).text(tagText(tl))
      if (labels) {
        const e = labels.values.find(x => key(x[0]) === n.id)
        if (e) g.append('text').attr('class', 'node-sub').attr('y', R + 14).text(`${labels.name}=${fmt(e[1], null, 0, 8)}`)
      }
    }
  }

  function renderChips(chips, cols) {
    for (const c of cols) {
      const row = document.createElement('div')
      row.className = 'chip-row'
      const label = document.createElement('span')
      label.className = 'chip-name ' + c.role
      label.textContent = c.name
      row.appendChild(label)
      const counts = new Map()
      c.items.forEach(x => counts.set(key(x), (counts.get(key(x)) || 0) + 1))
      if (!c.items.length) {
        const e = document.createElement('span')
        e.className = 'chip-empty'
        e.textContent = 'empty'
        row.appendChild(e)
      }
      for (const x of c.items) {
        const chip = document.createElement('span')
        chip.className = 'chip' + (counts.get(key(x)) > 1 ? ' dup' : '')
        chip.textContent = label(x, 8)
        row.appendChild(chip)
      }
      chips.appendChild(row)
    }
  }
  return { render }
}
