import * as d3 from 'd3'
import { fmt, isRef, same, pointers } from '../values.js'
import { touchedIndexes } from '../expr.js'
import { mountSvg, CW } from './util.js'

const ROW = 24
const HEAD = 24
const PAD = 8
const MAX_CELLS = 40

const text = (v, objs) => (isRef(v) ? '' : fmt(v, objs, 0, 28))
const cellW = s => Math.max(32, s.length * CW + 14)

function frameBox(fr, objs) {
  const rows = Object.entries(fr.vars)
  const nameW = Math.max(40, ...rows.map(([n]) => n.length * CW + 16))
  const valW = Math.max(36, ...rows.map(([, v]) => (isRef(v) ? 28 : cellW(text(v, objs)))))
  const title = fr.fn === '<module>' ? 'Global' : fr.fn + '()'
  const w = Math.max(nameW + valW, title.length * CW + 20)
  return { rows, nameW, w, h: HEAD + Math.max(1, rows.length) * ROW, title }
}

function objBox(o, objs) {
  if (o.type === 'dict' || o.type === 'obj') {
    const rows = o.type === 'dict' ? o.entries : Object.entries(o.attrs)
    const kw = Math.max(36, ...rows.map(([k]) => cellW(o.type === 'dict' ? text(k, objs) || '•' : k)))
    const vw = Math.max(36, ...rows.map(([, v]) => (isRef(v) ? 28 : cellW(text(v, objs)))))
    const title = o.type === 'dict' ? o.cls || 'dict' : o.cls
    return { kind: 'table', rows, kw, w: Math.max(kw + vw, title.length * CW + 20), h: HEAD + Math.max(1, rows.length) * ROW, title }
  }
  const cells = o.items.slice(0, MAX_CELLS).map(v => ({ v, w: isRef(v) ? 28 : cellW(text(v, objs)) }))
  const w = Math.max(48, cells.reduce((a, c) => a + c.w, 0))
  const title = (o.cls || o.type) + (o.items.length ? '' : ' (empty)')
  return { kind: 'row', cells, w, h: HEAD + ROW + 14, title, more: (o.len || o.items.length) > MAX_CELLS }
}

export function createBoxes(el, rec, opt, ctx) {
  function render(i) {
    const step = rec.steps[i]
    const prev = i > 0 ? rec.steps[i - 1] : null
    const objs = step.objects
    const svg = mountSvg(el)
    const root = svg.append('g').attr('transform', 'translate(16,16)')
    const links = []
    const anchors = new Map()

    let fy = 0
    const frames = step.stack.map((fr, fi) => {
      const b = frameBox(fr, objs)
      const out = { fr, fi, b, x: 0, y: fy }
      fy += b.h + 14
      return out
    })
    const frameW = Math.max(120, ...frames.map(f => f.b.w))

    const depth = new Map()
    const order = []
    const queue = []
    for (const f of frames) for (const [, v] of f.b.rows) if (isRef(v) && objs[v.ref] && !depth.has(v.ref)) {
      depth.set(v.ref, 1)
      order.push(v.ref)
      queue.push(v.ref)
    }
    while (queue.length) {
      const r = queue.shift()
      const o = objs[r]
      const kids = o.type === 'dict' ? o.entries.flat() : o.type === 'obj' ? Object.values(o.attrs) : o.items
      for (const v of kids) if (isRef(v) && objs[v.ref] && !depth.has(v.ref)) {
        depth.set(v.ref, depth.get(r) + 1)
        order.push(v.ref)
        queue.push(v.ref)
      }
    }

    const cols = []
    for (const r of order) {
      const d = Math.min(depth.get(r), 6)
      ;(cols[d] = cols[d] || []).push(r)
    }
    const placed = new Map()
    let cx = frameW + 70
    const topVars = step.stack[step.stack.length - 1].vars
    const fnSrc = ctx.lines.join('\n')
    for (let d = 1; d < cols.length; d++) {
      if (!cols[d]) continue
      let cy = 0
      let colW = 0
      for (const r of cols[d]) {
        const b = objBox(objs[r], objs)
        const listName = Object.entries(topVars).find(([n, v]) => isRef(v) && v.ref === r && fnSrc.includes(n + '['))
        const extra = b.kind === 'row' && listName ? 58 : 0
        placed.set(r, { b, x: cx, y: cy, ptrs: !!listName })
        cy += b.h + extra + 18
        colW = Math.max(colW, b.w + 40)
      }
      cx += colW + 50
    }

    const fg = root.append('g')
    for (const f of frames) {
      const pf = prev && prev.stack[f.fi] && prev.stack[f.fi].fn === f.fr.fn ? prev.stack[f.fi].vars : null
      const g = fg.append('g').attr('transform', `translate(0,${f.y})`).attr('class', 'frame' + (f.fi === step.stack.length - 1 ? ' active' : ''))
      g.append('rect').attr('class', 'frame-box').attr('width', frameW).attr('height', f.b.h).attr('rx', 6)
      g.append('text').attr('class', 'frame-title').attr('x', PAD).attr('y', 16).text(f.b.title)
      f.b.rows.forEach(([name, v], k) => {
        const y = HEAD + k * ROW
        const changed = pf && !(name in pf) || (pf && !same(pf[name], v))
        const row = g.append('g').attr('transform', `translate(0,${y})`)
        if (changed) row.append('rect').attr('class', 'flash').attr('x', 2).attr('width', frameW - 4).attr('height', ROW - 2).attr('rx', 3)
        row.append('text').attr('class', 'var-name').attr('x', f.b.nameW - 8).attr('y', 16).attr('text-anchor', 'end').text(name)
        if (isRef(v)) {
          row.append('circle').attr('class', 'dot').attr('cx', f.b.nameW + 12).attr('cy', 11).attr('r', 4)
          links.push({ x: f.b.nameW + 12, y: f.y + y + 11, ref: v.ref, hot: f.fi === step.stack.length - 1 })
        } else {
          row.append('text').attr('class', 'var-val').attr('x', f.b.nameW + 4).attr('y', 16).text(text(v, objs))
        }
      })
    }

    const og = root.append('g')
    const err = step.event === 'exception'
    for (const [r, p] of placed) {
      const o = objs[r]
      const po = prev ? prev.objects[r] : null
      const g = og.append('g').attr('transform', `translate(${p.x},${p.y})`).attr('class', 'obj')
      anchors.set(r, { x: p.x, y: p.y + 12 })
      g.append('text').attr('class', 'obj-title').attr('x', 0).attr('y', 14).text(p.b.title)
      if (p.b.kind === 'table') {
        g.append('rect').attr('class', 'obj-box').attr('y', HEAD - 4).attr('width', p.b.w).attr('height', p.b.h - HEAD + 4).attr('rx', 5)
        p.b.rows.forEach(([k, v], idx) => {
          const y = HEAD + idx * ROW
          let old
          if (po && o.type === 'dict' && po.type === 'dict') old = po.entries.find(e => same(e[0], k))
          if (po && o.type === 'obj' && po.attrs) old = k in po.attrs ? [k, po.attrs[k]] : undefined
          const changed = po && (!old || !same(old[1], v))
          const row = g.append('g').attr('transform', `translate(0,${y})`)
          if (changed) row.append('rect').attr('class', 'flash').attr('x', 2).attr('width', p.b.w - 4).attr('height', ROW - 2).attr('rx', 3)
          if (idx) row.append('line').attr('class', 'sep').attr('x1', 0).attr('x2', p.b.w)
          row.append('line').attr('class', 'sep').attr('x1', p.b.kw).attr('x2', p.b.kw).attr('y2', ROW)
          const kt = o.type === 'dict' ? text(k, objs) : k
          row.append('text').attr('class', 'var-name').attr('x', 7).attr('y', 16).text(kt || '•')
          if (o.type === 'dict' && isRef(k)) links.push({ x: p.x + 14, y: p.y + y + 11, ref: k.ref })
          if (isRef(v)) {
            row.append('circle').attr('class', 'dot').attr('cx', p.b.kw + 14).attr('cy', 11).attr('r', 4)
            links.push({ x: p.x + p.b.kw + 14, y: p.y + y + 11, ref: v.ref })
          } else {
            row.append('text').attr('class', 'var-val').attr('x', p.b.kw + 7).attr('y', 16).text(text(v, objs))
          }
        })
      } else {
        const n = o.items.length
        const touched = p.ptrs ? touchedIndexes(ctx.lines[step.line - 1], step, r).map(t => (t.index < 0 ? t.index + n : t.index)) : []
        let x = 0
        const xs = []
        p.b.cells.forEach((c, idx) => {
          xs.push(x)
          const changed = po && po.items && !same(po.items[idx], c.v)
          const cell = g.append('g').attr('transform', `translate(${x},${HEAD})`)
          cell.append('rect')
            .attr('class', 'cell' + (changed ? ' changed' : '') + (touched.includes(idx) ? (err ? ' bad' : ' touched') : ''))
            .attr('width', c.w).attr('height', ROW + 2)
          if (o.type !== 'set') cell.append('text').attr('class', 'cell-idx').attr('x', c.w / 2).attr('y', ROW + 13).text(idx)
          if (isRef(c.v)) {
            cell.append('circle').attr('class', 'dot').attr('cx', c.w / 2).attr('cy', 13).attr('r', 4)
            links.push({ x: p.x + x + c.w / 2, y: p.y + HEAD + 13, ref: c.v.ref })
          } else {
            cell.append('text').attr('class', 'cell-val').attr('x', c.w / 2).attr('y', 17).text(text(c.v, objs))
          }
          x += c.w
        })
        if (p.b.more) g.append('text').attr('class', 'cell-idx').attr('x', x + 6).attr('y', HEAD + 17).text('…')
        const gw = 36
        xs.push(x)
        const bad = touched.filter(t => t >= n)
        if (bad.length) {
          const gg = g.append('g').attr('transform', `translate(${x + 4},${HEAD})`).attr('class', 'ghost' + (err ? ' bad' : ''))
          gg.append('rect').attr('width', gw).attr('height', ROW + 2)
          gg.append('text').attr('class', 'ghost-label').attr('x', gw / 2).attr('y', 17).text('?')
          gg.append('text').attr('class', 'cell-idx hot').attr('x', gw / 2).attr('y', ROW + 13).text(bad[0])
        }
        if (p.ptrs) {
          const ptrs = pointers(step, n).filter(q => q.index >= 0)
          const by = [...d3.group(ptrs, q => q.index)].sort((a, b) => a[0] - b[0])
          const rowEnd = []
          for (const [index, list] of by) {
            const px = index < n ? xs[index] + p.b.cells[index].w / 2 : x + 4 + gw / 2
            const label = list.map(q => q.name).join(', ')
            const half = (label.length * 7.2) / 2
            let r = 0
            while (rowEnd[r] !== undefined && rowEnd[r] > px - half - 4) r++
            rowEnd[r] = px + half
            const pg = g.append('g').attr('class', 'ptr').attr('transform', `translate(${px},${HEAD + ROW + 24})`)
            pg.append('path').attr('d', 'M0,-6 L5,2 L-5,2 z')
            if (r) pg.append('line').attr('class', 'ptr-stem').attr('y1', 2).attr('y2', 4 + r * 14)
            pg.append('text').attr('y', 15 + r * 14).text(label)
          }
        }
      }
    }

    const lg = root.insert('g', ':first-child').attr('class', 'links')
    for (const l of links) {
      const a = anchors.get(l.ref)
      if (!a) continue
      const tx = a.x
      const ty = a.y
      const sx = l.x
      const sy = l.y
      const dx = Math.max(40, Math.abs(tx - sx) / 2)
      lg.append('path')
        .attr('class', 'link' + (l.hot ? ' hot' : ''))
        .attr('d', tx > sx ? `M${sx},${sy} C${sx + dx},${sy} ${tx - dx},${ty} ${tx - 2},${ty}` : `M${sx},${sy} C${sx + 60},${sy - 60} ${tx - 60},${ty - 40} ${tx - 2},${ty}`)
        .attr('marker-end', l.hot ? 'url(#arrow-hot)' : 'url(#arrow)')
    }

    const bb = root.node().getBBox()
    const cw = bb.x + bb.width + 32
    const ch = bb.y + bb.height + 32
    const s = Math.max(1, Math.min(1.5, (el.clientWidth - 8) / cw, (el.clientHeight - 8) / ch))
    svg.attr('viewBox', `0 0 ${cw} ${ch}`).attr('width', cw * s).attr('height', ch * s)
  }
  return { render }
}
