import * as T from 'three'
import { makeAsteroids } from './asteroids.js'
import { feature } from 'topojson-client'
import coastline from 'world-atlas/land-110m.json'
import { tau } from './sky.js'

// Equirectangular coastline mask. Mapping follows SphereGeometry's UV seam at 180°.
function earthMask() {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 512
  const c = canvas.getContext('2d')
  c.fillStyle = 'white'
  const geometry = feature(coastline, coastline.objects.land).features[0].geometry
  for (const polygon of geometry.coordinates) {
    c.beginPath()
    for (const ring of polygon) {
      ring.forEach(([lon, lat], i) =>
        c[i ? 'lineTo' : 'moveTo'](((lon + 180) * 1024) / 360, ((90 - lat) * 512) / 180),
      )
      c.closePath()
    }
    c.fill('evenodd')
  }
  return new T.CanvasTexture(canvas)
}
const vertexShader = `
varying vec3 normalV,pointV,sunLocal;
varying vec2 tex;
void main(){
  normalV=normalize(normalMatrix*normal);
  pointV=position;
  sunLocal=normalize(vec3(-.65,.68,.52)*mat3(modelViewMatrix));
  tex=uv;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`
const fragmentShader = `
varying vec3 normalV,pointV,sunLocal;
varying vec2 tex;
uniform vec3 tint;

uniform int kind;
uniform sampler2D land;
float random(vec3 p){
 p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);
}
float noise(vec3 p){
 vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
 vec2 a=vec2(0.,1.);
 return mix(mix(mix(random(i),random(i+a.yxx),f.x),mix(random(i+a.xyx),random(i+a.yyx),f.x),f.y),
 mix(mix(random(i+a.xxy),random(i+a.yxy),f.x),mix(random(i+a.xyy),random(i+a.yyy),f.x),f.y),f.z);
}
void main(){
 vec3 n=normalize(normalV),p=pointV;
 float light=max(0.,dot(n,normalize(vec3(-.65,.68,.52))));
 float rim=pow(1.-max(n.z,0.),2.5);
 float f=.55*noise(p*4.)+.26*noise(p*11.)+.13*noise(p*28.)+.06*noise(p*70.);
 float jet=noise(vec3(p.x*5.,p.y*36.,p.z*5.));
 float latitude=p.y+.05*(f-.5)+.016*(jet-.5);
 float ripple=.5+.5*sin(74.*latitude+.42*sin(p.x*6.));
 float stripes=.5+.5*sin(24.*latitude+.72*sin(13.*p.y)+.8*f);
 vec3 base=tint;
 if(kind==1){
   base=mix(vec3(.73,.52,.33),vec3(1.,.92,.74),stripes*.42+.39*f+.14*ripple);
   base*=1.-.21*smoothstep(.52,.98,abs(p.y));
   base+=vec3(.12,.105,.09)*(jet-.5);
 }else if(kind==2){
   base=mix(vec3(.58,.279,.16),vec3(1.,.87,.73),.74*stripes+.2*ripple+.13*f);
   float eye=length((p.xy-vec2(-.27,-.32))*vec2(4.5,9.5))+.18*f;
   base=mix(base,vec3(.97,.87,.72),step(.1,p.z)*(1.-smoothstep(.95,1.27,eye)));
   base=mix(base,vec3(.78,.28,.13)+f*.13,step(.1,p.z)*(1.-smoothstep(.66,1.,eye)));
 }else if(kind==3){
   base=mix(vec3(.32,.75,.78),vec3(.89,1.,1.),.22*f+.34*smoothstep(.1,.83,p.y)+.046*stripes);
 }else if(kind==4){
   base=mix(vec3(.13,.28,.78),vec3(.42,.78,1.),.56*f+.22*stripes+.08*ripple);
   base+=vec3(.44)*smoothstep(.79,.94,sin(latitude*15.)*.26+f);
   base*=1.-.39*step(.1,p.z)*(1.-smoothstep(.5,1.,length((p.xy-vec2(.28,-.18))*vec2(5.,12.))));
 }else{
   base=mix(vec3(.07,.31,.62),vec3(.29,.76,.52)+.2*f,texture2D(land,tex).a);
   base=mix(base,vec3(.91,.98,1.),smoothstep(.57,.72,f+.18*abs(p.y)));
 }
 vec3 rgb=base*(.28+.84*pow(light,.7))+.085*tint*(1.-light)+rim*(tint*.44+.24);
 if(kind!=5 && abs(sunLocal.y)>.01){
   float travel=-p.y/sunLocal.y;
   float d=length(p+sunLocal*travel);
   float shade=step(0.,travel)*smoothstep(1.3,1.36,d)*(1.-smoothstep(2.30,2.36,d));
   rgb*=1.-shade*(kind==1?.33:.10)*(.69+.31*smoothstep(.02,.04,abs(d-1.91)));
 }
 gl_FragColor=vec4(rgb,1.);
}`
const shades = { saturn: 1, jupiter: 2, uranus: 3, neptune: 4, earth: 5 }
function color(value) {
  return new T.Color(value).convertLinearToSRGB()
}
function geo(lat, lon) {
  const a = (lat * tau) / 360,
    b = (lon * tau) / 360
  return new T.Vector3(Math.cos(a) * Math.cos(b), Math.sin(a), -Math.cos(a) * Math.sin(b))
}
// All visible moons share one draw call and the planets' depth buffer.
// The ring remains translucent, so it can also tint the limb of a moon.
function moonField() {
  const geometry = new T.SphereGeometry(1, 16, 12)
  const material = new T.ShaderMaterial({
    vertexShader: `
      varying vec3 normalV, albedo;
      void main() {
        normalV = normalize(normalMatrix * normal);
        albedo = instanceColor;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec3 normalV, albedo;
      void main() {
        vec3 n = normalize(normalV);
        vec3 sun = normalize(vec3(-.65, .68, .52));
        float daylight = smoothstep(-.15, .95, dot(n, sun));
        float rim = pow(1. - max(n.z, 0.), 2.);
        float gleam = pow(max(0., dot(n, normalize(sun + vec3(0.,0.,1.)))), 12.);
        vec3 lit = mix(vec3(.085,.065,.16) + albedo * .1, albedo, daylight);
        gl_FragColor = vec4(lit + gleam * .24 + rim * (.18 + .45 * albedo), 1.);
      }`,
  })
  const mesh = new T.InstancedMesh(geometry, material, 216)
  mesh.frustumCulled = false
  mesh.count = 0
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  const matrix = new T.Matrix4(), tint = new T.Color()
  function update(moons) {
    mesh.count = Math.min(moons.length, mesh.instanceMatrix.count)
    for (let i = 0; i < mesh.count; i++) {
      const { world, size, color, intensity } = moons[i]
      matrix.makeScale(size, size, size).setPosition(world.x, -world.y, world.z)
      mesh.setMatrixAt(i, matrix)
      mesh.setColorAt(i, tint.set(color).convertLinearToSRGB().multiplyScalar(intensity))
    }
    if (mesh.count) {
      mesh.instanceMatrix.needsUpdate = true
      mesh.instanceColor.needsUpdate = true
    }
    mesh.visible = !!mesh.count
  }
  return { mesh, update }
}
export function makeSpace(canvas) {
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' })
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(45, 1, 0.1, 10000)
  const field = new T.Group(),
    land = earthMask()
  const moons = moonField()
  let belt
  field.add(moons.mesh)
  scene.add(field, new T.AmbientLight(0xffffff, 1.1))
  const light = new T.DirectionalLight(0xffeeef, 2.7)
  light.position.set(-4, 6, 3)
  scene.add(light)
  let bodies = [],
    id = '',
    points = [],
    quality = ''
  function clear() {
    field.remove(moons.mesh)
    field.traverse((obj) => {
      obj.geometry?.dispose()
      obj.material?.dispose()
    })
    field.clear()
    field.add(moons.mesh)
    bodies = []
    points = []
  }
  function build(n, index, stars, active) {
    if (n.type === 'beacon' || n.type === 'galaxy') return
    const group = new T.Group(),
      spin = new T.Group(),
      type = n.type
    field.add(group)
    group.add(spin)
    const qualityCount = n.miniature ? (quality === 'low' ? 16 : 32) : quality === 'low' ? 32 : quality === 'high' ? 96 : 64
    const body = new T.Mesh(
      new T.SphereGeometry(1, qualityCount, qualityCount / 2),
      new T.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: { tint: { value: color(n.color) }, kind: { value: shades[type] }, land: { value: land } },
      }),
    )
    spin.add(body)
    if (type !== 'earth') {
      const tilt = Math.asin(n.ratio)
      spin.rotation.order = 'ZXY'
      spin.rotation.z = -n.roll
      spin.rotation.x = tilt
      const saturn = type === 'saturn'
      const material = new T.ShaderMaterial({
        transparent: true,
        side: T.DoubleSide,
        depthWrite: false,
        vertexShader: `varying vec2 pt; varying vec3 relative;
          void main(){pt=position.xy;relative=mat3(modelViewMatrix)*position/length(modelViewMatrix[0].xyz);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader: `varying vec2 pt; varying vec3 relative;
          uniform vec3 tint;
          uniform float broad;
          uniform float miniature;
          void main(){
            float r=length(pt);
            float stripe=sin(r*102.);
            float band=.15+.19*stripe*stripe;
            float tracks=1.-smoothstep(.002,.022,min(abs(r-1.76),min(abs(r-2.07),abs(r-2.32))));
            float gap=smoothstep(.022,.045,abs(r-1.91));
            float a=mix(.055+band*.15,.3+band,broad)*gap+tracks*.6;
            // Smooth subpixel tracks as the camera pulls back.
            float footprint=clamp(fwidth(r)*3.,0.,1.);
            float coverage=1.-smoothstep(.03,.27,min(abs(r-1.76),abs(r-2.16)));
            a=mix(a,(.28+.45*broad)*coverage+.12,footprint*miniature);
            vec3 ray=normalize(vec3(-.65,.68,.52));
            float nearest=length(relative+ray*max(0.,-dot(relative,ray)));
            float sun=mix(.22,1.,smoothstep(.92,1.08,nearest))*(.79+.18*relative.z);
            gl_FragColor=vec4(mix(tint,vec3(1.),.45)*sun,a);
          }`,
        uniforms: {
          tint: { value: color(n.color) },
          miniature: { value:n.miniature ? 1 : 0 },
          broad: { value: saturn ? 1 : type === 'uranus' ? 0.32 : 0.13 },
        },
      })
      const ring = new T.Mesh(new T.RingGeometry(saturn ? 1.29 : 1.56, 2.36, n.miniature ? 64 : 192), material)
      ring.rotation.order = 'ZXY'
      ring.rotation.x = tilt - Math.PI / 2
      ring.rotation.z = -n.roll
      group.add(ring)
    } else {
      let prev
      for (const star of stars.filter((s) => s.coords).slice(0, 150)) {
        const v = geo(...star.coords)
        const dot = new T.Mesh(
          new T.SphereGeometry(0.035, 8, 6),
          new T.MeshBasicMaterial({ color: star === active ? '#ff8979' : '#fff8ac' }),
        )
        dot.position.copy(v).multiplyScalar(1.016)
        spin.add(dot)
        points.push({ dot, star })
        if (prev && prev.dot(v) > -0.995) {
          const arc = Array.from({ length: 29 }, (_, i) =>
            prev
              .clone()
              .lerp(v, i / 28)
              .normalize()
              .multiplyScalar(1.015 + 0.2 * Math.sin((Math.PI * i) / 28)),
          )
          spin.add(
            new T.Line(new T.BufferGeometry().setFromPoints(arc), new T.LineBasicMaterial({ color: '#ffdc8a' })),
          )
        }
        prev = v
      }
    }
    bodies.push({ group, spin, type, index })
  }
  return {
    resize(w, h, dpr) {
      renderer.setPixelRatio(dpr)
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    },
    renderBelt(frame, view, time) {
      belt ??= makeAsteroids(renderer)
      belt.render(frame, view, time)
    },
    render(nodes, v, time, stars, active, signature, satellites) {
      if (belt) {
        belt.dispose()
        belt = null
        id = ''
      }
      if (signature === id && !bodies.length) return []
      if (signature !== id) {
        clear()
        id = signature
        quality = v.quality
        nodes.forEach((n, i) => build(n, i, nodes.length === 1 ? stars : [], active))
      }
      camera.position.set(0, 0, v.dist)
      camera.setViewOffset(v.width, v.height, -v.dx, -v.dy, v.width, v.height)
      camera.zoom = v.zoom
      camera.updateProjectionMatrix()
      field.rotation.order = 'XYZ'
      field.rotation.set(v.pitch, v.yaw, 0)
      for (const { group, spin, type, index } of bodies) {
        const n = nodes[index]
        group.position.set(n.x, -n.y, n.z)
        group.scale.setScalar(n.r)
        spin.rotation.y =
          type === 'earth'
            ? active?.coords
              ? (-(90 + active.coords[1]) * tau) / 360
              : 2.9 + time * 0.032
            : v.spin ?? time * 0.059
      }
      moons.update(satellites)
      renderer.render(scene, camera)
      return points.flatMap(({ dot, star }) => {
        const point = dot.getWorldPosition(new T.Vector3())
        if (point.z < 0) return []
        point.project(camera)
        return [{ x: ((point.x + 1) * v.width) / 2, y: ((1 - point.y) * v.height) / 2, star }]
      })
    },
    dispose() {
      belt?.dispose()
      clear()
      moons.mesh.geometry.dispose()
      moons.mesh.material.dispose()
      moons.mesh.dispose()
      land.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
