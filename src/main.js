import './style.css'
import { createEditor } from './editor.js'
import { createPlayer } from './player.js'
import { detect } from './detect.js'
import { caption } from './captions.js'
import { runChecks } from './checks.js'
import { fmt, isRef, same } from './values.js'
import { createBars } from './views/bars.js'
import { createTree } from './views/tree.js'
import { createLinked } from './views/linked.js'
import { createGraph } from './views/graph.js'
import { createGrid } from './views/grid.js'
import { createBoxes } from './views/boxes.js'
import { placeholder } from './views/util.js'

const VIEWS = { bars: createBars, tree: createTree, linked: createLinked, graph: createGraph, grid: createGrid, boxes: createBoxes }
const TIMEOUT_MS = 20000

const files = import.meta.glob('../examples/*.py', { query: '?raw', import: 'default', eager: true })
const examples = Object.entries(files).map(([path, code]) => ({ name: path.split('/').pop(), code }))
const $ = id => document.getElementById(id)
const el = {
  run: $('run'), share: $('share'), status: $('status'), examples: $('examples'), stdin: $('stdin'),
  output: $('output'), caption: $('caption'), view: $('view'), viewSelect: $('view-select'),
  vars: $('vars'), checks: $('checks'), stale: $('stale'), theme: $('theme'),
  huntBar: $('hunt-bar'), huntBack: $('hunt-back'), huntMode: $('hunt-mode'),
}

const THEME_KEY = 'theme'
function isDark() {
  const saved = localStorage.getItem(THEME_KEY)
  if (saved === 'dark' || saved === 'light') return saved === 'dark'
  return matchMedia('(prefers-color-scheme: dark)').matches
}
function applyTheme() {
  const saved = localStorage.getItem(THEME_KEY)
  if (saved === 'dark' || saved === 'light') document.documentElement.setAttribute('data-theme', saved)
  else document.documentElement.removeAttribute('data-theme')
  el.theme.textContent = isDark() ? '☀️' : '🌙'
}
el.theme.addEventListener('click', () => {
  localStorage.setItem(THEME_KEY, isDark() ? 'light' : 'dark')
  applyTheme()
})
applyTheme()

const state = {
  rec: null, lines: [], options: [], view: null, kind: null, checks: [], runId: 0, source: '',
  huntId: 0, huntResult: null, preview: false, badStep: null, watching: null,
}

function setStatus(text, cls) {
  el.status.textContent = text
  el.status.className = 'status ' + (cls || '')
}

function pyRepr(v) {
  if (v === null) return 'None'
  if (v === true) return 'True'
  if (v === false) return 'False'
  if (Array.isArray(v)) return '[' + v.map(pyRepr).join(', ') + ']'
  return String(v)
}

function watchStatus(w) {
  if (w.kind === 'sort') return `${pyRepr(w.shrunk[0])} became ${pyRepr(w.actual)}`
  return `${pyRepr(w.shrunk[0])}, target ${pyRepr(w.shrunk[1])} returned ${pyRepr(w.actual)}`
}

let worker = null
let pending = null
let huntPending = null

function startWorker() {
  worker = new Worker(new URL('./runner/worker.js', import.meta.url), { type: 'module' })
  el.run.disabled = true
  state.loading = true
  setStatus('Loading Python…', 'loading')
  worker.onmessage = e => {
    const m = e.data
    if (m.type === 'ready') {
      state.loading = false
      el.run.disabled = false
      setStatus('Ready', 'ok')
      if (state.autorun) {
        state.autorun = false
        run()
      }
    } else if (m.type === 'fatal') {
      setStatus('Python failed to load', 'bad')
      el.caption.innerHTML = `<div class="cap-notes"><div class="note bad">Could not start Python: ${escapeHtml(m.message)}</div></div>`
    } else if (m.type === 'hunt-result' || m.type === 'hunt-crash') {
      if (huntPending && m.id === huntPending.id) {
        const p = huntPending
        huntPending = null
        if (m.type === 'hunt-result') p.resolve(JSON.parse(m.huntJson))
        else p.reject(new Error(m.message))
      }
    } else if (pending && m.id === pending.id) {
      clearTimeout(pending.timer)
      const p = pending
      pending = null
      if (m.type === 'result') p.resolve(JSON.parse(m.json))
      else p.reject(new Error(m.message))
    }
  }
}

function execute(code, stdin) {
  return new Promise((resolve, reject) => {
    const id = ++state.runId
    const timer = setTimeout(() => {
      pending = null
      worker.terminate()
      startWorker()
      reject(new Error(`Your program ran for more than ${TIMEOUT_MS / 1000} seconds without reaching a new line. Python was restarted.`))
    }, TIMEOUT_MS)
    pending = { id, resolve, reject, timer }
    worker.postMessage({ id, code, stdin })
  })
}

function huntCode(code, forceKind) {
  return new Promise((resolve, reject) => {
    const id = ++state.huntId
    huntPending = { id, resolve, reject }
    worker.postMessage({ type: 'hunt', id, code, forceKind })
  })
}

function maybeHunt(code) {
  const mode = el.huntMode.value
  if (mode === 'off') return
  const forceKind = mode === 'sort' || mode === 'search' ? mode : null
  setStatus('Testing your code on 300 inputs…', 'loading')
  huntCode(code, forceKind)
    .then(result => {
      if (state.source !== code || state.preview) return
      state.huntResult = result
      renderChecks()
      updateRunStatus()
    })
    .catch(() => {
      if (state.source !== code || state.preview) return
      updateRunStatus()
    })
}

el.huntMode.addEventListener('change', () => {
  if (!state.rec || state.preview || state.rec.error) return
  if (el.huntMode.value === 'off') {
    state.huntResult = null
    renderChecks()
    return
  }
  maybeHunt(state.source)
})

const escapeHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

const DRAFT_KEY = 'watch-my-code:draft'
function loadDraft() {
  try {
    return localStorage.getItem(DRAFT_KEY) || ''
  } catch {
    return ''
  }
}
let draftTimer = null
function saveDraft(code) {
  state.draft = code
  clearTimeout(draftTimer)
  draftTimer = setTimeout(() => {
    try {
      localStorage.setItem(DRAFT_KEY, code)
    } catch {}
  }, 300)
}

addEventListener('pagehide', () => {
  clearTimeout(draftTimer)
  try {
    localStorage.setItem(DRAFT_KEY, state.draft || '')
  } catch {}
})

const shared = readHash()
state.draft = shared ?? loadDraft()
const startCode = shared ?? examples.find(e => e.name === 'sneaky_sort.py')?.code ?? ''
const editor = createEditor(document.getElementById('editor'), {
  doc: startCode,
  onRun: () => run(),
  onChange: byUser => {
    if (state.rec) el.stale.hidden = false
    if (!byUser) return
    el.examples.value = ''
    saveDraft(editor.get())
  },
})

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
let queued = null
function schedule(i, opts) {
  const first = !queued
  queued = { i, opts }
  if (first) requestAnimationFrame(() => {
    const q = queued
    queued = null
    show(q.i, q.opts)
  })
}

const player = createPlayer(document.getElementById('player'), { onStep: schedule })

for (const ex of examples) {
  const o = document.createElement('option')
  o.value = ex.name
  o.textContent = ex.name
  el.examples.appendChild(o)
}
const custom = document.createElement('option')
custom.value = ''
custom.textContent = 'Your code'
el.examples.prepend(custom)
el.examples.value = shared != null ? '' : examples.find(e => e.code === startCode)?.name || ''
el.examples.addEventListener('change', () => {
  const ex = examples.find(e => e.name === el.examples.value)
  if (ex) {
    editor.set(ex.code)
    run()
    return
  }
  player.pause()
  editor.set(state.draft || '')
  resetIdle()
  if (state.draft) run()
  else {
    state.autorun = false
    editor.view.focus()
  }
})

async function run() {
  if (el.run.disabled) {
    state.autorun = true
    return
  }
  await runCode(editor.get())
}

async function runCode(code, { preview = false } = {}) {
  el.run.disabled = true
  setStatus('Running…', 'loading')
  player.pause()
  let rec
  try {
    rec = await execute(code, el.stdin.value)
  } catch (err) {
    setStatus('Stopped', 'bad')
    clearRun(err.message)
    el.run.disabled = state.loading
    return
  }
  el.run.disabled = false
  el.stale.hidden = true
  load(code, rec, { preview })
}

function clearRecording() {
  state.rec = null
  state.view = null
  state.huntResult = null
  state.preview = false
  state.badStep = null
  state.watching = null
  el.huntBar.hidden = true
  player.load(0)
  editor.clear()
  el.stale.hidden = true
  el.viewSelect.innerHTML = ''
  el.viewSelect.disabled = true
  el.vars.innerHTML = ''
  el.output.innerHTML = ''
  el.checks.innerHTML = ''
}

function resetIdle() {
  clearRecording()
  placeholder(el.view, 'Press Run to watch your code.')
  el.caption.innerHTML = '<div class="cap-notes"><div class="note main">Press Run to watch your code, one line at a time.</div></div>'
  if (!state.loading) setStatus('Ready', 'ok')
}

function clearRun(message) {
  clearRecording()
  placeholder(el.view, 'No recording. Fix the problem and press Run again.')
  el.output.innerHTML = `<span class="err">${escapeHtml(message)}</span>`
  el.caption.innerHTML = `<div class="cap-notes"><div class="note main bad">${escapeHtml(message)}</div></div>`
  el.checks.innerHTML = `<div class="check fail"><span class="mark">✗</span><div><div class="check-title">Did not finish</div><div class="check-detail">${escapeHtml(message)}</div></div></div>`
}

function updateRunStatus() {
  const n = state.rec.steps.length
  const failed = state.checks.filter(c => !c.ok).length
  setStatus(`${n} step${n === 1 ? '' : 's'}${failed ? ` · ${failed} problem${failed > 1 ? 's' : ''}` : ''}`, failed ? 'bad' : 'ok')
}

function load(code, rec, { preview = false } = {}) {
  state.rec = rec
  state.source = code
  state.lines = code.split('\n')
  state.preview = preview
  state.huntResult = null
  el.huntBar.hidden = !preview
  state.options = detect(rec)
  state.checks = runChecks(rec, code, state.options)
  const bad = state.checks.find(c => c.badValues)
  state.badStep = bad ? { step: bad.step, ref: bad.ref, values: bad.badValues } : null
  const n = rec.steps.length
  if (!preview) state.watching = null
  updateRunStatus()
  if (preview && state.watching) setStatus(watchStatus(state.watching), 'bad')

  el.viewSelect.innerHTML = state.options.map((o, k) => `<option value="${k}">${escapeHtml(o.label)}${k === 0 ? ' (auto)' : ''}</option>`).join('')
  el.viewSelect.disabled = state.options.length < 2
  setView(0)
  renderChecks()

  const marks = state.checks.filter(c => !c.ok && c.step != null).map(c => ({ step: c.step, title: c.title }))
  player.load(n, marks)
  if (!preview && !rec.error) maybeHunt(code)
  if (!n) {
    showNoSteps()
    return
  }
  player.go(0, { dur: 0 })
  if (n > 1) player.play()
}

function setView(k) {
  const opt = state.options[k]
  state.kind = opt.kind
  el.view.innerHTML = ''
  el.view.dataset.kind = opt.kind
  state.view = VIEWS[opt.kind](el.view, state.rec, opt, { lines: state.lines, bad: state.badStep })
}

el.viewSelect.addEventListener('change', () => {
  setView(Number(el.viewSelect.value))
  if (state.rec?.steps.length) show(player.index, { dur: 0 })
})

function showNoSteps() {
  const err = state.rec.error
  placeholder(el.view, err ? 'The program did not start.' : 'Nothing to show. Write some code and press Run.')
  el.vars.innerHTML = ''
  el.output.innerHTML = escapeHtml(state.rec.output) + (err ? `<span class="err">${escapeHtml(`${err.type}: ${err.msg} (line ${err.line})`)}</span>` : '')
  if (err) {
    if (!state.preview) editor.mark(err.line, 'bad')
    el.caption.innerHTML = captionHtml({ line: err.line, text: (state.lines[err.line - 1] || '').trim(), notes: [`${err.type}: ${err.msg}`], tone: 'bad' })
  } else {
    if (!state.preview) editor.clear()
    el.caption.innerHTML = '<div class="cap-notes"><div class="note main">No lines ran. Write some code and press Run.</div></div>'
  }
}

function captionHtml(c) {
  const [first, ...rest] = c.notes
  return `<div class="cap-line ${c.tone}"><span class="cap-lnum">Line ${c.line}</span><code>${escapeHtml(c.text)}</code></div>
    <div class="cap-notes"><div class="note main ${c.tone}">${escapeHtml(first || '')}</div>${rest.map(n => `<div class="note">${escapeHtml(n)}</div>`).join('')}</div>`
}

function show(i, { dur = 250 } = {}) {
  const rec = state.rec
  if (!rec || !rec.steps.length) return
  if (reducedMotion.matches) dur = 0
  document.documentElement.style.setProperty('--dur', `${Math.round(dur)}ms`)
  const step = rec.steps[i]
  const cap = caption(rec, i, state.lines)
  if (!state.preview) editor.mark(step.line, cap.tone)
  el.caption.innerHTML = captionHtml(cap)
  state.view.render(i, dur)
  renderVars(i)
  let out = rec.output.slice(0, step.out)
  const last = i === rec.steps.length - 1
  if (last) out = rec.output
  el.output.innerHTML = escapeHtml(out) + (last && rec.error ? `<span class="err">${escapeHtml(rec.error.type)}: ${escapeHtml(rec.error.msg)} (line ${rec.error.line})</span>` : '')
  el.output.scrollTop = el.output.scrollHeight
  el.checks.querySelectorAll('.check').forEach(c => c.classList.toggle('here', Number(c.dataset.step) === i))
}

function renderVars(i) {
  const step = state.rec.steps[i]
  const prev = i > 0 ? state.rec.steps[i - 1] : null
  el.vars.innerHTML = step.stack.map((fr, fi) => {
    const pv = prev && prev.stack[fi] && prev.stack[fi].fn === fr.fn ? prev.stack[fi].vars : null
    const items = Object.entries(fr.vars).map(([n, v]) => {
      let changed = pv && (!(n in pv) || !same(pv[n], v))
      if (pv && isRef(v) && !changed) changed = !same(prev.objects[v.ref], step.objects[v.ref])
      return `<span class="var${changed ? ' changed' : ''}"><b>${escapeHtml(n)}</b> = ${escapeHtml(fmt(v, step.objects, 0, 48))}</span>`
    })
    const name = fr.fn === '<module>' ? 'Global' : fr.fn + '()'
    return `<div class="frame-row${fi === step.stack.length - 1 ? ' active' : ''}"><span class="fn">${escapeHtml(name)}</span>${items.join('') || '<span class="muted">no variables yet</span>'}</div>`
  }).join('')
}

function huntHtml() {
  const r = state.huntResult
  if (!r || r.status === 'unsure') return ''
  if (r.status === 'pass') {
    return `
    <div class="check hunt pass">
      <span class="mark">✓</span>
      <div><div class="check-title">Passed ${r.tested} inputs, including edge cases.</div></div>
    </div>`
  }
  return `
    <div class="check hunt fail">
      <span class="mark">✗</span>
      <div><div class="check-title">${escapeHtml(r.message)}</div>
      <button class="hunt-watch ghost-btn" type="button">Watch this input</button></div>
    </div>`
}

function renderChecks() {
  el.checks.innerHTML = huntHtml() + state.checks.map(c => `
    <div class="check ${c.ok ? 'pass' : 'fail'}${c.step != null ? ' link' : ''}" data-step="${c.step ?? ''}" tabindex="${c.step != null ? 0 : -1}">
      <span class="mark">${c.ok ? '✓' : '✗'}</span>
      <div><div class="check-title">${escapeHtml(c.title)}</div><div class="check-detail">${escapeHtml(c.detail)}</div>
      ${c.step != null && !c.ok ? `<div class="check-jump">Jump to step ${c.step + 1} →</div>` : ''}</div>
    </div>`).join('')
}

el.checks.addEventListener('click', e => {
  const watch = e.target.closest('.hunt-watch')
  if (watch && state.huntResult && state.huntResult.status === 'fail') {
    state.watching = state.huntResult
    runCode(state.huntResult.replay, { preview: true })
    return
  }
  const c = e.target.closest('.check.link')
  if (!c) return
  player.pause()
  player.go(Number(c.dataset.step))
})

el.huntBack.addEventListener('click', () => {
  el.huntBar.hidden = true
  runCode(editor.get())
})

el.run.addEventListener('click', () => run())

function readHash() {
  const m = location.hash.match(/^#code=(.+)$/)
  if (!m) return null
  try {
    const b = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'))
    return new TextDecoder().decode(Uint8Array.from(b, c => c.charCodeAt(0)))
  } catch {
    return null
  }
}

el.share.addEventListener('click', async () => {
  const bytes = new TextEncoder().encode(editor.get())
  const b64 = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  history.replaceState(null, '', '#code=' + b64)
  try {
    await navigator.clipboard.writeText(location.href)
    el.share.textContent = 'Link copied'
  } catch {
    el.share.textContent = 'Link in address bar'
  }
  setTimeout(() => (el.share.textContent = 'Share'), 1800)
})

document.addEventListener('keydown', e => {
  if (e.target instanceof Element && e.target.closest('.cm-editor, textarea, input, select')) return
  if (!state.rec) return
  const k = e.key
  if (k === ' ') player.toggle()
  else if (k === 'ArrowRight') (player.pause(), player.go(player.index + 1))
  else if (k === 'ArrowLeft') (player.pause(), player.go(player.index - 1))
  else if (k === 'Home') (player.pause(), player.go(0))
  else if (k === 'End') (player.pause(), player.go(Infinity))
  else return
  e.preventDefault()
})

let lastSize = ''
new ResizeObserver(entries => {
  const r = entries[0].contentRect
  const sz = `${Math.round(r.width)}x${Math.round(r.height)}`
  if (sz === lastSize) return
  lastSize = sz
  if (state.rec?.steps.length && state.view) state.view.render(player.index, 0)
}).observe(el.view)

el.caption.innerHTML = '<div class="cap-notes"><div class="note main">Press Run to watch your code, one line at a time.</div></div>'
state.autorun = true
startWorker()
