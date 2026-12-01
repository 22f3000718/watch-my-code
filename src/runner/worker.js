import tracerSrc from './tracer.py?raw'
import hunterSrc from './hunter.py?raw'

const indexURL = new URL(import.meta.env.BASE_URL + 'pyodide/', self.location.origin).href
let runFn = null
let huntFn = null

const ready = (async () => {
  const { loadPyodide } = await import(/* @vite-ignore */ indexURL + 'pyodide.mjs')
  const py = await loadPyodide({ indexURL })
  const ns = py.globals.get('dict')()
  py.runPython(tracerSrc, { globals: ns })
  py.runPython(hunterSrc, { globals: ns })
  runFn = ns.get('run')
  huntFn = ns.get('hunt_json')
  self.postMessage({ type: 'ready' })
})().catch(err => {
  self.postMessage({ type: 'fatal', message: String(err && err.message || err) })
})

self.onmessage = async e => {
  const { type, id, code, stdin, forceKind } = e.data
  await ready
  if (type === 'hunt') {
    if (!huntFn) return
    try {
      const huntJson = huntFn(code, forceKind || null)
      self.postMessage({ type: 'hunt-result', id, huntJson })
    } catch (err) {
      self.postMessage({ type: 'hunt-crash', id, message: String(err && err.message || err) })
    }
    return
  }
  if (!runFn) return
  try {
    const json = runFn(code, stdin || '')
    self.postMessage({ type: 'result', id, json })
  } catch (err) {
    self.postMessage({ type: 'crash', id, message: String(err && err.message || err) })
  }
}
