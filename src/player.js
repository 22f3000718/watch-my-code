const SPEEDS = [1, 2, 4, 8, 16, 40]

export function createPlayer(root, { onStep }) {
  root.innerHTML = `
    <div class="pl-buttons">
      <button class="icon" data-act="first" title="First step (Home)">⏮</button>
      <button class="icon" data-act="prev" title="Back one step (←)">◀</button>
      <button class="icon play" data-act="play" title="Play / pause (Space)">▶</button>
      <button class="icon" data-act="next" title="Forward one step (→)">▶|</button>
      <button class="icon" data-act="last" title="Last step (End)">⏭</button>
    </div>
    <div class="pl-track">
      <input type="range" min="0" max="0" value="0" aria-label="Step">
      <div class="pl-marks"></div>
    </div>
    <span class="pl-count">0 / 0</span>
    <label class="pl-speed">Speed
      <select>${SPEEDS.map(s => `<option value="${s}"${s === 4 ? ' selected' : ''}>${s}/s</option>`).join('')}</select>
    </label>`
  const slider = root.querySelector('input')
  const count = root.querySelector('.pl-count')
  const playBtn = root.querySelector('[data-act=play]')
  const marksEl = root.querySelector('.pl-marks')
  const speedSel = root.querySelector('select')
  const st = { n: 0, i: 0, playing: false, timer: null }

  const interval = () => 1000 / Number(speedSel.value)

  function go(i, opts = {}) {
    if (!st.n) return
    i = Math.max(0, Math.min(st.n - 1, i))
    const jump = Math.abs(i - st.i) > 1
    st.i = i
    slider.value = i
    count.textContent = `${i + 1} / ${st.n}`
    onStep(i, { dur: opts.dur ?? (jump ? 0 : Math.min(320, interval() * 0.8)) })
  }

  function tick() {
    if (st.i >= st.n - 1) return pause()
    go(st.i + 1)
    st.timer = setTimeout(tick, interval())
  }

  function play() {
    if (!st.n) return
    if (st.i >= st.n - 1) go(0)
    st.playing = true
    playBtn.textContent = '❚❚'
    playBtn.classList.add('on')
    clearTimeout(st.timer)
    st.timer = setTimeout(tick, interval())
  }

  function pause() {
    st.playing = false
    playBtn.textContent = '▶'
    playBtn.classList.remove('on')
    clearTimeout(st.timer)
  }

  root.addEventListener('click', e => {
    const act = e.target.closest('button')?.dataset.act
    if (!act) return
    if (act === 'play') return st.playing ? pause() : play()
    pause()
    if (act === 'first') go(0)
    if (act === 'prev') go(st.i - 1)
    if (act === 'next') go(st.i + 1)
    if (act === 'last') go(st.n - 1)
  })
  slider.addEventListener('input', () => {
    pause()
    go(Number(slider.value), { dur: 0 })
  })

  return {
    load(n, marks = []) {
      pause()
      st.n = n
      st.i = 0
      slider.max = Math.max(0, n - 1)
      slider.value = 0
      slider.disabled = !n
      count.textContent = n ? `1 / ${n}` : '0 / 0'
      marksEl.innerHTML = ''
      for (const m of marks) {
        if (m.step == null || n < 2) continue
        const d = document.createElement('button')
        d.className = 'pl-mark ' + (m.kind || 'bad')
        d.style.left = `calc(${(m.step / (n - 1)) * 100}% + ${8 - (m.step / (n - 1)) * 16}px)`
        d.title = m.title
        d.addEventListener('click', () => {
          pause()
          go(m.step)
        })
        marksEl.appendChild(d)
      }
    },
    go,
    play,
    pause,
    toggle: () => (st.playing ? pause() : play()),
    get index() {
      return st.i
    },
    get playing() {
      return st.playing
    },
  }
}
