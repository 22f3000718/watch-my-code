import tracerSrc from './tracer.py?raw'

const indexURL = new URL(import.meta.env.BASE_URL + 'pyodide/', self.location.origin).href
let runFn = null

const ready = (async () => {
  const { loadPyodide } = await import(/* @vite-ignore */ indexURL + 'pyodide.mjs')
  const py = await loadPyodide({ indexURL })
  const ns = py.globals.get('dict')()
  py.runPython(tracerSrc, { globals: ns })
  runFn = ns.get('run')
  self.postMessage({ type: 'ready' })
})().catch(err => {
  self.postMessage({ type: 'fatal', message: String(err && err.message || err) })
})

self.onmessage = async e => {
  const { id, code, stdin } = e.data
  await ready
  if (!runFn) return
  try {
    const json = runFn(code, stdin || '')
    self.postMessage({ type: 'result', id, json })
  } catch (err) {
    self.postMessage({ type: 'crash', id, message: String(err && err.message || err) })
  }
}
