import { EditorView, basicSetup } from 'codemirror'
import { python } from '@codemirror/lang-python'
import { StateEffect, Prec } from '@codemirror/state'
import { keymap, placeholder } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.operatorKeyword], color: 'var(--syn-kw)' },
  { tag: [t.string, t.special(t.string)], color: 'var(--syn-str)' },
  { tag: [t.number, t.bool, t.null], color: 'var(--syn-num)' },
  { tag: t.comment, color: 'var(--syn-com)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: 'var(--syn-fn)' },
  { tag: [t.className, t.definition(t.className)], color: 'var(--syn-cls)' },
  { tag: t.self, color: 'var(--syn-kw)' },
])

export function createEditor(parent, { doc, onChange, onRun }) {
  let programmatic = false
  const view = new EditorView({
    doc,
    parent,
    extensions: [
      basicSetup,
      python(),
      syntaxHighlighting(highlight),
      placeholder('Write or paste your Python here, then press Run'),
      Prec.highest(keymap.of([{ key: 'Mod-Enter', run: () => (onRun(), true) }])),
      EditorView.updateListener.of(u => u.docChanged && onChange(!programmatic)),
    ],
  })

  const bar = document.createElement('div')
  bar.className = 'cm-step-bar'
  bar.setAttribute('aria-hidden', 'true')
  view.scrollDOM.appendChild(bar)
  let current = null

  function place(animate) {
    if (!current || current.line > view.state.doc.lines) {
      bar.style.opacity = '0'
      return
    }
    const pos = view.state.doc.line(current.line).from
    view.requestMeasure({
      read: v => {
        const b = v.lineBlockAt(pos)
        return { top: v.documentTop - v.scrollDOM.getBoundingClientRect().top + v.scrollDOM.scrollTop + b.top, h: b.height }
      },
      write: m => {
        bar.className = 'cm-step-bar ' + current.kind + (animate ? '' : ' instant')
        bar.style.transform = `translateY(${m.top}px)`
        bar.style.height = m.h + 'px'
        bar.style.opacity = '1'
        if (!animate) requestAnimationFrame(() => bar.classList.remove('instant'))
      },
    })
  }

  const listener = EditorView.updateListener.of(u => {
    if (u.docChanged) {
      current = null
      place(false)
    } else if (u.geometryChanged && current) place(false)
  })
  view.dispatch({ effects: StateEffect.appendConfig.of(listener) })

  return {
    view,
    get: () => view.state.doc.toString(),
    set(text) {
      programmatic = true
      try {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
      } finally {
        programmatic = false
      }
    },
    mark(line, kind, scroll = true) {
      if (!line || line > view.state.doc.lines) return this.clear()
      const animate = !!current
      current = { line, kind: kind === 'bad' ? 'bad' : kind === 'done' ? 'done' : 'step' }
      if (scroll) view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.line(line).from, { y: 'nearest', yMargin: 40 }) })
      place(animate)
    },
    clear() {
      current = null
      place(false)
    },
  }
}
