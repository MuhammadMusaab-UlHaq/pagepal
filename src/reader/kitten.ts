import * as T from 'three'

const ivory = 0xfffaf1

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
function groom(part: T.Mesh, count: number, length: number, color = ivory, faceCoat = false) {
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
    const cheek = Math.abs(root.x) * (1 - Math.abs(root.y))
    const flow = faceCoat ? 0.16 + 0.87 * cheek + 0.44 * Math.max(0, root.y) : 1
    const size = length * flow * (0.32 + 0.76 * random() ** 2)
    tip
      .set(
        normal.x * 0.41 + random() * 0.46 - 0.23,
        normal.y * 0.32 + random() * 0.48 - 0.67,
        random() * 0.5 - 0.39,
      )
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
    const shade =
      (0.86 + random() * 0.21) * (geo.attributes.color ? geo.attributes.color.getX(geo.index!.getX(face)) : 1)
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
  const pivot = joint(head, side * 0.718, 0.51, -0.04)
  const shell = oval(pivot, ivory, 0, 0.346, 0, 0.45, 0.59, 0.24)
  const inner = oval(pivot, 0xe39e9b, 0, 0.39, 0.102, 0.329, 0.436, 0.18)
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
      0.004,
      [side * (0.26 - i * 0.017), 0.119, 0.221],
      [side * (0.18 - i * 0.047), 0.255 + i * 0.012, 0.283],
      [side * (0.105 - i * 0.057), 0.305 + i * 0.022, 0.285],
    )
  }
  return pivot
}

// A fixed cornea under two moving lid edges keeps the pupil round through a blink.
function eye(head: T.Group, side: number) {
  const opening = { value: 1 }
  const gaze = { value: new T.Vector2() }
  const cornea = new T.PlaneGeometry(0.59, 0.49, 32, 24)
  const p = cornea.attributes.position
  for (let i = 0; i < p.count; i++) {
    p.setZ(i, 0.123 - 1.44 * (p.getX(i) ** 2 + p.getY(i) ** 2))
  }
  const material = new T.ShaderMaterial({
    uniforms: { opening, gaze },
    vertexShader: `
      varying vec2 point;
      void main(){
        point = position.xy / .264;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      uniform float opening;
      uniform vec2 gaze;
      varying vec2 point;
      void main(){
        float arch = pow(max(0., 1. - point.x * point.x), .69);
        float upper = arch * mix(-.18, .749, opening) - point.y;
        float lower = point.y + arch * mix(.18,.516,opening);
        float edge = min(upper, lower);
        float rim = (.04 + .052 * smoothstep(-.05,.05,lower-upper))*arch;
        if(abs(point.x) >= 1. || edge < -rim) discard;
        vec2 iris = point - gaze;
        float angle = atan(iris.y, iris.x);
        float r = length(iris);
        float rays = .08*sin(67.*angle) + .04*sin(41.*angle + r*9.);
        vec3 color = mix(vec3(.34,.44,.29),vec3(.10,.24,.23),smoothstep(.57,.93,r));
        color *= (1. + rays) * (1. - .68*smoothstep(-.37,.56,point.y));
        color = mix(color,vec3(.024,.031,.038),smoothstep(.83,.98,r));
        float pupil = length(iris*vec2(1.13,1.));
        color = mix(vec3(.008,.009,.014),color,smoothstep(.645,.691,pupil));
        color += vec3(.05,.061,.081)*smoothstep(-.04,.5,point.y);
        color *= .45 + .55*smoothstep(0.,.32,upper);
        float glint = 1.-smoothstep(.098,.138,length(point-vec2(-.29,.32)));
        glint += .7*(1.-smoothstep(.025,.065,length(point-vec2(-.09,.40))));
        glint += .45*(1.-smoothstep(.028,.067,length(point-vec2(.35,-.26))));
        color += vec3(glint);
        color = mix(vec3(.065,.034,.031),color,smoothstep(0.,.055,edge));
        gl_FragColor = vec4(color,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const socket = mesh(head, cornea, material)
  socket.position.set(side * 0.461, 0.031, 0.847)
  socket.rotation.set(-0.035, side * 0.34, side * 0.125)
  return { opening, gaze: gaze.value }
}

function sculptHead(head: T.Group) {
  const skin = mesh(head, new T.SphereGeometry(1, 144, 96), new T.MeshLambertMaterial({ vertexColors: true }))
  const p = skin.geometry.attributes.position
  const colors = new Float32Array(p.count * 3)
  const gaussian = (x: number) => Math.exp(-x * x)
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) * 0.946
    const x = p.getX(i) * (1.105 + 0.094 * gaussian((y + 0.25) / 0.29) - 0.065 * y)
    const front = Math.max(0, p.getZ(i))
    const cheek = gaussian((Math.abs(x) - 0.68) / 0.34) * gaussian((y + 0.28) / 0.25)
    const orbit = gaussian((Math.abs(x) - 0.46) / 0.295) * gaussian((y - 0.025) / 0.222)
    const brow = gaussian((Math.abs(x) - 0.45) / 0.33) * gaussian((y - 0.293) / 0.145)
    const muzzle = gaussian((Math.abs(x) - 0.154) / 0.291) * gaussian((y + 0.326) / 0.253)
    const bridge = gaussian(x / 0.198) * gaussian((y + 0.14) / 0.28)
    const chin = gaussian(x / 0.34) * gaussian((y + 0.558) / 0.18)
    const z =
      0.936 * p.getZ(i) +
      front * (0.08 * cheek - 0.032 * orbit + 0.035 * brow + 0.286 * muzzle + 0.128 * bridge + 0.277 * chin)
    p.setXYZ(i, x, y, z)
    const shade = 1 - front * (0.23 * orbit + 0.13 * chin) - 0.17 * gaussian((y + 0.86) / 0.22)
    new T.Color(ivory).multiplyScalar(shade).toArray(colors, i * 3)
  }
  skin.geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
  skin.geometry.computeVertexNormals()
  groom(skin, 40000, 0.154, ivory, true)
}

export function createKitten(scene: T.Scene) {
  const rug = joint(scene, 0.68, -0.048, 0)
  rug.scale.set(2.74, 1, 2.12)
  const wool = mesh(rug, new T.CylinderGeometry(1, 0.99, 0.092, 96), new T.MeshLambertMaterial({ color: 0xe2bd94 }))
  groom(wool, 8500, 0.029, 0xffe5bb)
  for (const radius of [0.88, 0.96]) {
    const braid = mesh(rug, new T.TorusGeometry(radius, 0.021, 8, 100), new T.MeshLambertMaterial({ color: 0xffe4bf }))
    braid.rotation.x = Math.PI / 2
    braid.position.y = 0.051
  }
  const shadow = mesh(rug, new T.CircleGeometry(0.93, 72), new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `
      varying vec2 p;
      void main() {
        p = position.xy * vec2(2.74, -2.12) + vec2(0.68, 0.);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 p;
      void main() {
        float paw = length((vec2(abs(p.x), p.y) - vec2(.49, .95)) / vec2(.59, 1.));
        float tail = length((p - vec2(2., .93)) / vec2(1.27, .64));
        float body = length((p - vec2(.84, -.25)) / vec2(2.27, 1.67));
        float shade = 1. - smoothstep(.24, 1., min(body, min(paw, tail)));
        gl_FragColor = vec4(.19, .11, .08, .55 * shade);
      }`,
  }))
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = 0.065
  // A single surface runs from the ruff to the haunch. Flatten the underside against the floor.
  const body = mesh(scene, new T.SphereGeometry(1, 80, 56), new T.MeshLambertMaterial({ vertexColors: true }))
  const torso = body.geometry.attributes.position
  const coat = new Float32Array(torso.count * 3)
  for (let i = 0; i < torso.count; i++) {
    const x = torso.getX(i)
    const y = torso.getY(i)
    const z = torso.getZ(i)
    const shoulder = Math.exp(-((x + 0.54) ** 2) / 0.15)
    const hip = Math.exp(-((x - 0.61) ** 2) / 0.22)
    const height = 1.476 + 0.128 * shoulder + 0.29 * hip
    const radius = Math.sqrt(Math.max(0, 1 - x * x))
    const px = 0.91 + 1.91 * x + 0.16 * Math.max(-x, 0) * y
    const py = (0.51 + (0.49 * y) / (0.32 + 0.68 * radius)) * height
    const pz = z * (0.94 + 0.25 * shoulder + 0.23 * hip) - 0.44 * (1 + x) + 0.14 * shoulder
    torso.setXYZ(i, px, py, pz)
    const contact = Math.exp(-(((Math.abs(px) - 0.53) / 0.49) ** 2 + ((py - 0.28) / 0.42) ** 2))
    const shade = 1 - 0.254 * shoulder - 0.25 * contact - 0.3 * Math.exp(-(((py - 0.37) / 0.38) ** 2))
    new T.Color(0xf6efe7).multiplyScalar(shade).toArray(coat, i * 3)
  }
  body.geometry.setAttribute('color', new T.BufferAttribute(coat, 3))
  body.geometry.computeVertexNormals()
  groom(body, 18000, 0.115, 0xf1e9df)
  const tail = joint(scene, 2.52, 0.29, -0.45)
  const curl = curve(
    tail,
    ivory,
    0.24,
    [0, 0, 0],
    [0.39, 0.27, 0.64],
    [0.27, 0.11, 1.17],
    [-0.38, 0.0, 1.41],
    [-1.27, 0.053, 1.47],
  )
  groom(curl, 5800, 0.12)
  groom(oval(tail, ivory, -1.27, 0.053, 1.47, 0.25, 0.235, 0.24), 1400, 0.095)
  const paws = sides.map((s) => {
    const paw = joint(scene, s * 0.478, 0.312, 0.813)
    paw.rotation.y = s * 0.116
    const foot = mesh(paw, new T.SphereGeometry(1, 80, 36), new T.MeshLambertMaterial({ color: ivory }))
    foot.scale.set(0.418, 0.333, 0.778)
    const toes = foot.geometry.attributes.position
    for (let i = 0; i < toes.count; i++) {
      const x = toes.getX(i),
        y = toes.getY(i),
        z = toes.getZ(i)
      const fold = Math.exp(-(((Math.abs(x) - 0.31) / 0.077) ** 2)) * Math.max(0, z)
      const wrist = Math.max(0, 0.46 - z)
      const pad = y * (1 - 0.22 * z) - 0.198 * z - 0.125 * fold + 0.34 * wrist * wrist
      toes.setXYZ(i, x * (1 + 0.12 * z - 0.13 * wrist), Math.max(-0.826, pad), z - 0.093 * fold)
    }
    foot.geometry.computeVertexNormals()
    groom(foot, 2700, 0.062)
    return paw
  })
  const scarf = joint(scene, 0, 0.94, 0.13)
  scarf.rotation.x = 0.13
  for (const row of [-1, 1]) {
    const knit = mesh(scarf, new T.TorusGeometry(0.91, 0.147, 16, 320), new T.MeshLambertMaterial({ color: row > 0 ? 0x537896 : 0x335674 }))
    const stitches = knit.geometry.attributes.position
    for (let i = 0; i < stitches.count; i++) {
      const x = stitches.getX(i)
      const y = stitches.getY(i)
      const rib = 1 + 0.012 * Math.cos(80 * Math.atan2(y, x) + row * stitches.getZ(i) * 8)
      stitches.setXYZ(i, x * rib, y * rib, stitches.getZ(i))
    }
    knit.geometry.computeVertexNormals()
    knit.rotation.x = Math.PI / 2
    knit.position.y = row * 0.091
    groom(knit, 1900, 0.027, 0x7597ad)
  }
  const end = joint(scarf, 0.74, 0.058, 0.87)
  end.rotation.z = 0.52
  end.rotation.x = -0.54
  oval(end, 0x416988, 0, -0.27, 0, 0.178, 0.42, 0.119)
  oval(end, 0xffddb0, 0, -0.51, 0, 0.16, 0.041, 0.112)
  for (let i = -2; i <= 2; i++) oval(end, 0x547895, i * 0.062, -0.68, 0, 0.034, 0.108, 0.049)
  const bell = joint(scene, 0, 0.85, 1.146)
  mesh(bell, new T.TorusGeometry(0.076, 0.017, 8, 24), new T.MeshPhongMaterial({ color: 0xeac68a }))
  const charm = oval(bell, 0xde417e, 0, -0.192, 0.038, 0.158, 0.158, 0.158)
  Object.assign(charm.material, { specular: new T.Color(0xffffff), shininess: 36 })
  oval(bell, 0x691436, 0, -0.237, 0.19, 0.029, 0.029, 0.009)
  curve(bell, 0x691436, 0.008, [0, -0.237, 0.193], [0, -0.3, 0.155], [0, -0.346, 0.07])
  const head = joint(scene, 0, 2, 0.38)
  sculptHead(head)
  const ears = sides.map((s) => ear(head, s))
  const eyes = sides.map((s) => eye(head, s))
  for (const s of sides) {
    curve(
      head,
      0x694345,
      0.011,
      [0, -0.36, 1.223],
      [s * 0.098, -0.419, 1.233],
      [s * 0.185, -0.429, 1.183],
      [s * 0.248, -0.413, 1.125],
    )
    for (let i = 0; i < 4; i++) {
      const y = -0.273 - i * 0.055
      curve(
        head,
        0xe8ddd4,
        0.0049,
        [s * (0.265 + i * 0.018), y, 1.14],
        [s * 0.79, y + 0.05 - i * 0.03, 1.19],
        [s * (1.53 - i * 0.065), y + 0.065 - i * 0.136, 1.034],
      )
    }
  }
  const nose = oval(head, 0xe47c89, 0, -0.23, 1.235, 0.124, 0.079, 0.072)
  const n = nose.geometry.attributes.position
  for (let i = 0; i < n.count; i++) n.setX(i, n.getX(i) * (1 + 0.53 * n.getY(i)))
  for (const s of sides) oval(head, 0x963947, s * 0.079, -0.237, 1.283, 0.025, 0.015, 0.012)
  curve(head, 0x894b54, 0.01, [0, -0.284, 1.27], [0, -0.316, 1.247], [0, -0.36, 1.223])
  const mouth = joint(head, 0, -0.401, 1.207)
  oval(mouth, 0x662c3b, 0, -0.11, 0, 0.125, 0.155, 0.037)
  oval(mouth, 0xe98792, 0, -0.196, 0.024, 0.089, 0.054, 0.021)
  return { head, body, eyes, ears, tail, bell, mouth, paws, scarf }
}
