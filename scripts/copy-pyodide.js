import { cpSync, mkdirSync, existsSync } from 'node:fs'

const src = 'node_modules/pyodide'
const dest = 'public/pyodide'
const files = ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']

mkdirSync(dest, { recursive: true })
for (const f of files) {
  if (!existsSync(`${src}/${f}`)) throw new Error(`missing ${src}/${f}, run npm install`)
  cpSync(`${src}/${f}`, `${dest}/${f}`)
}
console.log(`copied pyodide to ${dest}`)
