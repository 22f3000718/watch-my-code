import * as d3 from 'd3'
import { isRef, key } from '../values.js'

export const CW = 7.8

export function mountSvg(el) {
  el.innerHTML = ''
  const svg = d3.select(el).append('svg').attr('class', 'view-svg')
  const defs = svg.append('defs')
  for (const [id, cls] of [['arrow', 'arrow-head'], ['arrow-hot', 'arrow-head hot']]) {
    defs.append('marker')
      .attr('id', id)
      .attr('viewBox', '0 0 10 10')
      .attr('refX', 9)
      .attr('refY', 5)
      .attr('markerWidth', 7)
      .attr('markerHeight', 7)
      .attr('orient', 'auto-start-reverse')
      .append('path')
      .attr('d', 'M0,0 L10,5 L0,10 z')
      .attr('class', cls)
  }
  return svg
}

export function size(el) {
  return { w: Math.max(el.clientWidth, 200), h: Math.max(el.clientHeight, 160) }
}

export function refTags(step) {
  const tags = new Map()
  const top = step.stack.length - 1
  step.stack.forEach((fr, fi) => {
    for (const [name, v] of Object.entries(fr.vars)) {
      if (!isRef(v)) continue
      if (!tags.has(v.ref)) tags.set(v.ref, [])
      const list = tags.get(v.ref)
      if (!list.some(t => t.name === name)) list.push({ name, top: fi === top })
    }
  })
  return tags
}

export function primTags(step, keys) {
  const tags = new Map()
  const top = step.stack.length - 1
  step.stack.forEach((fr, fi) => {
    if (fi !== top && fi !== 0) return
    for (const [name, v] of Object.entries(fr.vars)) {
      if (isRef(v) || v === null || typeof v === 'boolean') continue
      const k = key(v)
      if (!keys.has(k)) continue
      if (!tags.has(k)) tags.set(k, [])
      tags.get(k).push({ name, top: fi === top })
    }
  })
  return tags
}

export function tagText(list) {
  if (!list || !list.length) return ''
  const names = list.map(t => t.name)
  return names.length > 3 ? names.slice(0, 3).join(', ') + '…' : names.join(', ')
}

export function placeholder(el, text) {
  el.innerHTML = ''
  const d = document.createElement('div')
  d.className = 'view-empty'
  d.textContent = text
  el.appendChild(d)
}

export function fitViewBox(svg, b, pad = 24) {
  svg
    .attr('viewBox', `${b.x0 - pad} ${b.y0 - pad} ${b.x1 - b.x0 + pad * 2} ${b.y1 - b.y0 + pad * 2}`)
    .attr('preserveAspectRatio', 'xMidYMid meet')
}

export function nodeLabel(o) {
  if (!o || o.type !== 'obj') return '?'
  for (const k of ['val', 'value', 'key', 'data', 'item', 'v', 'name', 'label']) {
    if (k in o.attrs && !isRef(o.attrs[k])) return o.attrs[k]
  }
  for (const [k, v] of Object.entries(o.attrs)) {
    if (!['left', 'right', 'next', 'prev', 'parent'].includes(k) && !isRef(v)) return v
  }
  return ''
}
