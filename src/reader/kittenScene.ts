import * as T from 'three'
import { createKitten } from './kitten.ts'
import type { SessionStatus } from '../attention/session.ts'
import type { InterventionKind } from '../types.ts'

export type Pose = Exclude<SessionStatus, 'running'> | InterventionKind | 'read' | 'talk'

export function mountKitten(canvas: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true })
  const scene = new T.Scene()
  const camera = new T.OrthographicCamera(-3, 3, 3.8, -0.2, 0.1, 50)
  camera.position.set(0.68, 2.1, 14)
  camera.rotation.x = -0.15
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
    const breath = sin(time * 1.97)
    const nod = pulse((age - 0.18) * 10) - 0.55 * pulse((age - 0.48) * 7)
    const glance = pulse(((time % 10.7) - 4.25) * 1.4) - pulse(((time % 13.8) - 8.4) * 1.7)
    const look = 0.27 * sin(time * 0.8) + 1.18 * glance
    const pitch = sleepy ? 0.257 : reading ? 0.124 : pose === 'ended' ? -0.12 : -0.035
    const listen = talking ? pulse((((age * rate) % 2.7) - 1.1) * 3.5) : 0
    const tilt = talking
      ? 0.07 + 0.045 * listen
      : pose === 'quiz'
        ? -0.245
        : pose === 'explain'
          ? 0.167
          : sleepy
            ? 0.11
            : 0
    const { head, body, eyes, ears, tail, bell, mouth, paws, scarf } = cat
    const yawn = sleepy ? pulse((age - 1.16) * 2.2) : 0
    mouth.scale.y = damp(mouth.scale.y, yawn, 12, dt)
    mouth.visible = mouth.scale.y > 0.04
    paws.forEach((paw, i) => {
      const stretch = sleepy ? pulse((age - 1.35 - i * 0.14) * 1.52) : 0
      paw.position.z = damp(paw.position.z, 0.813 + stretch * 0.22, 9, dt)
    })
    head.position.y = damp(head.position.y, (sleepy ? 1.65 + 0.32 * yawn : 2) + breath * 0.021 - nod * 0.043, 6, dt)
    head.rotation.x = damp(head.rotation.x, pitch - 0.51 * yawn + listen * 0.048 + 0.012 * breath + nod * 0.137, 7, dt)
    head.rotation.y = damp(
      head.rotation.y,
      (reading ? -0.24 : pose === 'recap' ? -0.14 : 0) + look * (sleepy ? 0.008 : 0.069),
      5,
      dt,
    )
    head.rotation.z = damp(head.rotation.z, tilt + 0.012 * sin(time * 1.46), 5, dt)
    body.scale.y = damp(body.scale.y, 1 + 0.012 * breath, 8, dt)
    scarf.position.y = 0.94 + 0.015 * breath - 0.027 * nod + 0.055 * mouth.scale.y
    bell.position.y = scarf.position.y - 0.09
    tail.rotation.x = -0.038 - 0.045 * sin(time * 1.24) - 0.135 * pulse(((time % 9) - 4) * 2)
    bell.rotation.z = damp(
      bell.rotation.z,
      0.029 * sin(time * 1.97 - 0.8) + 0.47 * sin(age * 12) * exp(-age * 2.9),
      12,
      dt,
    )
    const slowBlink = pose === 'ended' ? pulse((age - 0.78) * 2.25) : 0
    // The upper lid drops faster than it rises, with a short hold at full closure.
    const blinkAt = (offset: number) => pulse(offset * (offset < 0 ? 14 : 8))
    const blink = Math.min(
      1,
      1.38 * Math.max(slowBlink, blinkAt((time % 6.7) - 2.3), blinkAt((time % 11.8) - 6)),
    )
    eyes.forEach(({ opening, gaze }, i) => {
      const awake = reading ? 0.84 : pose === 'ended' ? 0.82 : pose === 'quiz' ? 1 : 0.94
      opening.value = damp(opening.value, sleepy ? 0 : awake * (1 - blink), sleepy ? 5 : 43, dt)
      gaze.y = damp(gaze.y, reading ? -0.145 : 0.018, 10, dt)
      gaze.x = damp(
        gaze.x,
        (i ? -0.082 : 0.082) + (reading ? 0.095 * Math.tanh(4 * sin(time * 2.4)) : look * 0.046),
        15,
        dt,
      )
      const twitch = pulse(((time % 7.4) - 3.2 - i * 0.22) * 8)
      ears[i].rotation.z = damp(
        ears[i].rotation.z,
        (i ? -1 : 1) *
          ((sleepy ? 0.53 : talking ? 0.24 + listen * 0.085 : 0.338) + twitch * 0.26 + nod * 0.13),
        17,
        dt,
      )
    })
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
    const half = Math.max(2.86, (2.22 * w) / h)
    camera.left = -half
    camera.right = half
    camera.top = 1.74 + (half * h) / w
    camera.bottom = 1.74 - (half * h) / w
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
