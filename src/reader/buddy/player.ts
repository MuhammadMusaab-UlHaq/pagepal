import { exitWait, FADE_MS, IdleSchedule, intention, readingTime, type Clip, type Signals } from './timing.ts'

const LOAD_TIMEOUT_MS = 5000
const IDLE_POLL_MS = 1000
const PRELOAD_MS = 3000

export function mountBuddy(stage: HTMLElement, steam: HTMLVideoElement) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let idle = new IdleSchedule()
  const layers = new Map<Clip, HTMLVideoElement>()
  let current: Clip = 'cat'
  let front: HTMLVideoElement | undefined
  let signals: Signals | undefined
  let intent: Clip = 'cat'
  let activeMs = 0
  let last = performance.now()
  let disposed = false
  let visible = true
  let resumeTarget: Clip | null = null
  let queued: Clip | null = null
  let startTimer = 0
  let loadTimer = 0
  let cleanupTimer = 0
  let token = 0
  const running = () => !disposed && visible && !document.hidden && !reduced.matches

  function prepare(id: Clip) {
    const cached = layers.get(id)
    if (cached) return cached
    const v = document.createElement('video')
    v.dataset.clip = id
    v.muted = true
    v.playsInline = true
    v.preload = 'auto'
    v.loop = id === 'cat' || id === 'speaking'
    v.src = '/buddy/' + (id === 'speaking' ? 'talk' : id) + '.webm'
    v.onended = () => {
      if (v !== front || !v.ended || !running()) return
      if (queued) {
        if (!loadTimer) begin(queued, token)
      }
      else if (!['sleep', 'finish', 'thinking', 'listening'].includes(id)) request('cat', true)
    }
    stage.append(v)
    layers.set(id, v)
    return v
  }

  function release(v: HTMLVideoElement) {
    v.onended = v.onplaying = v.onerror = null
    v.pause()
    v.removeAttribute('src')
    v.load()
    v.remove()
  }

  function prune() {
    for (const [id, v] of layers) {
      if (v === front || id === queued || id === 'cat') continue
      release(v)
      layers.delete(id)
    }
  }

  function cancel() {
    token++
    clearTimeout(startTimer)
    clearTimeout(loadTimer)
    loadTimer = 0
    if (queued) {
      const back = layers.get(queued)
      if (back && back !== front) {
        back.onplaying = back.onerror = null
        back.pause()
      }
    }
    queued = null
    delete stage.dataset.queued
  }

  function begin(id: Clip, serial: number) {
    if (serial !== token || queued !== id || !running()) return
    clearTimeout(startTimer)
    const v = prepare(id)
    if (id === 'cat' && front) {
      const target = readingTime(current, front.currentTime)
      if (Math.abs(target - v.currentTime) > .02) v.currentTime = target
    }
    function fail() {
      if (serial !== token) return
      cancel()
      prune()
      if (id !== 'cat' && current !== 'cat') request('cat', true)
    }
    v.onerror = fail
    loadTimer = window.setTimeout(fail, LOAD_TIMEOUT_MS)
    v.onplaying = () => {
      v.onplaying = null
      // A loaded video may still have no composited frame. Keep the outgoing layer visible.
      v.requestVideoFrameCallback(() => {
        if (serial !== token || !running() || queued !== id) return
        clearTimeout(loadTimer)
        loadTimer = 0
        v.onerror = null
        const outgoing = front
        front = v
        current = id
        queued = null
        delete stage.dataset.queued
        if (outgoing) {
          outgoing.pause()
          outgoing.style.opacity = '0'
        } else v.style.transition = 'none'
        v.style.opacity = '1'
        stage.dataset.pose = id
        if (!outgoing) {
          void v.offsetWidth
          v.style.transition = ''
        }
        clearTimeout(cleanupTimer)
        cleanupTimer = window.setTimeout(() => {
          prune()
          if (!running() || queued || id === 'cat') return
          prepare('cat').currentTime = readingTime(id, v.duration || 0)
          if (id === 'thinking') prepare('speaking')
          if (id === 'listening') prepare('thinking')
        }, FADE_MS + 40)
        if (id === 'cat') idle.reset(activeMs)
      })
    }
    void v.play().catch(fail)
  }

  function request(id: Clip, immediate = false, leadMs = 0) {
    cancel()
    if (!running() || (front && current === id)) return
    queued = id
    stage.dataset.queued = id
    const v = prepare(id)
    if (id !== 'cat') v.currentTime = 0
    const serial = token
    const delay = !front || immediate ? 0 : exitWait(current, front.currentTime + leadMs / 1000, id)
    startTimer = window.setTimeout(() => begin(id, serial), leadMs + delay)
  }

  function sync() {
    last = performance.now()
    if (!running()) {
      if (queued) resumeTarget = queued === intent ? queued : 'cat'
      cancel()
      steam.pause()
      front?.pause()
      prune()
      return
    }
    void steam.play().catch(() => {})
    if (front && !front.ended) void front.play().catch(() => {})
    if (!queued && (!front || resumeTarget)) request(resumeTarget ?? intent, true)
    resumeTarget = null
  }

  function update(next: Signals) {
    const previous = signals
    if (previous && (Object.keys(next) as (keyof Signals)[]).every(k => previous[k] === next[k])) return
    signals = next
    if (previous?.status === 'ended' && next.status === 'running') {
      activeMs = 0
      idle = new IdleSchedule()
      idle.reset(0)
    }
    const desired = intention(next, previous)
    if (desired === intent && (queued || front) && previous?.offerId === next.offerId) return
    intent = desired
    if (!running()) resumeTarget = desired
    request(desired)
  }

  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    sync()
  })
  observer.observe(stage)
  document.addEventListener('visibilitychange', sync)
  reduced.addEventListener('change', sync)
  steam.defaultPlaybackRate = steam.playbackRate = .8
  stage.style.setProperty('--blend', FADE_MS + 'ms')
  const timer = window.setInterval(() => {
    const now = performance.now()
    if (running() && signals?.status === 'running') {
      activeMs += now - last
      if (current === 'cat' && !queued && !signals.offer && !signals.quiz && !signals.writing &&
          !signals.listening && !signals.speaking && !signals.feedback) {
        const id = idle.choose(activeMs + PRELOAD_MS)
        if (id) request(id, false, PRELOAD_MS)
      }
    }
    last = now
  }, IDLE_POLL_MS)

  return {
    update,
    dispose() {
      disposed = true
      cancel()
      clearTimeout(cleanupTimer)
      clearInterval(timer)
      observer.disconnect()
      document.removeEventListener('visibilitychange', sync)
      reduced.removeEventListener('change', sync)
      steam.pause()
      layers.forEach(release)
      layers.clear()
      delete stage.dataset.pose
    },
  }
}
