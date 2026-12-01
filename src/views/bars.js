import * as d3 from 'd3'
import { fmt, pointers, same } from '../values.js'
import { touchedIndexes } from '../expr.js'
import { mountSvg, size, placeholder } from './util.js'

function matchTokens(prevItems, prevTok, items, next) {
  const tok = new Array(items.length).fill(null)
  const used = new Set()
  for (let i = 0; i < items.length; i++) {
    if (i < prevItems.length && same(prevItems[i], items[i])) {
      tok[i] = prevTok[i]
      used.add(i)
    }
  }
  for (let i = 0; i < items.length; i++) {
    if (tok[i] !== null) continue
    for (let p = 0; p < prevItems.length; p++) {
      if (!used.has(p) && same(prevItems[p], items[i])) {
        tok[i] = prevTok[p]
        used.add(p)
        break
      }
    }
    if (tok[i] === null) tok[i] = next()
  }
  return tok
}

export function createBars(el, rec, opt, ctx) {
  const ref = opt.ref
  let counter = 0
  const next = () => counter++
  const tokens = []
  let prevItems = null
  let prevTok = null
  let lo = 0
  let hi = 1
  let maxLen = 0
  for (const s of rec.steps) {
    const o = s.objects[ref]
    if (!o || !o.items) {
      tokens.push(null)
      continue
    }
    const nums = o.items.map(v => (typeof v === 'number' ? v : 0))
    const tok = prevItems ? matchTokens(prevItems, prevTok, nums, next) : nums.map(next)
    tokens.push(tok)
    prevItems = nums
    prevTok = tok
    for (const v of nums) {
      lo = Math.min(lo, v)
      hi = Math.max(hi, v)
    }
    maxLen = Math.max(maxLen, nums.length)
  }

  const lastKnown = []
  for (let i = 0, last = -1; i < tokens.length; i++) {
    if (tokens[i]) last = i
    lastKnown.push(last)
  }

  let svg = null
  let g = null

  function ensure() {
    if (svg && el.contains(svg.node())) return
    svg = mountSvg(el)
    g = svg.append('g')
    g.append('line').attr('class', 'baseline')
    g.append('g').attr('class', 'bars')
    g.append('g').attr('class', 'vals')
    g.append('g').attr('class', 'idx')
    g.append('g').attr('class', 'ptrs')
    g.append('g').attr('class', 'ghosts')
  }

  function render(i, dur) {
    const effective = tokens[i] ? i : lastKnown[i]
    if (effective === -1) {
      svg = null
      placeholder(el, `${opt.name} does not exist yet`)
      return
    }
    const step = rec.steps[effective]
    const o = step.objects[ref]
    ensure()
    const { w, h } = size(el)
    svg.attr('width', w).attr('height', h)
    const items = o.items.map(v => (typeof v === 'number' ? v : 0))
    const n = items.length
    const prev = effective > 0 ? rec.steps[effective - 1].objects[ref] : null
    const prevTok = effective > 0 ? tokens[effective - 1] : null

    const touched = touchedIndexes(ctx.lines[step.line - 1], step, ref)
      .map(t => ({ ...t, index: t.index < 0 ? t.index + n : t.index }))
    const outside = touched.filter(t => t.index >= n || t.index < 0)
    const inside = new Set(touched.filter(t => t.index >= 0 && t.index < n).map(t => t.index))
    const ptrs = pointers(step, n).filter(p => p.index >= 0)
    const slots = Math.max(maxLen, n + (outside.length || ptrs.some(p => p.index === n) ? 1 : 0))
    const iIndex = ptrs.find(p => p.name === 'i')?.index
    const jIndex = ptrs.find(p => p.name === 'j')?.index
    const badHere = ctx.bad && ctx.bad.ref === ref && ctx.bad.step === effective ? new Set(ctx.bad.values) : null

    const m = { top: 28, bottom: 34 + 16 * Math.min(3, ptrs.length + 1), left: 16, right: 16 }
    const x = d3.scaleBand().domain(d3.range(slots)).range([m.left, w - m.right]).paddingInner(0.18).paddingOuter(0.1)
    const y = d3.scaleLinear().domain([lo, hi]).nice().range([h - m.bottom, m.top])
    const y0 = y(0)
    const bw = Math.min(x.bandwidth(), 90)
    const off = (x.bandwidth() - bw) / 2

    g.select('.baseline').attr('x1', m.left).attr('x2', w - m.right).attr('y1', y0).attr('y2', y0)

    const tok = tokens[effective]
    const prevVal = new Map()
    if (prevTok && prev && prev.items) prevTok.forEach((t, k) => prevVal.set(t, prev.items[k]))
    const data = items.map((v, k) => ({
      id: tok[k],
      v,
      k,
      moved: prevTok && prevTok.indexOf(tok[k]) !== -1 && prevTok.indexOf(tok[k]) !== k,
      fresh: prevTok && !prevVal.has(tok[k]),
      touched: inside.has(k),
      ptr: k === iIndex ? 'i' : k === jIndex ? 'j' : null,
      bad: badHere ? badHere.has(v) : false,
    }))
    const err = step.event === 'exception'
    const t = svg.transition().duration(dur).ease(d3.easeCubicOut)

    g.select('.bars').selectAll('rect').data(data, d => d.id).join(
      enter => enter.append('rect')
        .attr('x', d => x(d.k) + off)
        .attr('width', bw)
        .attr('y', y0)
        .attr('height', 0)
        .attr('rx', 3),
      update => update,
      exit => exit.classed('lost', true).transition(t).attr('y', y0).attr('height', 0).style('opacity', 0).remove(),
    )
      .attr('class', d => 'bar' + (d.fresh ? ' changed' : '') + (d.moved ? ' moved' : '') + (d.touched ? (err ? ' bad' : ' touched') : '') + (d.bad ? ' bad' : '') + (d.ptr ? ' ptr-' + d.ptr : ''))
      .transition(t)
      .attr('x', d => x(d.k) + off)
      .attr('width', bw)
      .attr('y', d => Math.min(y(d.v), y0))
      .attr('height', d => Math.abs(y(d.v) - y0))

    g.select('.vals').selectAll('text').data(data, d => d.id).join(
      enter => enter.append('text').attr('x', d => x(d.k) + x.bandwidth() / 2).attr('y', y0 - 4).style('opacity', 0),
      update => update,
      exit => exit.remove(),
    )
      .attr('class', 'bar-val')
      .text(d => fmt(d.v))
      .transition(t)
      .style('opacity', 1)
      .attr('x', d => x(d.k) + x.bandwidth() / 2)
      .attr('y', d => (d.v >= 0 ? y(d.v) - 6 : y(d.v) + 14))

    const idxY = h - m.bottom + 16
    g.select('.idx').selectAll('text').data(d3.range(n)).join('text')
      .attr('class', k => 'idx-label' + (inside.has(k) ? ' hot' : ''))
      .attr('x', k => x(k) + x.bandwidth() / 2)
      .attr('y', idxY)
      .text(k => k)

    const byIndex = d3.group(ptrs, p => p.index)
    const ptrData = [...byIndex].map(([index, list]) => ({ index, names: list.map(p => p.name).join(', ') }))
    g.select('.ptrs').selectAll('g.ptr').data(ptrData, d => d.names).join(
      enter => {
        const gg = enter.append('g').attr('class', 'ptr')
        gg.append('path').attr('d', 'M0,-6 L5,2 L-5,2 z')
        gg.append('text').attr('y', 16)
        gg.attr('transform', d => `translate(${x(d.index) + x.bandwidth() / 2},${idxY + 12})`)
        return gg
      },
      update => update,
      exit => exit.remove(),
    )
      .call(sel => sel.select('text').text(d => d.names))
      .transition(t)
      .attr('transform', d => `translate(${x(d.index) + x.bandwidth() / 2},${idxY + 12})`)

    const ghosts = outside.filter(o2 => o2.index >= n).slice(0, 1).map(o2 => ({ ...o2, slot: n }))
    const gs = g.select('.ghosts').selectAll('g').data(ghosts, d => d.index).join(enter => {
      const gg = enter.append('g')
      gg.append('rect')
      gg.append('text').attr('class', 'ghost-label')
      gg.append('text').attr('class', 'idx-label hot')
      return gg
    })
    gs.attr('class', 'ghost' + (err ? ' bad' : ''))
    gs.select('rect')
      .attr('x', d => x(d.slot) + off)
      .attr('width', bw)
      .attr('y', m.top)
      .attr('height', y0 - m.top)
      .attr('rx', 3)
    gs.select('.ghost-label')
      .attr('x', d => x(d.slot) + x.bandwidth() / 2)
      .attr('y', (m.top + y0) / 2)
      .text('?')
    gs.select('.idx-label')
      .attr('x', d => x(d.slot) + x.bandwidth() / 2)
      .attr('y', idxY)
      .text(d => d.index)
  }

  return { render }
}
