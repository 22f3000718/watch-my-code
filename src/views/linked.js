import { fmt, isRef, same } from '../values.js'
import { mountSvg, size, refTags, tagText, nodeLabel, fitViewBox, placeholder } from './util.js'

const isNode = o => o && o.type === 'obj' && 'next' in o.attrs
const GX = 110
const GY = 90
const W = 64
const H = 34

function layout(step) {
  const objs = step.objects
  const nodes = Object.keys(objs).filter(r => isNode(objs[r]))
  if (!nodes.length) return null
  const nextOf = r => {
    const v = objs[r].attrs.next
    return isRef(v) && isNode(objs[v.ref]) ? v.ref : null
  }
  const pointed = new Set(nodes.map(nextOf).filter(Boolean))
  const tags = refTags(step)
  const starts = nodes.filter(r => !pointed.has(r))
  starts.sort((a, b) => (tags.has(b) ? 1 : 0) - (tags.has(a) ? 1 : 0) || Number(a.slice(1)) - Number(b.slice(1)))
  const rest = nodes.filter(r => pointed.has(r))
  const pos = new Map()
  const edges = []
  let row = 0
  for (const s of [...starts, ...rest]) {
    if (pos.has(s)) continue
    let col = 0
    let r = s
    while (r && !pos.has(r)) {
      pos.set(r, { x: col * GX, y: row * GY })
      const n = nextOf(r)
      if (n) edges.push({ from: r, to: n })
      else edges.push({ from: r, to: null })
      r = n
      col++
    }
    row++
  }
  return { pos, edges }
}

export function createLinked(el, rec) {
  const layouts = rec.steps.map(layout)
  const b = { x0: -10, y0: -40, x1: W + 60, y1: H + 10 }
  for (const l of layouts) if (l) for (const p of l.pos.values()) {
    b.x1 = Math.max(b.x1, p.x + W + 60)
    b.y1 = Math.max(b.y1, p.y + H + 10)
  }

  function render(i) {
    const step = rec.steps[i]
    const L = layouts[i]
    if (!L) {
      placeholder(el, 'No linked list nodes yet')
      return
    }
    const svg = mountSvg(el)
    fitViewBox(svg, b)
    const { w, h } = size(el)
    svg.attr('width', w).attr('height', h)
    const prev = i > 0 ? rec.steps[i - 1] : null
    const tags = refTags(step)
    const eg = svg.append('g')
    const ng = svg.append('g')

    for (const e of L.edges) {
      const a = L.pos.get(e.from)
      const sx = a.x + W - 10
      const sy = a.y + H / 2
      if (!e.to) {
        eg.append('text').attr('class', 'none-label').attr('x', a.x + W + 14).attr('y', sy + 4).text('None')
        continue
      }
      const c = L.pos.get(e.to)
      const back = c.x <= a.x
      const d = back
        ? `M${sx},${sy} C${sx + 30},${sy + 50} ${c.x - 30},${c.y + H + 50} ${c.x + W / 2},${c.y + H}`
        : c.y === a.y
          ? `M${sx},${sy} L${c.x - 2},${c.y + H / 2}`
          : `M${sx},${sy} C${sx + 40},${sy} ${c.x - 40},${c.y + H / 2} ${c.x - 2},${c.y + H / 2}`
      eg.append('path').attr('class', 'link').attr('d', d).attr('marker-end', 'url(#arrow)')
    }

    for (const [ref, p] of L.pos) {
      const o = step.objects[ref]
      const po = prev && prev.objects[ref]
      const tl = tags.get(ref)
      const g = ng.append('g').attr('transform', `translate(${p.x},${p.y})`)
        .attr('class', 'lnode' + (i > 0 && (!po || !same(po, o)) ? ' changed' : '') + (tl && tl.some(x => x.top) ? ' hot' : ''))
      g.append('rect').attr('width', W).attr('height', H).attr('rx', 6)
      g.append('line').attr('class', 'sep').attr('x1', W - 20).attr('x2', W - 20).attr('y2', H)
      g.append('text').attr('class', 'node-val').attr('x', (W - 20) / 2).attr('y', H / 2 + 5).text(fmt(nodeLabel(o), step.objects, 0, 6))
      g.append('circle').attr('class', 'dot').attr('cx', W - 10).attr('cy', H / 2).attr('r', 3.5)
      if (tl) g.append('text').attr('class', 'tag').attr('x', W / 2).attr('y', -10).text(tagText(tl))
    }
  }
  return { render }
}
