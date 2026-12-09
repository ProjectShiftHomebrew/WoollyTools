// WebGL viewer for decoded Wii U BFRES models (see bfres-model.js).
// Orbit with drag, zoom with the wheel, pan with shift/right drag.

const VERTEX_SHADER = `
attribute vec3 aPosition;
attribute vec3 aNormal;
attribute vec2 aUv;
uniform mat4 uViewProjection;
uniform vec2 uSrtScale;
uniform float uSrtRotate;
uniform vec2 uSrtTranslate;
varying vec3 vNormal;
varying vec2 vUv;
void main() {
  vNormal = aNormal;
  vec2 scaled = aUv * uSrtScale;
  float c = cos(uSrtRotate);
  float s = sin(uSrtRotate);
  vUv = vec2(c * scaled.x - s * scaled.y, s * scaled.x + c * scaled.y) + uSrtTranslate;
  gl_Position = uViewProjection * vec4(aPosition, 1.0);
}`;

const FRAGMENT_SHADER = `
precision mediump float;
uniform vec3 uColor;
uniform float uLit;
uniform float uUseTexture;
uniform sampler2D uTexture;
varying vec3 vNormal;
varying vec2 vUv;
void main() {
  vec3 n = normalize(vNormal);
  float light = 0.35 + 0.65 * abs(dot(n, normalize(vec3(0.4, 0.8, 0.45))));
  vec4 albedo = uUseTexture > 0.5 ? texture2D(uTexture, vUv) : vec4(uColor, 1.0);
  if (uUseTexture > 0.5 && albedo.a < 0.1) discard;
  gl_FragColor = vec4(mix(albedo.rgb, albedo.rgb * light, uLit), 1.0);
}`;

/** Build a column-major perspective * view matrix for an orbit camera. */
export function orbitViewProjection({ yaw, pitch, distance, target, aspect, near, far }) {
  const eye = [
    target[0] + distance * Math.cos(pitch) * Math.sin(yaw),
    target[1] + distance * Math.sin(pitch),
    target[2] + distance * Math.cos(pitch) * Math.cos(yaw),
  ];
  const forward = target.map((value, index) => value - eye[index]);
  const fLength = Math.hypot(...forward) || 1;
  const f = forward.map((value) => value / fLength);
  const up = [0, 1, 0];
  let s = [f[1] * up[2] - f[2] * up[1], f[2] * up[0] - f[0] * up[2], f[0] * up[1] - f[1] * up[0]];
  const sLength = Math.hypot(...s) || 1;
  s = s.map((value) => value / sLength);
  const u = [s[1] * f[2] - s[2] * f[1], s[2] * f[0] - s[0] * f[2], s[0] * f[1] - s[1] * f[0]];
  const view = [
    s[0], u[0], -f[0], 0,
    s[1], u[1], -f[1], 0,
    s[2], u[2], -f[2], 0,
    -(s[0] * eye[0] + s[1] * eye[1] + s[2] * eye[2]),
    -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]),
    f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2], 1,
  ];
  const t = 1 / Math.tan(Math.PI / 8);
  const projection = [
    t / aspect, 0, 0, 0,
    0, t, 0, 0,
    0, 0, (far + near) / (near - far), -1,
    0, 0, (2 * far * near) / (near - far), 0,
  ];
  const out = new Float32Array(16);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += projection[k * 4 + row] * view[column * 4 + k];
      out[column * 4 + row] = sum;
    }
  }
  return out;
}

/** Deterministic, distinct colour per shape index. */
export function shapeColor(index) {
  const hue = (index * 137.508) % 360;
  const c = 0.55; const x = c * (1 - Math.abs(((hue / 60) % 2) - 1)); const m = 0.35;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x]
    : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return [r + m, g + m, b + m];
}

/** Line index list for wireframe display (each triangle edge once per triangle). */
export function triangleEdges(indices) {
  const lines = new Uint32Array((indices.length / 3) * 6);
  for (let triangle = 0, cursor = 0; triangle < indices.length; triangle += 3) {
    const a = indices[triangle]; const b = indices[triangle + 1]; const c = indices[triangle + 2];
    lines.set([a, b, b, c, c, a], cursor);
    cursor += 6;
  }
  return lines;
}

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || "Shader compile failed.");
  return shader;
}

export class BfresModelViewer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", { antialias: true }) || canvas.getContext("webgl", { antialias: true });
    if (!gl) throw new Error("WebGL is not available in this browser.");
    this.webgl2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
    if (!this.webgl2 && !gl.getExtension("OES_element_index_uint")) throw new Error("This browser lacks 32-bit WebGL index support.");
    this.gl = gl;
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "Shader link failed.");
    this.program = program;
    this.locations = {
      position: gl.getAttribLocation(program, "aPosition"),
      normal: gl.getAttribLocation(program, "aNormal"),
      uv: gl.getAttribLocation(program, "aUv"),
      srtScale: gl.getUniformLocation(program, "uSrtScale"),
      srtRotate: gl.getUniformLocation(program, "uSrtRotate"),
      srtTranslate: gl.getUniformLocation(program, "uSrtTranslate"),
      useTexture: gl.getUniformLocation(program, "uUseTexture"),
      texture: gl.getUniformLocation(program, "uTexture"),
      viewProjection: gl.getUniformLocation(program, "uViewProjection"),
      color: gl.getUniformLocation(program, "uColor"),
      lit: gl.getUniformLocation(program, "uLit"),
    };
    this.meshes = [];
    this.textures = new Map();
    this.showTextures = true;
    this.wireframe = false;
    this.camera = { yaw: 0.6, pitch: 0.35, distance: 3, target: [0, 0, 0], near: 0.01, far: 100 };
    this.bindControls();
  }

  bindControls() {
    let drag = null;
    this.canvas.addEventListener("contextmenu", (event) => event.preventDefault());
    this.canvas.addEventListener("pointerdown", (event) => {
      drag = { x: event.clientX, y: event.clientY, pan: event.shiftKey || event.button === 2 };
      this.canvas.setPointerCapture(event.pointerId);
    });
    this.canvas.addEventListener("pointermove", (event) => {
      if (!drag) return;
      const dx = event.clientX - drag.x; const dy = event.clientY - drag.y;
      drag.x = event.clientX; drag.y = event.clientY;
      if (drag.pan) {
        const scale = this.camera.distance * 0.0015;
        const { yaw } = this.camera;
        this.camera.target[0] -= (Math.cos(yaw) * dx) * scale;
        this.camera.target[2] += (Math.sin(yaw) * dx) * scale;
        this.camera.target[1] += dy * scale;
      } else {
        this.camera.yaw -= dx * 0.01;
        this.camera.pitch = Math.max(-1.55, Math.min(1.55, this.camera.pitch + dy * 0.01));
      }
      this.draw();
    });
    const end = () => { drag = null; };
    this.canvas.addEventListener("pointerup", end);
    this.canvas.addEventListener("pointercancel", end);
    this.canvas.addEventListener("wheel", (event) => {
      event.preventDefault();
      this.camera.distance = Math.max(this.camera.near * 2, this.camera.distance * Math.exp(event.deltaY * 0.001));
      this.draw();
    }, { passive: false });
  }

  clear() {
    const { gl } = this;
    for (const mesh of this.meshes) {
      gl.deleteBuffer(mesh.position); gl.deleteBuffer(mesh.normal); gl.deleteBuffer(mesh.uv);
      gl.deleteBuffer(mesh.triangles); gl.deleteBuffer(mesh.lines);
    }
    this.meshes = [];
    for (const texture of this.textures.values()) gl.deleteTexture(texture);
    this.textures.clear();
  }

  /** Upload a decoded model's shapes and frame the camera on its bounds. */
  setModel(model) {
    this.clear();
    const { gl } = this;
    model.shapes.forEach((shape, index) => {
      const position = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, position);
      gl.bufferData(gl.ARRAY_BUFFER, shape.positions, gl.DYNAMIC_DRAW);
      const normal = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, normal);
      gl.bufferData(gl.ARRAY_BUFFER, shape.normals || new Float32Array(shape.positions.length).fill(0.577), gl.DYNAMIC_DRAW);
      const uv = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, uv);
      gl.bufferData(gl.ARRAY_BUFFER, shape.uvs || new Float32Array((shape.positions.length / 3) * 2), gl.STATIC_DRAW);
      const material = model.materialData?.[shape.materialIndex];
      const triangles = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triangles);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, Uint32Array.from(shape.indices), gl.STATIC_DRAW);
      const lineIndices = triangleEdges(shape.indices);
      const lines = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, lines);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, lineIndices, gl.STATIC_DRAW);
      this.meshes.push({
        name: shape.name, shape, visible: true, color: shapeColor(index), position, normal, uv, triangles, lines,
        textureName: shape.uvs ? material?.albedo || null : null,
        wrap: material?.albedoWrap || ["repeat", "repeat"],
        srt: material?.texSrt || null,
        triangleCount: shape.indices.length, lineCount: lineIndices.length,
      });
    });
    const { min, max } = model.bounds;
    const valid = min.every(Number.isFinite) && max.every(Number.isFinite);
    const center = valid ? min.map((value, axis) => (value + max[axis]) / 2) : [0, 0, 0];
    const radius = valid ? Math.max(1e-3, Math.hypot(...max.map((value, axis) => value - min[axis])) / 2) : 1;
    this.camera = { yaw: 0.6, pitch: 0.35, distance: radius * 2.6, target: center, near: radius / 200, far: radius * 50 };
    this.draw();
  }

  /** Upload a decoded texture image (ImageBitmap/HTMLImageElement) under its BFRES texture name. */
  setTexture(name, image) {
    const { gl } = this;
    const mesh = this.meshes.find((item) => item.textureName === name);
    if (!mesh) return false;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    const powerOfTwo = (value) => (value & (value - 1)) === 0;
    const mipmaps = this.webgl2 || (powerOfTwo(image.width) && powerOfTwo(image.height));
    const wrapMode = (mode) => (!mipmaps ? gl.CLAMP_TO_EDGE
      : mode === "mirror" ? gl.MIRRORED_REPEAT : mode === "repeat" ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapMode(mesh.wrap[0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapMode(mesh.wrap[1]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (mipmaps) gl.generateMipmap(gl.TEXTURE_2D);
    const previous = this.textures.get(name);
    if (previous) gl.deleteTexture(previous);
    this.textures.set(name, texture);
    this.draw();
    return true;
  }

  textureNames() {
    return [...new Set(this.meshes.map((mesh) => mesh.textureName).filter(Boolean))];
  }

  setShowTextures(enabled) {
    this.showTextures = Boolean(enabled);
    this.draw();
  }

  /** Re-upload posed vertex positions and normals (after animation sampling). */
  updateGeometry() {
    const { gl } = this;
    for (const mesh of this.meshes) {
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.position);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.shape.positions);
      if (mesh.shape.normals) {
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.normal);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.shape.normals);
      }
    }
    this.draw();
  }

  setShapeVisible(index, visible) {
    if (this.meshes[index]) this.meshes[index].visible = visible;
    this.draw();
  }

  setWireframe(enabled) {
    this.wireframe = Boolean(enabled);
    this.draw();
  }

  draw() {
    const { gl, canvas } = this;
    const width = Math.max(1, Math.round(canvas.clientWidth * (window.devicePixelRatio || 1)));
    const height = Math.max(1, Math.round(canvas.clientHeight * (window.devicePixelRatio || 1)));
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    gl.viewport(0, 0, width, height);
    gl.clearColor(0.09, 0.1, 0.13, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.locations.viewProjection, false, orbitViewProjection({ ...this.camera, aspect: width / height }));
    for (const mesh of this.meshes) {
      if (!mesh.visible) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.position);
      gl.enableVertexAttribArray(this.locations.position);
      gl.vertexAttribPointer(this.locations.position, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.normal);
      gl.enableVertexAttribArray(this.locations.normal);
      gl.vertexAttribPointer(this.locations.normal, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.uv);
      gl.enableVertexAttribArray(this.locations.uv);
      gl.vertexAttribPointer(this.locations.uv, 2, gl.FLOAT, false, 0, 0);
      gl.uniform3fv(this.locations.color, mesh.color);
      const texture = this.showTextures && !this.wireframe && mesh.textureName ? this.textures.get(mesh.textureName) : null;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture || null);
      gl.uniform1i(this.locations.texture, 0);
      gl.uniform1f(this.locations.useTexture, texture ? 1 : 0);
      const srt = mesh.srt;
      gl.uniform2f(this.locations.srtScale, srt ? srt.scale[0] : 1, srt ? srt.scale[1] : 1);
      gl.uniform1f(this.locations.srtRotate, srt ? srt.rotate : 0);
      gl.uniform2f(this.locations.srtTranslate, srt ? srt.translate[0] : 0, srt ? srt.translate[1] : 0);
      if (this.wireframe) {
        gl.uniform1f(this.locations.lit, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.lines);
        gl.drawElements(gl.LINES, mesh.lineCount, gl.UNSIGNED_INT, 0);
      } else {
        gl.uniform1f(this.locations.lit, 1);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.triangles);
        gl.drawElements(gl.TRIANGLES, mesh.triangleCount, gl.UNSIGNED_INT, 0);
      }
    }
  }
}
