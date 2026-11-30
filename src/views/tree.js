import * as d3 from 'd3'
import { fmt, isRef, same } from '../values.js'
import { mountSvg, size, refTags, tagText, nodeLabel, fitViewBox, placeholder } from './util.js'

const isNode = o => o && o.type === 'obj' && ('left' in o.attrs || 'right' in o.attrs)
const DX = 56
const DY = 72

function layout(step) {
  const objs = step.objects
  const nodes = Object.keys(objs).filter(r => isNode(objs[r]))
  if (!nodes.length) return null
  const child = new Set()
  for (const r of nodes) for (const k of ['left', 'right']) {
    const v = objs[r].attrs[k]
    if (isRef(v) && isNode(objs[v.ref])) child.add(v.ref)
  }
  const roots = nodes.filter(r => !child.has(r))
  const tags = refTags(step)
  roots.sort((a, b) => (tags.has(b) ? 1 : 0) - (tags.has(a) ? 1 : 0) || Number(a.slice(1)) - Number(b.slice(1)))
  const pos = new Map()
  const edges = []
  let offset = 0
  const seen = new Set()
  for (const r of roots) {
    const build = (ref, side) => {
      if (!ref || seen.has(ref)) return { ghost: true, side }
      seen.add(ref)
      const o = objs[ref]
      const kids = ['left', 'right'].map(k => {
        const v = o.attrs[k]
        return isRef(v) && isNode(objs[v.ref]) ? build(v.ref, k) : { ghost: true, side: k }
      })
      return { ref, side, children: kids.every(k => k.ghost) ? [] : kids }
    }
    const h = d3.hierarchy(build(r), d => d.children)
    d3.tree().nodeSize([DX, DY]).separation((a, b) => (a.parent === b.parent ? 1 : 1.3))(h)
    let minX = Infinity
    let maxX = -Infinity
    h.each(n => {
      minX = Math.min(minX, n.x)
      maxX = Math.max(maxX, n.x)
    })
    h.each(n => {
      if (n.data.ghost) return
      pos.set(n.data.ref, { x: n.x - minX + offset, y: n.depth * DY })
      if (n.parent) edges.push({ from: n.parent.data.ref, to: n.data.ref, side: n.data.side })
    })
    offset += maxX - minX + DX * 1.5
  }
  return { pos, edges }
}

export function createTree(el, rec) {
  const layouts = rec.steps.map(layout)
  const b = { x0: 0, y0: -30, x1: DX, y1: DY }
  for (const l of layouts) if (l) for (const p of l.pos.values()) {
    b.x0 = Math.min(b.x0, p.x - 30)
    b.x1 = Math.max(b.x1, p.x + 30)
    b.y1 = Math.max(b.y1, p.y + 30)
  }
  let svg = null

  function render(i, dur) {
    const step = rec.steps[i]
    const L = layouts[i]
    if (!L) {
      svg = null
      placeholder(el, 'No tree nodes yet')
      return
    }
    if (!svg || !el.contains(svg.node())) {
      svg = mountSvg(el)
      svg.append('g').attr('class', 'edges')
      svg.append('g').attr('class', 'nodes')
      fitViewBox(svg, b)
    }
    const { w, h } = size(el)
    svg.attr('width', w).attr('height', h)
    const prev = i > 0 ? rec.steps[i - 1] : null
    const tags = refTags(step)
    const t = svg.transition().duration(dur)
    const P = L.pos

    svg.select('.edges').selectAll('line').data(L.edges, d => d.to).join(
      enter => enter.append('line')
        .attr('x1', d => P.get(d.from).x).attr('y1', d => P.get(d.from).y)
        .attr('x2', d => P.get(d.from).x).attr('y2', d => P.get(d.from).y),
    )
      .attr('class', 'edge')
      .transition(t)
      .attr('x1', d => P.get(d.from).x).attr('y1', d => P.get(d.from).y)
      .attr('x2', d => P.get(d.to).x).attr('y2', d => P.get(d.to).y)

    const data = [...P].map(([ref, p]) => {
      const o = step.objects[ref]
      const po = prev && prev.objects[ref]
      const tl = tags.get(ref)
      return { ref, ...p, label: fmt(nodeLabel(o), step.objects, 0, 6), changed: !po || !same(po, o), tag: tagText(tl), hot: tl && tl.some(x => x.top) }
    })
    svg.select('.nodes').selectAll('g.tnode').data(data, d => d.ref).join(enter => {
      const g = enter.append('g').attr('class', 'tnode').attr('transform', d => `translate(${d.x},${d.y})`).style('opacity', 0)
      g.append('circle').attr('r', 20)
      g.append('text').attr('class', 'node-val').attr('dy', 5)
      g.append('text').attr('class', 'tag').attr('y', -28)
      return g
    })
      .classed('changed', d => d.changed && i > 0)
      .classed('hot', d => d.hot)
      .call(g => g.select('.node-val').text(d => d.label))
      .call(g => g.select('.tag').text(d => d.tag))
      .transition(t)
      .style('opacity', 1)
      .attr('transform', d => `translate(${d.x},${d.y})`)
  }
  return { render }
}
