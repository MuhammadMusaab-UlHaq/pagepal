import * as T from 'three'

const ivory = 0xfffaf1
const ink = 0x211b24
const sides = [-1, 1]

function joint(parent: T.Object3D, x: number, y: number, z: number) {
  const node = new T.Group()
  node.position.set(x, y, z)
  parent.add(node)
  return node
}

function mesh(parent: T.Object3D, geometry: T.BufferGeometry, material: T.Material) {
  const part = new T.Mesh(geometry, material)
  parent.add(part)
  return part
}

function oval(
  parent: T.Object3D,
  color: number,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
) {
  const part = mesh(
    parent,
    new T.SphereGeometry(1, w > 0.25 ? 32 : 16, w > 0.25 ? 22 : 10),
    new T.MeshPhongMaterial({ color, specular: 0x080808 }),
  )
  part.position.set(x, y, z)
  part.scale.set(w, h, d)
  return part
}

function curve(parent: T.Object3D, color: number, radius: number, ...points: number[][]) {
  const path = new T.CatmullRomCurve3(points.map(([x, y, z]) => new T.Vector3(x, y, z)))
  return mesh(parent, new T.TubeGeometry(path, 16, radius, 6), new T.MeshLambertMaterial({ color }))
}

// Sample the actual surface so the coat follows the shaped cheeks and ears.
function groom(part: T.Mesh, count: number, length: number, color = ivory) {
  const positions = new Float32Array(count * 9)
  const normals = new Float32Array(count * 9)
  const colors = new Float32Array(count * 9)
  const geo = part.geometry
  const base = new T.Color(color)
  const tint = new T.Color()
  const root = new T.Vector3(),
    normal = new T.Vector3(),
    tip = new T.Vector3()
  const offset = new T.Vector3(),
    v = new T.Vector3()
  const strandNormal = new T.Vector3()
  let seed = count
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  for (let i = 0; i < count; i++) {
    const face = Math.floor((random() * geo.index!.count) / 3) * 3
    const a = Math.sqrt(random()),
      b = random()
    root.setScalar(0)
    normal.setScalar(0)
    for (const [j, weight] of [1 - a, a * (1 - b), a * b].entries()) {
      const index = geo.index!.getX(face + j)
      root.addScaledVector(v.fromBufferAttribute(geo.attributes.position, index), weight)
      normal.addScaledVector(v.fromBufferAttribute(geo.attributes.normal, index), weight)
    }
    normal.divide(part.scale).normalize()
    const size = length * (0.28 + 0.74 * random() ** 2)
    tip
      .set(root.x * 0.7 + random() * 0.65 - 0.325, random() * 0.6 - 0.65, random() * 0.7 - 0.35)
      .addScaledVector(normal, 0.65)
      .multiplyScalar(size)
      .divide(part.scale)
      .add(root)
    offset
      .set(random() - 0.5, random() - 0.5, random() - 0.5)
      .normalize()
      .multiplyScalar(0.004 + 0.005 * random())
      .divide(part.scale)
    // Wind each triangle outwards so back faces don't shade the coat black.
    const direction = v.copy(tip).sub(root)
    if (strandNormal.crossVectors(offset, direction).dot(normal) < 0) offset.negate()
    const shade = 0.83 + random() * 0.23
    for (let j = 0; j < 3; j++) {
      const idx = 9 * i + j * 3
      if (j === 2) tip.toArray(positions, idx)
      else
        v.copy(root)
          .addScaledVector(offset, j ? 1 : -1)
          .toArray(positions, idx)
      v.copy(normal).multiply(part.scale).normalize().toArray(normals, idx)
      tint
        .copy(base)
        .multiplyScalar(shade * (j === 2 ? 1.13 : 0.97))
        .toArray(colors, idx)
    }
  }
  const fur = new T.BufferGeometry()
  fur.setAttribute('position', new T.BufferAttribute(positions, 3))
  fur.setAttribute('normal', new T.BufferAttribute(normals, 3))
  fur.setAttribute('color', new T.BufferAttribute(colors, 3))
  const mat = new T.MeshLambertMaterial({ vertexColors: true })
  mesh(part, fur, mat)
}

function ear(head: T.Group, side: number) {
  const pivot = joint(head, side * 0.74, 0.55, -0.04)
  const shell = oval(pivot, ivory, 0, 0.38, 0, 0.47, 0.62, 0.24)
  const inner = oval(pivot, 0xf3a6a5, 0, 0.42, 0.092, 0.355, 0.49, 0.18)
  for (const layer of [shell, inner]) {
    const p = layer.geometry.attributes.position
    for (let i = 0; i < p.count; i++) {
      p.setX(i, p.getX(i) * (1 - 0.69 * p.getY(i)))
    }
    layer.geometry.computeVertexNormals()
  }
  groom(shell, 2000, 0.071)
  groom(inner, 850, 0.052, 0xffdbcf)
  for (let i = 0; i < 6; i++) {
    curve(
      pivot,
      ivory,
      0.009,
      [side * 0.24, 0.17, 0.22],
      [side * 0.14, 0.28, 0.27],
      [side * (0.12 - i * 0.035), 0.34 + i * 0.044, 0.27],
    )
  }
  return pivot
}

function eye(head: T.Group, s: number) {
  const socket = joint(head, s * 0.485, 0.015, 0.84)
  socket.rotation.y = s * 0.32
  socket.rotation.z = s * 0.085
  const lids = joint(socket, 0, 0, 0)
  oval(lids, 0x574038, 0, 0.004, 0, 0.28, 0.243, 0.108)
  oval(lids, ink, 0, 0, 0.022, 0.276, 0.237, 0.135)
  const gaze = joint(lids, 0, 0, 0.045)
  const iris = new T.SphereGeometry(1, 96, 32)
  const positions = iris.attributes.position
  const pigment = new Float32Array(positions.count * 3)
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i),
      y = positions.getY(i)
    const angle = Math.atan2(y, x)
    const streak = 0.08 * Math.sin(73 * angle) + 0.063 * Math.cos(51 * angle)
    const shade = 0.9 - 0.48 * y + streak
    new T.Color(0x9cc5b0).multiplyScalar(shade).toArray(pigment, i * 3)
  }
  iris.setAttribute('color', new T.BufferAttribute(pigment, 3))
  const lens = mesh(gaze, iris, new T.MeshPhongMaterial({ vertexColors: true, shininess: 40 }))
  lens.scale.set(0.251, 0.22, 0.123)
  lens.position.z = 0.018
  const pupil = oval(gaze, 0x10131c, 0, 0.015, 0.071, 0.179, 0.196, 0.097)
  Object.assign(pupil.material, { specular: new T.Color(0x899cb2), shininess: 14 })
  for (const [x, y, r] of [
    [-0.075, 0.115, 0.032],
    [0.105, -0.09, 0.016],
    [-0.018, 0.14, 0.012],
  ]) {
    mesh(gaze, new T.SphereGeometry(r, 12, 8), new T.MeshBasicMaterial({ color: 0xffffff })).position.set(
      x,
      y,
      0.15,
    )
  }
  const shut = curve(socket, 0x513c41, 0.018, [-0.24, 0.02, 0.071], [0, -0.047, 0.09], [0.24, 0.02, 0.071])
  return { lids, gaze, shut }
}

export function createKitten(scene: T.Scene) {
  const shadow = mesh(
    scene,
    new T.PlaneGeometry(5.25, 0.51),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader:
        'varying vec2 v; void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:
        'varying vec2 v; void main(){gl_FragColor=vec4(.046,.029,.06,.42*(1.-smoothstep(.16,.5,length(v-.5))));}',
    }),
  )
  shadow.position.set(0.74, 0.008, 0.4)
  const body = oval(scene, 0xebe3dc, 1.15, 0.83, -0.72, 1.67, 0.83, 1.01)
  groom(body, 9000, 0.125)
  const chest = oval(scene, 0xe6dcd5, 0, 0.87, 0, 1.02, 0.87, 0.98)
  groom(chest, 5400, 0.13)
  const tail = joint(scene, 2.52, 0.34, -0.45)
  const curl = curve(
    tail,
    ivory,
    0.24,
    [0, 0, 0],
    [0.36, 0.34, 0.64],
    [0.27, 0.11, 1.17],
    [-0.38, 0, 1.41],
    [-1.12, 0.14, 1.47],
  )
  groom(curl, 5800, 0.12)
  groom(oval(tail, ivory, -1.12, 0.14, 1.47, 0.25, 0.235, 0.24), 1400, 0.095)
  for (const s of sides) {
    const paw = joint(scene, s * 0.61, 0.31, 0.98)
    groom(oval(paw, ivory, 0, 0.025, 0, 0.406, 0.31, 0.54), 2100, 0.055)
    for (const toe of [-1, 0, 1]) {
      groom(oval(paw, ivory, toe * 0.19, -0.045, 0.34 - 0.04 * Math.abs(toe), 0.172, 0.208, 0.22), 360, 0.035)
    }
  }
  const collar = mesh(
    scene,
    new T.TorusGeometry(0.87, 0.136, 16, 64),
    new T.MeshPhongMaterial({ color: 0x163f77 }),
  )
  collar.position.set(0, 0.96, 0.13)
  collar.rotation.x = Math.PI / 2 + 0.14
  for (const i of [-2, -1, 1, 2]) {
    const mark = joint(scene, 0, 0.96, 0.13)
    mark.rotation.order = 'XYZ'
    mark.rotation.set(0.14, i * 0.39, 0)
    oval(mark, 0xc5d6e8, 0, -0.025, 1.003, 0.055, 0.038, 0.009)
    for (const j of [-1, 0, 1])
      oval(mark, 0xc5d6e8, j * 0.047, 0.047 - 0.019 * Math.abs(j), 0.999, 0.017, 0.023, 0.009)
  }
  const bell = joint(scene, 0, 0.85, 1.146)
  mesh(bell, new T.TorusGeometry(0.076, 0.017, 8, 24), new T.MeshPhongMaterial({ color: 0xeac68a }))
  const charm = oval(bell, 0xde417e, 0, -0.192, 0.038, 0.158, 0.158, 0.158)
  Object.assign(charm.material, { specular: new T.Color(0xffffff), shininess: 36 })
  oval(bell, 0x691436, 0, -0.237, 0.19, 0.029, 0.029, 0.009)
  curve(bell, 0x691436, 0.008, [0, -0.237, 0.193], [0, -0.3, 0.155], [0, -0.346, 0.07])
  const head = joint(scene, 0, 2, 0.38)
  const skull = oval(head, ivory, 0, 0, 0, 1.224, 1.012, 0.97)
  const p = skull.geometry.attributes.position
  for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * (1 - 0.164 * p.getY(i)))
  skull.geometry.computeVertexNormals()
  groom(skull, 29000, 0.091)
  const ears = sides.map((s) => ear(head, s))
  const eyes = sides.map((s) => eye(head, s))
  const jaw = joint(head, 0, -0.45, 0.98)
  oval(jaw, ivory, 0, -0.065, 0, 0.288, 0.161, 0.157)
  const mouth = oval(head, 0x65343b, 0, -0.452, 1.113, 0.151, 0.115, 0.07)
  oval(mouth, 0xf48391, 0, -0.53, 0.75, 0.65, 0.39, 0.23)
  for (const s of sides) {
    groom(oval(head, ivory, s * 0.184, -0.329, 0.965, 0.308, 0.211, 0.202), 1600, 0.04)
    curve(head, 0x674045, 0.011, [0, -0.351, 1.153], [s * 0.1, -0.431, 1.138], [s * 0.205, -0.46, 1.118])
    for (let i = 0; i < 4; i++) {
      const y = -0.273 - i * 0.055
      curve(
        head,
        0xe8ddd4,
        0.0049,
        [s * (0.31 + i * 0.022), y, 1.126],
        [s * 0.79, y + 0.05 - i * 0.03, 1.19],
        [s * (1.53 - i * 0.065), y + 0.065 - i * 0.136, 1.034],
      )
    }
  }
  const nose = oval(head, 0xe47c89, 0, -0.226, 1.158, 0.143, 0.089, 0.079)
  const n = nose.geometry.attributes.position
  for (let i = 0; i < n.count; i++) n.setX(i, n.getX(i) * (1 + 0.53 * n.getY(i)))
  for (const s of sides) oval(head, 0x963947, s * 0.079, -0.235, 1.215, 0.025, 0.015, 0.012)
  curve(head, 0x894b54, 0.01, [0, -0.285, 1.19], [0, -0.317, 1.168], [0, -0.356, 1.153])
  return { head, body, eyes, ears, tail, bell, mouth, jaw }
}
