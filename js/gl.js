// WebGL2 renderer. Draws one set of dots that can sit anywhere between two layouts (A and B),
// plus the coloured ground behind them. A wavy "stain line" splits the screen: everything above
// it uses layout A's colours, everything below uses layout B's.

const WAVE = `
uniform float uLine, uAmp, uTime;
float edge(float x) {
  return uLine + uAmp * (sin(x * .0062 + uTime * .9) * 9. + sin(x * .017 - uTime * 1.4) * 4.);
}`;

const GROUND_VS = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2. - 1., 0., 1.);
}`;

const GROUND_FS = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uDpr, uScroll;
uniform vec3 uGroundA, uGroundB, uFibreA, uFibreB;
out vec4 o;
${WAVE}
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;
  float d = p.y - edge(p.x);
  float below = smoothstep(-.6, .6, d);
  // Tissue fibres: noise stretched along a bent axis
  vec2 q = (p + vec2(0., uScroll)) * .004;
  float bend = noise(q * .9);
  vec2 r = vec2(q.x + bend * 2.2, q.y * 5. + bend * 9.);
  float fibre = smoothstep(.35, .95, noise(r) * .65 + noise(r * vec2(2.3, 3.1) + 7.) * .45);
  vec3 a = mix(uGroundA, uFibreA, fibre), b = mix(uGroundB, uFibreB, fibre);
  vec3 c = mix(a, b, below);
  // A denser rim where the stain is soaking in
  float rim = exp(-abs(d - 4.) * .16) * uAmp;
  c = mix(c, uFibreB, rim * .85);
  o = vec4(c, 1.);
}`;

const DOT_VS = `#version 300 es
precision highp float;
in vec3 aA, aB;
in vec4 aCA, aCB;
in vec2 aSeed;
uniform vec2 uRes, uOffA, uOffB, uMouse, uBrush;
uniform float uDpr, uT, uTime, uWobble, uGrow;
uniform vec3 uShock;
out vec4 vA, vB;
out float vPx;
flat out vec2 vSeed;
void main() {
  float d = aSeed.x * .45;
  float t = smoothstep(0., 1., clamp((uT - d) / .55, 0., 1.));
  vec2 a = aA.xy + uOffA, b = aB.xy + uOffB;
  vec2 p = mix(a, b, t);
  float mid = sin(3.14159 * t);
  vec2 way = b - a;
  p += vec2(-way.y, way.x) * .22 * mid * (aSeed.y - .5);
  p += mid * 38. * vec2(sin(p.y * .011 + aSeed.x * 5.), cos(p.x * .011 + aSeed.y * 5.));
  p += uWobble * vec2(sin(uTime * .8 + aSeed.x * 40.), cos(uTime * .7 + aSeed.y * 40.));

  // A moving cursor carries nearby dots along with it, each by a different amount
  vec2 q = (p - uMouse) / 62.;
  p += uBrush * exp(-dot(q, q)) * (.25 + aSeed.y);

  vec2 s = p - uShock.xy;
  float sl = length(s) + .001;
  float ring = exp(-pow((sl - uShock.z * 850.) / 70., 2.)) * exp(-uShock.z * 2.4);
  p += s / sl * ring * 34.;

  vPx = mix(aA.z, aB.z, t) * uDpr * uGrow;
  gl_PointSize = max(vPx, 1.);
  gl_Position = vec4(p.x / uRes.x * 2. * uDpr - 1., 1. - p.y / uRes.y * 2. * uDpr, 0., 1.);
  vA = aCA; vB = aCB; vSeed = aSeed;
}`;

const DOT_FS = `#version 300 es
precision highp float;
in vec4 vA, vB;
in float vPx;
flat in vec2 vSeed;
uniform vec2 uRes, uGlow, uHalo;
uniform float uDpr, uPass;
out vec4 o;
${WAVE}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;
  float below = step(edge(p.x), p.y);
  vec4 c = mix(vA, vB, below);
  float glow = mix(uGlow.x, uGlow.y, below);
  float halo = mix(uHalo.x, uHalo.y, below);

  // Each dot is a slightly squashed, turned nucleus
  vec2 u = gl_PointCoord * 2. - 1.;
  float an = vSeed.x * 6.283, cs = cos(an), sn = sin(an);
  u = mat2(cs, -sn, sn, cs) * u;
  u.y *= 1. + vSeed.y * .5;
  float r = length(u);
  float a;
  if (uPass > .5) {
    a = halo * smoothstep(1., .1, r);
  } else {
    float px = 2.4 / max(vPx, 1.);
    float solid = smoothstep(1., 1. - px, r);
    float soft = exp(-r * r * 3.2) * smoothstep(1., .7, r) * 1.15;
    a = mix(solid, soft, glow);
    float grain = sin(u.x * 9. + vSeed.x * 50.) * sin(u.y * 9. + vSeed.y * 50.);
    c.rgb *= 1. - (1. - glow) * smoothstep(5., 11., vPx) * (.16 * grain + .12 * smoothstep(.5, 1., r));
  }
  a *= c.a;
  o = vec4(c.rgb * a, a * (1. - glow * .12)); // a touch of light where glowing dots overlap
}`;

function program(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  ['aA', 'aB', 'aCA', 'aCB', 'aSeed'].forEach((n, i) => gl.bindAttribLocation(p, i, n));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const { name } = gl.getActiveUniform(p, i);
    u[name] = gl.getUniformLocation(p, name);
  }
  return { p, u };
}

export function createRenderer(canvas, n) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const ground = program(gl, GROUND_VS, GROUND_FS);
  const dots = program(gl, DOT_VS, DOT_FS);
  const emptyVao = gl.createVertexArray();
  const dotVao = gl.createVertexArray();
  const layouts = new Map();

  const seed = new Float32Array(n * 2).map(() => Math.random());
  gl.bindVertexArray(dotVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, seed, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(4);
  gl.vertexAttribPointer(4, 2, gl.FLOAT, false, 0, 0);
  for (let i = 0; i < 4; i++) gl.enableVertexAttribArray(i);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  let dpr = 1;
  let width = 1;
  let height = 1;

  return {
    canvas,
    resize(w, h) {
      dpr = Math.min(window.devicePixelRatio || 1, w > 1600 ? 1.5 : 2);
      width = w;
      height = h;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    },
    // pos: x, y, diameter per dot. col: r, g, b, a bytes per dot.
    upload(key, pos, col) {
      let l = layouts.get(key);
      if (!l) layouts.set(key, (l = { pos: gl.createBuffer(), col: gl.createBuffer() }));
      gl.bindBuffer(gl.ARRAY_BUFFER, l.pos);
      gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, l.col);
      gl.bufferData(gl.ARRAY_BUFFER, col, gl.DYNAMIC_DRAW);
    },
    draw(f) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      const shared = (u) => {
        gl.uniform2f(u.uRes, canvas.width, canvas.height);
        gl.uniform1f(u.uDpr, dpr);
        gl.uniform1f(u.uLine, f.line);
        gl.uniform1f(u.uAmp, f.amp);
        gl.uniform1f(u.uTime, f.time);
      };
      gl.useProgram(ground.p);
      gl.bindVertexArray(emptyVao);
      shared(ground.u);
      gl.uniform1f(ground.u.uScroll, f.scroll);
      gl.uniform3fv(ground.u.uGroundA, f.stainA.ground);
      gl.uniform3fv(ground.u.uGroundB, f.stainB.ground);
      gl.uniform3fv(ground.u.uFibreA, f.stainA.fibre);
      gl.uniform3fv(ground.u.uFibreB, f.stainB.fibre);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.useProgram(dots.p);
      gl.bindVertexArray(dotVao);
      const A = layouts.get(f.a);
      const B = layouts.get(f.b);
      const C = layouts.get(f.colourA ?? f.a);
      [[A.pos, 0], [B.pos, 1]].forEach(([b, i]) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 0, 0);
      });
      [[C.col, 2], [B.col, 3]].forEach(([b, i]) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.vertexAttribPointer(i, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      });
      const u = dots.u;
      shared(u);
      gl.uniform2f(u.uOffA, f.offA[0], f.offA[1]);
      gl.uniform2f(u.uOffB, f.offB[0], f.offB[1]);
      gl.uniform1f(u.uT, f.t);
      gl.uniform1f(u.uWobble, f.wobble);
      gl.uniform2f(u.uMouse, f.mouse[0], f.mouse[1]);
      gl.uniform2f(u.uBrush, f.brush[0], f.brush[1]);
      gl.uniform3f(u.uShock, f.shock[0], f.shock[1], f.shock[2]);
      gl.uniform2f(u.uGlow, f.stainA.glow, f.stainB.glow);
      gl.uniform2f(u.uHalo, f.stainA.halo, f.stainB.halo);
      if (f.stainA.halo + f.stainB.halo > 0) {
        gl.uniform1f(u.uPass, 1);
        gl.uniform1f(u.uGrow, 3.4);
        gl.drawArrays(gl.POINTS, 0, n);
      }
      gl.uniform1f(u.uPass, 0);
      gl.uniform1f(u.uGrow, 1);
      gl.drawArrays(gl.POINTS, 0, n);
    },
  };
}
