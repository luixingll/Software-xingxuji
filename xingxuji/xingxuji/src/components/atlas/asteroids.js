import * as T from 'three'
import { random, tau } from './sky.js'

// Displace shared vertices equally across the icosahedron seams. Craters
// and strata are in object space, so markings follow the rock as it spins.
function sculpt(base, profile) {
  const roll = random(profile.seed ^ 0x6c62272e)
  const craters = Array.from({ length: 9 }, () => {
    const a = roll() * tau,
      z = roll() * 2 - 1,
      r = Math.sqrt(1 - z * z)
    return [r * Math.cos(a), r * Math.sin(a), z, 0.13 + roll() * 0.29]
  })
  const geometry = base.clone()
  const points = geometry.attributes.position
  const [sx, sy, sz] = profile.axes,
    phase = profile.phase
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i),
      y = points.getY(i),
      z = points.getZ(i)
    let radius =
      1 +
      0.115 * Math.sin(4 * x + phase) * Math.cos(3 * z + 2 * y - phase) +
      0.079 * Math.cos(x * 6 - y * 4 + phase) * Math.sin(y * 5 + z * 3) +
      0.047 * Math.sin(15 * x + 8 * z + phase) * Math.cos(15 * y - 5 * z)
    for (const [a, b, c, w] of craters) {
      const q = ((x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2) / (w * w)
      if (q < 1.5) radius += 0.045 * Math.exp(-16 * (q - 0.94) ** 2) - 0.165 * Math.max(0, 1 - q) ** 2
    }
    points.setXYZ(i, x * radius * sx, y * radius * sy, z * radius * sz)
  }
  geometry.computeVertexNormals()
  return geometry
}

const vertexShader = `
varying vec3 p, n, ray, sun;
void main(){
  p=position;
  n=normalize(normalMatrix*normal);
  sun=mat3(viewMatrix)*normalize(vec3(-.77,.53,.21));
  vec4 cameraPoint=modelViewMatrix*vec4(p,1.);
  ray=-cameraPoint.xyz;
  gl_Position=projectionMatrix*cameraPoint;
}`
const fragmentShader = `
varying vec3 p, n, ray, sun;
uniform vec3 tint, edge;
uniform float seed;
float hash(vec3 q){
  q=fract(q*.1031);
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise(vec3 q){
  vec3 i=floor(q), f=fract(q);
  f=f*f*(3.-2.*f);
  vec2 u=vec2(0.,1.);
  return mix(mix(mix(hash(i),hash(i+u.yxx),f.x),mix(hash(i+u.xyx),hash(i+u.yyx),f.x),f.y),
             mix(mix(hash(i+u.xxy),hash(i+u.yxy),f.x),mix(hash(i+u.xyy),hash(i+u.yyy),f.x),f.y),f.z);
}
void main(){
  vec3 q=p+vec3(seed,0.,-seed);
  float vein=noise(q*3.8);
  float grain=.5*noise(q*12.)+.32*noise(q*30.)+.18*noise(q*69.);
  float fault=1.-smoothstep(.0,.042,abs(vein+grain*.23-.58));
  vec3 normalV=normalize(n);
  float diffuse=max(0.,dot(normalV,sun)+.33*(grain-.5));
  float limb=pow(1.-clamp(dot(normalize(ray),normalV),0.,1.),2.75);
  vec3 stone=mix(tint,edge,.15+.21*vein);
  vec3 rock=stone*(.32+grain*.89+vein*.26-.26*fault);
  vec3 lit=rock*(vec3(.18,.18,.26)+vec3(1.12,1.07,1.)*diffuse);
  lit+=vec3(.13,.17,.34)*max(0.,dot(normalV,-sun));
  lit+=edge*.19*fault*grain + limb*(edge*.34+.12);
  lit+=vec3(.19,.14,.10)*pow(diffuse,6.)*grain;
  gl_FragColor=vec4(lit,1.);
}`

export function makeAsteroids(renderer) {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(45, 1, 0.05, 50)
  const meshes = new Map()
  const bases = [2, 5, 9].map((detail) => new T.IcosahedronGeometry(1, detail))
  const tint = (hex) => new T.Color(hex).convertLinearToSRGB()
  function release(key, mesh) {
    scene.remove(mesh)
    mesh.geometry.dispose()
    mesh.material.dispose()
    meshes.delete(key)
  }
  function render(frame, view, time) {
    const { width, height } = view
    camera.position.copy(frame.eye)
    camera.up.copy(frame.up)
    camera.lookAt(frame.eye.x + frame.forward.x, frame.eye.y + frame.forward.y, frame.eye.z + frame.forward.z)
    camera.fov = (360 / Math.PI) * Math.atan(height / (2 * frame.lens))
    camera.setViewOffset(width, height, width / 2 - frame.cx, height / 2 - frame.cy, width, height)
    const visible = new Set()
    for (const { body, r } of frame.rocks) {
      const { star, rock } = body
      const key = star.key
      visible.add(key)
      let mesh = meshes.get(key)
      const level = r < 8 ? 0 : r < 20 || view.quality === 'low' ? 1 : 2
      if (!mesh) {
        const material = new T.ShaderMaterial({
          vertexShader,
          fragmentShader,
          uniforms: {
            tint: { value: tint(rock.tone) },
            edge: { value: tint(star.color) },
            seed: { value: rock.phase },
          },
        })
        mesh = new T.Mesh(sculpt(bases[level], rock), material)
        meshes.set(key, mesh)
        scene.add(mesh)
        mesh.userData.level = level
      } else if (level > mesh.userData.level) {
        mesh.geometry.dispose()
        mesh.geometry = sculpt(bases[level], rock)
        mesh.userData.level = level
      }
      mesh.scale.setScalar(rock.size)
      mesh.position.copy(body)
      mesh.rotation.set(
        rock.phase * 0.7 + time * rock.speed * 0.31,
        rock.phase + time * rock.speed,
        rock.phase * 2,
      )
    }
    for (const [key, mesh] of meshes) if (!visible.has(key)) release(key, mesh)
    renderer.render(scene, camera)
  }
  function dispose() {
    for (const [key, mesh] of meshes) release(key, mesh)
    bases.forEach((base) => base.dispose())
  }
  return { render, dispose }
}
