/* ==========================================================================
   fluid.js — 墨 · 水
   A compact WebGL2 fluid solver for ink (semi-Lagrangian advection, vorticity
   confinement, Jacobi pressure projection). Falls back to a Canvas 2D ink
   trail when WebGL2 float render targets are unavailable.

   Coordinates passed to move()/down()/burst() are normalized CSS pixels:
   x → 0..1 (left→right), y → 0..1 (top→bottom).
   ========================================================================== */

const VERT = `#version 300 es
precision highp float;
in vec2 aPosition;
out vec2 vUv;
void main () {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const FRAG_COPY = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 o;
uniform sampler2D uTexture;
void main () { o = texture(uTexture, vUv); }`;

const FRAG_CLEAR = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 o;
uniform sampler2D uTexture;
uniform float uValue;
void main () { o = uValue * texture(uTexture, vUv); }`;

const FRAG_SPLAT = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 o;
uniform sampler2D uTarget;
uniform float aspectRatio;
uniform vec3 color;
uniform vec2 point;
uniform float radius;
void main () {
  vec2 p = vUv - point.xy;
  p.x *= aspectRatio;
  vec3 s = exp(-dot(p, p) / radius) * color;
  vec3 base = texture(uTarget, vUv).xyz;
  o = vec4(base + s, 1.0);
}`;

const FRAG_ADVECTION = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 o;
uniform sampler2D uVelocity;
uniform sampler2D uSource;
uniform vec2 texelSize;
uniform float dt;
uniform float dissipation;
void main () {
  vec2 coord = vUv - dt * texture(uVelocity, vUv).xy * texelSize;
  vec4 result = texture(uSource, coord);
  float decay = 1.0 + dissipation * dt;
  o = result / decay;
}`;

const FRAG_DIVERGENCE = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 o;
uniform sampler2D uVelocity;
uniform vec2 texelSize;
void main () {
  float L = texture(uVelocity, vUv - vec2(texelSize.x, 0.0)).x;
  float R = texture(uVelocity, vUv + vec2(texelSize.x, 0.0)).x;
  float T = texture(uVelocity, vUv + vec2(0.0, texelSize.y)).y;
  float B = texture(uVelocity, vUv - vec2(0.0, texelSize.y)).y;
  float div = 0.5 * (R - L + T - B);
  o = vec4(div, 0.0, 0.0, 1.0);
}`;

const FRAG_CURL = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 o;
uniform sampler2D uVelocity;
uniform vec2 texelSize;
void main () {
  float L = texture(uVelocity, vUv - vec2(texelSize.x, 0.0)).y;
  float R = texture(uVelocity, vUv + vec2(texelSize.x, 0.0)).y;
  float T = texture(uVelocity, vUv + vec2(0.0, texelSize.y)).x;
  float B = texture(uVelocity, vUv - vec2(0.0, texelSize.y)).x;
  float vorticity = R - L - T + B;
  o = vec4(0.5 * vorticity, 0.0, 0.0, 1.0);
}`;

const FRAG_VORTICITY = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 o;
uniform sampler2D uVelocity;
uniform sampler2D uCurl;
uniform vec2 texelSize;
uniform float curl;
uniform float dt;
void main () {
  float L = texture(uCurl, vUv - vec2(texelSize.x, 0.0)).x;
  float R = texture(uCurl, vUv + vec2(texelSize.x, 0.0)).x;
  float T = texture(uCurl, vUv + vec2(0.0, texelSize.y)).x;
  float B = texture(uCurl, vUv - vec2(0.0, texelSize.y)).x;
  float C = texture(uCurl, vUv).x;
  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  force /= length(force) + 0.0001;
  force *= curl * C;
  force.y *= -1.0;
  vec2 velocity = texture(uVelocity, vUv).xy;
  velocity += force * dt;
  velocity = clamp(velocity, -1000.0, 1000.0);
  o = vec4(velocity, 0.0, 1.0);
}`;

const FRAG_PRESSURE = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 o;
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
uniform vec2 texelSize;
void main () {
  float L = texture(uPressure, vUv - vec2(texelSize.x, 0.0)).x;
  float R = texture(uPressure, vUv + vec2(texelSize.x, 0.0)).x;
  float T = texture(uPressure, vUv + vec2(0.0, texelSize.y)).x;
  float B = texture(uPressure, vUv - vec2(0.0, texelSize.y)).x;
  float divergence = texture(uDivergence, vUv).x;
  float pressure = (L + R + B + T - divergence) * 0.25;
  o = vec4(pressure, 0.0, 0.0, 1.0);
}`;

const FRAG_GRADIENT = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 o;
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
uniform vec2 texelSize;
void main () {
  float L = texture(uPressure, vUv - vec2(texelSize.x, 0.0)).x;
  float R = texture(uPressure, vUv + vec2(texelSize.x, 0.0)).x;
  float T = texture(uPressure, vUv + vec2(0.0, texelSize.y)).x;
  float B = texture(uPressure, vUv - vec2(0.0, texelSize.y)).x;
  vec2 velocity = texture(uVelocity, vUv).xy;
  velocity -= vec2(R - L, T - B);
  o = vec4(velocity, 0.0, 1.0);
}`;

const FRAG_DISPLAY = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 o;
uniform sampler2D uTexture;
uniform vec3 uInk;
uniform vec3 uRed;
uniform float uExposure;
void main () {
  vec4 d = texture(uTexture, vUv);
  float dk = max(d.r, 0.0);
  float rd = max(d.g, 0.0);
  float aB = 1.0 - exp(-dk * uExposure);
  float aR = 1.0 - exp(-rd * uExposure);
  float a = 1.0 - (1.0 - aB) * (1.0 - aR * 0.94);
  vec3 col = mix(uInk, uRed, clamp(aR / max(aB + aR, 0.0001), 0.0, 1.0));
  o = vec4(col * a, a);
}`;

const INK = [0.078, 0.067, 0.052];
const RED = [0.80, 0.21, 0.15];

function isMobileViewport() {
  return window.matchMedia('(max-width: 760px)').matches ||
    (navigator.maxTouchPoints > 1 && window.innerWidth < 1024);
}

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error('Shader compile failed: ' + log);
  }
  return shader;
}

class Program {
  constructor(gl, vs, fs) {
    this.gl = gl;
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vs));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(program, 0, 'aPosition');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program);
      throw new Error('Program link failed: ' + log);
    }
    this.program = program;
    this.uniforms = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(program, i);
      if (info) this.uniforms[info.name] = gl.getUniformLocation(program, info.name);
    }
  }
  bind() { this.gl.useProgram(this.program); }
}

function createFBO(gl, w, h, internalFormat, format, type, filter) {
  gl.activeTexture(gl.TEXTURE0);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, type, null);

  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    throw new Error('Framebuffer incomplete: 0x' + status.toString(16));
  }
  gl.viewport(0, 0, w, h);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);

  return {
    texture, fbo, width: w, height: h,
    texelSizeX: 1 / w, texelSizeY: 1 / h,
    attach(unit) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      return unit;
    },
  };
}

class DoubleFBO {
  constructor(gl, w, h, internalFormat, format, type, filter) {
    this.gl = gl;
    this.width = w; this.height = h;
    this.texelSizeX = 1 / w; this.texelSizeY = 1 / h;
    this.a = createFBO(gl, w, h, internalFormat, format, type, filter);
    this.b = createFBO(gl, w, h, internalFormat, format, type, filter);
    this.read = this.a;
    this.write = this.b;
  }
  swap() { const t = this.read; this.read = this.write; this.write = t; }
}

/* ==========================================================================
   InkFluid — WebGL2 implementation
   ========================================================================== */
export class InkFluid {
  constructor(canvas, options = {}) {
    this.kind = 'webgl2';
    this.canvas = canvas;
    this.opts = Object.assign({
      simRes: 128,
      dyeRes: 640,
      pressureIterations: 20,
      curl: 26,
      velocityDissipation: 0.22,
      densityDissipation: 0.72,
      pressureDissipation: 0.8,
      splatForce: 6000,
      moveRadius: 0.0013,
      moveDye: 0.09,
      dropRadius: 0.0055,
      dropDye: 0.85,
      exposure: 2.1,
      ambient: false,
      ambientMin: 2.2,
      ambientMax: 4.2,
    }, options);

    if (isMobileViewport()) {
      this.opts.simRes = 96;
      this.opts.dyeRes = Math.min(this.opts.dyeRes, 384);
      this.opts.pressureIterations = 16;
    }

    const gl = canvas.getContext('webgl2', {
      alpha: true, depth: false, stencil: false, antialias: false,
      premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 unavailable');
    if (!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) {
      throw new Error('Float render targets unavailable');
    }
    gl.getExtension('OES_texture_float_linear');

    this.gl = gl;
    this.ink = INK.slice();
    this.red = RED.slice();
    this.pen = 'black';
    this.running = false;
    this.lost = false;
    this._raf = 0;
    this._last = 0;
    this._pending = null;
    this._drag = false;
    this._lastPos = null;
    this._ambientTimer = 0;
    this._ambientNext = 0.6;
    this._frameStats = { fps: 0 };

    this._initGL();
    this.resize();

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
      this.stop();
    });
  }

  _initGL() {
    const gl = this.gl;
    const cfg = this.opts;

    this.programs = {
      copy: new Program(gl, VERT, FRAG_COPY),
      clear: new Program(gl, VERT, FRAG_CLEAR),
      splat: new Program(gl, VERT, FRAG_SPLAT),
      advection: new Program(gl, VERT, FRAG_ADVECTION),
      divergence: new Program(gl, VERT, FRAG_DIVERGENCE),
      curl: new Program(gl, VERT, FRAG_CURL),
      vorticity: new Program(gl, VERT, FRAG_VORTICITY),
      pressure: new Program(gl, VERT, FRAG_PRESSURE),
      gradient: new Program(gl, VERT, FRAG_GRADIENT),
      display: new Program(gl, VERT, FRAG_DISPLAY),
    };

    // fullscreen quad
    this._quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this._quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
    this._idx = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._idx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(0);
    gl.disable(gl.BLEND);

    const simW = cfg.simRes;
    const simH = Math.max(32, Math.round(cfg.simRes * 0.72));
    const dyeW = cfg.dyeRes;
    const dyeH = Math.max(64, Math.round(cfg.dyeRes * 0.72));
    const internalFormat = gl.RGBA16F;
    const format = gl.RGBA;
    const type = gl.HALF_FLOAT;
    const filter = gl.LINEAR;

    this.simW = simW; this.simH = simH;
    this.dyeW = dyeW; this.dyeH = dyeH;

    this.velocity = new DoubleFBO(gl, simW, simH, internalFormat, format, type, filter);
    this.dye = new DoubleFBO(gl, dyeW, dyeH, internalFormat, format, type, filter);
    this.divergence = createFBO(gl, simW, simH, internalFormat, format, type, gl.NEAREST);
    this.curl = createFBO(gl, simW, simH, internalFormat, format, type, gl.NEAREST);
    this.pressure = new DoubleFBO(gl, simW, simH, internalFormat, format, type, gl.NEAREST);
  }

  resize() {
    const c = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.6);
    const w = Math.max(1, Math.round(c.clientWidth * dpr));
    const h = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) {
      c.width = w; c.height = h;
    }
  }

  _blit(target) {
    const gl = this.gl;
    if (target == null) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.width, target.height);
    }
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
  }

  _splat(x, y, dx, dy, colorVec, radius) {
    const gl = this.gl;
    const p = this.programs.splat;
    p.bind();
    gl.uniform1f(p.uniforms.aspectRatio, this.canvas.width / this.canvas.height);
    gl.uniform2f(p.uniforms.point, x, y);
    gl.uniform1f(p.uniforms.radius, radius);

    // velocity
    gl.uniform1i(p.uniforms.uTarget, this.velocity.read.attach(0));
    gl.uniform3f(p.uniforms.color, dx, dy, 0.0);
    this._blit(this.velocity.write);
    this.velocity.swap();

    // dye
    gl.uniform1i(p.uniforms.uTarget, this.dye.read.attach(0));
    gl.uniform3f(p.uniforms.color, colorVec[0], colorVec[1], 0.0);
    this._blit(this.dye.write);
    this.dye.swap();
  }

  /* ---- public interaction API (coords: x,y in 0..1, y down) ---- */

  setPen(pen) { this.pen = pen === 'red' ? 'red' : 'black'; }

  move(nx, ny) {
    const aspect = this.canvas.width / this.canvas.height;
    const tx = nx, ty = 1 - ny;
    if (!this._pending) this._pending = { tx, ty, down: this._drag };
    else this._pending.tx = tx, this._pending.ty = ty;
    this._cursor = { nx, ny };
    void aspect;
  }

  down(nx, ny) {
    this._drag = true;
    this._lastPos = { tx: nx, ty: 1 - ny };
    this.burst(nx, ny, {
      amount: this.opts.dropDye,
      radius: this.opts.dropRadius,
      force: 260,
    });
  }

  up() {
    this._drag = false;
    this._lastPos = null;
    this._pending = null;
  }

  /** A drop of ink with a soft radial push. */
  burst(nx, ny, opts = {}) {
    const aspect = this.canvas.width / this.canvas.height;
    const tx = nx, ty = 1 - ny;
    const amount = opts.amount ?? this.opts.dropDye;
    const radius = opts.radius ?? this.opts.dropRadius;
    const force = opts.force ?? 200;
    const dye = this.pen === 'red' ? [0, amount] : [amount, 0];

    this._splat(tx, ty, (Math.random() - 0.5) * force * 0.3, (Math.random() - 0.5) * force * 0.3, dye, radius);

    if (opts.swirl !== 0) {
      const rings = 7;
      const ringR = 0.045;
      const strength = opts.swirl ?? force;
      for (let i = 0; i < rings; i++) {
        const a = (i / rings) * Math.PI * 2 + Math.random() * 0.5;
        const px = tx + (Math.cos(a) * ringR) / Math.max(aspect, 1);
        const py = ty + Math.sin(a) * ringR;
        const s = strength * (0.55 + Math.random() * 0.5);
        this._splat(px, py, -Math.sin(a) * s, Math.cos(a) * s, [0, 0], 0.0035);
      }
    }
  }

  /** Random living drop — keeps the water moving when nobody touches it. */
  ambientDrop() {
    const nx = 0.22 + Math.random() * 0.56;
    const ny = 0.3 + Math.random() * 0.4;
    const prev = this.pen;
    // ambient ink is always black; drop a soft bloom + slow vortex
    const aspect = this.canvas.width / this.canvas.height;
    const tx = nx, ty = 1 - ny;
    this._splat(tx, ty, 0, 0, [0.9, 0], 0.0045);
    const rings = 6;
    const ringR = 0.055;
    for (let i = 0; i < rings; i++) {
      const a = (i / rings) * Math.PI * 2 + Math.random();
      const px = tx + (Math.cos(a) * ringR) / Math.max(aspect, 1);
      const py = ty + Math.sin(a) * ringR;
      const s = 120 + Math.random() * 160;
      this._splat(px, py, -Math.sin(a) * s, Math.cos(a) * s, [0, 0], 0.005);
    }
    this.pen = prev;
  }

  clear() {
    const gl = this.gl;
    const p = this.programs.clear;
    p.bind();
    gl.uniform1f(p.uniforms.uValue, 0.0);
    gl.uniform1i(p.uniforms.uTexture, this.dye.read.attach(0));
    this._blit(this.dye.write);
    this.dye.swap();
    gl.uniform1i(p.uniforms.uTexture, this.dye.read.attach(0));
    this._blit(this.dye.write);
    this.dye.swap();
    gl.uniform1i(p.uniforms.uTexture, this.velocity.read.attach(0));
    this._blit(this.velocity.write);
    this.velocity.swap();
    gl.uniform1i(p.uniforms.uTexture, this.velocity.read.attach(0));
    this._blit(this.velocity.write);
    this.velocity.swap();
    this._drag = false;
    this._pending = null;
    this._lastPos = null;
    this._cursor = null;
  }

  /* ---- simulation ---- */

  _applyPending(dt) {
    const pend = this._pending;
    if (!pend) return;
    this._pending = null;
    const aspect = this.canvas.width / this.canvas.height;
    const tx = pend.tx, ty = pend.ty;

    if (this._lastPos) {
      let dx = tx - this._lastPos.tx;
      let dy = ty - this._lastPos.ty;
      if (aspect < 1) dx *= aspect;
      if (aspect > 1) dy /= aspect;
      dx *= this.opts.splatForce;
      dy *= this.opts.splatForce;

      const moving = Math.abs(dx) + Math.abs(dy) > 0.4;
      if (moving) {
        const isRed = this.pen === 'red';
        const mag = Math.min(1, Math.hypot(dx, dy) / 3000);
        const amount = this.opts.moveDye * (0.45 + mag * 1.3) * (pend.down ? 1.6 : 1);
        const dye = isRed ? [0, amount] : [amount, 0];
        const radius = pend.down ? this.opts.moveRadius * 1.7 : this.opts.moveRadius;
        // interpolate intermediate points for fast strokes
        const steps = Math.min(4, Math.max(1, Math.ceil(Math.hypot(dx, dy) / 900)));
        for (let i = 1; i <= steps; i++) {
          const k = i / steps;
          const px = this._lastPos.tx + (tx - this._lastPos.tx) * k;
          const py = this._lastPos.ty + (ty - this._lastPos.ty) * k;
          this._splat(px, py, dx / steps, dy / steps, [dye[0] / steps, dye[1] / steps], radius);
        }
      }
    }
    this._lastPos = { tx, ty };
    void dt;
  }

  _step(dt) {
    const gl = this.gl;
    const cfg = this.opts;
    const simTexel = [1 / this.simW, 1 / this.simH];
    let p;

    gl.disable(gl.BLEND);

    // curl
    p = this.programs.curl; p.bind();
    gl.uniform2f(p.uniforms.texelSize, simTexel[0], simTexel[1]);
    gl.uniform1i(p.uniforms.uVelocity, this.velocity.read.attach(0));
    this._blit(this.curl);

    // vorticity confinement
    p = this.programs.vorticity; p.bind();
    gl.uniform2f(p.uniforms.texelSize, simTexel[0], simTexel[1]);
    gl.uniform1i(p.uniforms.uVelocity, this.velocity.read.attach(0));
    gl.uniform1i(p.uniforms.uCurl, this.curl.attach(1));
    gl.uniform1f(p.uniforms.curl, cfg.curl);
    gl.uniform1f(p.uniforms.dt, dt);
    this._blit(this.velocity.write);
    this.velocity.swap();

    // divergence
    p = this.programs.divergence; p.bind();
    gl.uniform2f(p.uniforms.texelSize, simTexel[0], simTexel[1]);
    gl.uniform1i(p.uniforms.uVelocity, this.velocity.read.attach(0));
    this._blit(this.divergence);

    // decay pressure
    p = this.programs.clear; p.bind();
    gl.uniform1i(p.uniforms.uTexture, this.pressure.read.attach(0));
    gl.uniform1f(p.uniforms.uValue, cfg.pressureDissipation);
    this._blit(this.pressure.write);
    this.pressure.swap();

    // pressure solve
    p = this.programs.pressure; p.bind();
    gl.uniform2f(p.uniforms.texelSize, simTexel[0], simTexel[1]);
    gl.uniform1i(p.uniforms.uDivergence, this.divergence.attach(0));
    for (let i = 0; i < cfg.pressureIterations; i++) {
      gl.uniform1i(p.uniforms.uPressure, this.pressure.read.attach(1));
      this._blit(this.pressure.write);
      this.pressure.swap();
    }

    // subtract gradient
    p = this.programs.gradient; p.bind();
    gl.uniform2f(p.uniforms.texelSize, simTexel[0], simTexel[1]);
    gl.uniform1i(p.uniforms.uPressure, this.pressure.read.attach(0));
    gl.uniform1i(p.uniforms.uVelocity, this.velocity.read.attach(1));
    this._blit(this.velocity.write);
    this.velocity.swap();

    // advect velocity
    p = this.programs.advection; p.bind();
    gl.uniform2f(p.uniforms.texelSize, simTexel[0], simTexel[1]);
    gl.uniform1i(p.uniforms.uVelocity, this.velocity.read.attach(0));
    gl.uniform1i(p.uniforms.uSource, this.velocity.read.attach(0));
    gl.uniform1f(p.uniforms.dt, dt);
    gl.uniform1f(p.uniforms.dissipation, cfg.velocityDissipation);
    this._blit(this.velocity.write);
    this.velocity.swap();

    // advect dye
    gl.uniform2f(p.uniforms.texelSize, simTexel[0], simTexel[1]);
    gl.uniform1i(p.uniforms.uVelocity, this.velocity.read.attach(0));
    gl.uniform1i(p.uniforms.uSource, this.dye.read.attach(1));
    gl.uniform1f(p.uniforms.dt, dt);
    gl.uniform1f(p.uniforms.dissipation, cfg.densityDissipation);
    this._blit(this.dye.write);
    this.dye.swap();

    // display
    p = this.programs.display; p.bind();
    gl.uniform1i(p.uniforms.uTexture, this.dye.read.attach(0));
    gl.uniform3f(p.uniforms.uInk, this.ink[0], this.ink[1], this.ink[2]);
    gl.uniform3f(p.uniforms.uRed, this.red[0], this.red[1], this.red[2]);
    gl.uniform1f(p.uniforms.uExposure, cfg.exposure);
    this._blit(null);
  }

  _frame = (now) => {
    if (!this.running || this.lost) return;
    this._raf = requestAnimationFrame(this._frame);

    const dt = Math.min(0.0166, Math.max(0.001, (now - this._last) / 1000 || 0.016));
    this._last = now;

    this._applyPending(dt);

    if (this.opts.ambient) {
      this._ambientTimer += dt;
      if (this._ambientTimer > this._ambientNext) {
        this._ambientTimer = 0;
        this._ambientNext = this.opts.ambientMin + Math.random() * (this.opts.ambientMax - this.opts.ambientMin);
        this.ambientDrop();
      }
    }

    this._step(dt);
  };

  start() {
    if (this.running || this.lost) return;
    this.running = true;
    this._last = performance.now();
    this._raf = requestAnimationFrame(this._frame);
  }

  stop() {
    this.running = false;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = 0;
  }

  destroy() {
    this.stop();
    const gl = this.gl;
    if (gl && gl.isContextLost && !gl.isContextLost()) {
      const ext = gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    }
  }
}

/* ==========================================================================
   Ink2D — Canvas 2D fallback (soft ink blooms drifting in a curl field)
   ========================================================================== */
export class Ink2D {
  constructor(canvas, options = {}) {
    this.kind = '2d';
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.opts = Object.assign({ ambient: false, ambientMin: 2.2, ambientMax: 4.2 }, options);
    this.pen = 'black';
    this.running = false;
    this.blobs = [];
    this._lastPos = null;
    this._drag = false;
    this._raf = 0;
    this._last = 0;
    this._ambientTimer = 0;
    this._ambientNext = 1.2;
    this.resize();
  }

  resize() {
    const c = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.6);
    const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  }

  setPen(pen) { this.pen = pen === 'red' ? 'red' : 'black'; }

  _color(a) { return this.pen === 'red' ? `rgba(198,58,43,${a})` : `rgba(23,20,15,${a})`; }

  _addBlob(nx, ny, r, a) {
    const w = this.canvas.width, h = this.canvas.height;
    const aspect = w / h;
    this.blobs.push({
      x: nx * w, y: ny * h,
      vx: (Math.random() - 0.5) * 0.5, vy: (Math.random() - 0.5) * 0.5,
      r: r * Math.min(w, h) * 0.5,
      a, life: 1, decay: 0.16 + Math.random() * 0.1,
      aspect,
    });
    if (this.blobs.length > 240) this.blobs.splice(0, this.blobs.length - 240);
  }

  move(nx, ny) {
    if (!this._lastPos) { this._lastPos = { nx, ny }; return; }
    const dx = nx - this._lastPos.nx, dy = ny - this._lastPos.ny;
    const dist = Math.hypot(dx, dy);
    this._lastPos = { nx, ny };
    if (dist < 0.002 && !this._drag) return;
    const n = Math.min(5, Math.max(1, Math.ceil(dist / 0.012)));
    for (let i = 1; i <= n; i++) {
      this._addBlob(nx - dx * (1 - i / n), ny - dy * (1 - i / n), 0.09 + Math.min(0.12, dist * 2), this._drag ? 0.2 : 0.1);
    }
  }

  down(nx, ny) {
    this._drag = true;
    this._lastPos = { nx, ny };
    this._addBlob(nx, ny, 0.38, 0.55);
    for (let i = 0; i < 5; i++) this._addBlob(nx + (Math.random() - 0.5) * 0.1, ny + (Math.random() - 0.5) * 0.1, 0.22, 0.28);
  }

  up() { this._drag = false; this._lastPos = null; }

  burst(nx, ny, opts = {}) {
    this._addBlob(nx, ny, 0.4, opts.amount ? Math.min(0.6, opts.amount) : 0.5);
  }

  ambientDrop() {
    this._addBlob(0.22 + Math.random() * 0.56, 0.3 + Math.random() * 0.4, 0.34, 0.3);
  }

  clear() {
    this.blobs.length = 0;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  _frame = (now) => {
    if (!this.running) return;
    this._raf = requestAnimationFrame(this._frame);
    const dt = Math.min(0.05, (now - this._last) / 1000 || 0.016);
    this._last = now;
    const c = this.canvas, ctx = this.ctx;
    const w = c.width, h = c.height;

    if (this.opts.ambient) {
      this._ambientTimer += dt;
      if (this._ambientTimer > this._ambientNext) {
        this._ambientTimer = 0;
        this._ambientNext = this.opts.ambientMin + Math.random() * (this.opts.ambientMax - this.opts.ambientMin);
        this.ambientDrop();
      }
    }

    // fade everything slightly (destination-out)
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = `rgba(0,0,0,${Math.min(1, dt * 0.55)})`;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';

    const t = now * 0.0002;
    for (const b of this.blobs) {
      // cheap curl-ish drift
      const swirl = Math.sin(b.y * 0.004 + t * 6) * Math.cos(b.x * 0.003 - t * 4);
      b.vx += Math.cos(b.y * 0.006 + t * 5) * swirl * 6 * dt;
      b.vy += Math.sin(b.x * 0.006 - t * 5) * swirl * 6 * dt;
      b.vx *= 0.985; b.vy *= 0.985;
      b.x += b.vx; b.y += b.vy;
      b.life -= b.decay * dt;
      if (b.life <= 0) continue;
      const r = b.r * (1.6 - b.life * 0.6);
      const g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, r);
      g.addColorStop(0, this._color(0.5 * b.life * (b.a + 0.05)));
      g.addColorStop(0.55, this._color(0.22 * b.life * (b.a + 0.05)));
      g.addColorStop(1, this._color(0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(b.x, b.y, r, 0, Math.PI * 2); ctx.fill();
    }
    this.blobs = this.blobs.filter((b) => b.life > 0);
  };

  start() {
    if (this.running) return;
    this.running = true;
    this._last = performance.now();
    this._raf = requestAnimationFrame(this._frame);
  }
  stop() { this.running = false; if (this._raf) cancelAnimationFrame(this._raf); this._raf = 0; }
  destroy() { this.stop(); }
}

export function createInk(canvas, options = {}) {
  try {
    return new InkFluid(canvas, options);
  } catch (err) {
    console.warn('[yin] WebGL2 ink unavailable, falling back to Canvas 2D:', err && err.message);
    return new Ink2D(canvas, options);
  }
}
