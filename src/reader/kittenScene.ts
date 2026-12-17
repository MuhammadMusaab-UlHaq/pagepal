import * as T from 'three'
import { createKitten } from './kitten.ts'
import type { SessionStatus } from '../attention/session.ts'
import type { InterventionKind } from '../types.ts'

export type Pose = Exclude<SessionStatus, 'running'> | InterventionKind | 'read' | 'talk'

export function mountKitten(canvas: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true })
  const scene = new T.Scene()
  const camera = new T.OrthographicCamera(-3, 3, 3.8, -0.2, 0.1, 50)
  camera.position.set(0.68, 1.2, 14)
  camera.rotation.x = -0.086
  scene.add(new T.HemisphereLight(0xfff8f2, 0xd6dafe, 1.53))
  const key = new T.DirectionalLight(0xfff4e9, 1.66)
  key.position.set(-4, 7, 4)
  const rim = new T.DirectionalLight(0xdceaff, 2.1)
  rim.position.set(3, 4, -4)
  scene.add(key, rim)
  const cat = createKitten(scene)
  let pose: Pose = 'none'
  let rate = 1
  let start = 0
  const damp = T.MathUtils.damp
  const { sin, exp } = Math
  const pulse = (x: number) => exp(-x * x)

  function draw(t: number, dt: number, still: boolean) {
    const time = still ? 0 : t
    const age = still ? 10 : t - start
    const sleepy = pose === 'paused'
    const reading = pose === 'read'
    const talking = pose === 'talk'
    const breath = sin(time * (sleepy ? 1.6 : 2.14))
    const nod = pulse((age - 0.18) * 10) - 0.55 * pulse((age - 0.48) * 7)
    const look = sin(time * 0.88) + 0.4 * sin(time * 1.7)
    const pitch = sleepy ? 0.31 : reading ? 0.18 : pose === 'ended' ? -0.12 : -0.035
    const tilt = pose === 'quiz' ? -0.245 : pose === 'explain' ? 0.167 : sleepy ? 0.11 : 0
    const { head, body, eyes, ears, tail, bell, jaw, mouth } = cat
    head.position.y = damp(head.position.y, (sleepy ? 1.65 : 2) + breath * 0.021 - nod * 0.043, 6, dt)
    head.rotation.x = damp(head.rotation.x, pitch + 0.012 * breath + nod * 0.137, 7, dt)
    head.rotation.y = damp(
      head.rotation.y,
      (reading ? -0.24 : pose === 'recap' ? -0.14 : 0) + look * (sleepy ? 0.008 : 0.069),
      5,
      dt,
    )
    head.rotation.z = damp(head.rotation.z, tilt + 0.018 * sin(time * 1.46), 5, dt)
    body.scale.y = damp(body.scale.y, 0.83 + 0.027 * breath, 8, dt)
    tail.rotation.x = -0.038 - 0.045 * sin(time * 1.24) - 0.135 * pulse(((time % 9) - 4) * 2)
    bell.rotation.z = damp(
      bell.rotation.z,
      0.045 * sin(time * 2.14 - 0.8) + 0.47 * sin(age * 12) * exp(-age * 2.9),
      12,
      dt,
    )
    const blink = Math.min(1, 1.24 * Math.max(pulse(((time % 5.27) - 2.3) * 14), pulse(((time % 8.3) - 6) * 11)))
    eyes.forEach(({ lids, gaze, shut }, i) => {
      const openness = sleepy ? 0 : pose === 'ended' ? 0.12 : 1 - blink
      lids.scale.y = damp(lids.scale.y, openness, sleepy ? 6 : 37, dt)
      lids.visible = lids.scale.y > 0.18
      shut.visible = !lids.visible
      shut.scale.y = pose === 'ended' ? -1 : 1
      gaze.position.y = damp(gaze.position.y, reading ? -0.021 : 0, 9, dt)
      gaze.position.x = damp(
        gaze.position.x,
        reading ? 0.025 * Math.tanh(4 * sin(time * 2.4)) : look * 0.012,
        12,
        dt,
      )
      const twitch = pulse(((time % 7.4) - 3.2 - i * 0.22) * 8)
      ears[i].rotation.z = damp(
        ears[i].rotation.z,
        (i ? -1 : 1) * ((sleepy ? 0.58 : 0.35) + twitch * 0.26 + nod * 0.13),
        17,
        dt,
      )
    })
    // Browser speech gives us rate but no phoneme timings.
    const beat = age * rate
    const phrase = 1 - pulse(((beat % 1.9) - 1.72) * 8)
    const open = talking ? phrase * (0.55 + 0.28 * sin(beat * 19) + 0.17 * sin(beat * 29)) : 0
    jaw.position.y = damp(jaw.position.y, -0.45 - open * 0.19, 23, dt)
    mouth.scale.y = 0.58 * (-0.45 - jaw.position.y)
    mouth.position.y = -0.419 - mouth.scale.y
    mouth.visible = mouth.scale.y > 0.005
    renderer.render(scene, camera)
  }

  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let visible = false
  let frame = 0
  let last = 0
  let time = 0
  function tick(now: number) {
    if (now - last >= 32 || !last) {
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0.033
      time += dt
      draw(time, reduced.matches ? 10 : dt, reduced.matches)
      last = now
    }
    if (!reduced.matches) frame = requestAnimationFrame(tick)
  }
  function refresh() {
    cancelAnimationFrame(frame)
    last = 0
    if (visible && !document.hidden) frame = requestAnimationFrame(tick)
  }
  const resize = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = canvas
    if (!w || !h) return
    const ratio = Math.min(2, devicePixelRatio * 1.5)
    renderer.setSize(Math.round(w * ratio), Math.round(h * ratio), false)
    const half = Math.max(2.52, (2.06 * w) / h)
    camera.left = -half
    camera.right = half
    camera.top = 1.83 + (half * h) / w
    camera.bottom = 1.83 - (half * h) / w
    camera.updateProjectionMatrix()
    refresh()
  })
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    refresh()
  })
  resize.observe(canvas)
  observer.observe(canvas)
  document.addEventListener('visibilitychange', refresh)
  reduced.addEventListener('change', refresh)
  return {
    update(next: Pose, speed: number) {
      if (pose !== next) start = time
      pose = next
      rate = speed
      refresh()
    },
    dispose() {
      cancelAnimationFrame(frame)
      resize.disconnect()
      observer.disconnect()
      document.removeEventListener('visibilitychange', refresh)
      reduced.removeEventListener('change', refresh)
      scene.traverse((node) => {
        if (node instanceof T.Mesh) {
          node.geometry.dispose()
          node.material.dispose()
        }
      })
      renderer.dispose()
    },
  }
}
