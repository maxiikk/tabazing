// The photo editor's adjustments on the GPU (WebGL2): the same steps as adjustments.js's applyAdjustments (blur, sharpen,
// the channels' look-up tables, colour, vignette, noise), fast enough to follow a slider on a big picture. null when the
// browser has no WebGL2 (the page then works on the CPU, in adjust-worker.js).
import { channelLuts, hueMatrix } from './adjustments.js';

const VERTEX = `#version 300 es
in vec2 position;
out vec2 uv;
void main() { uv = position * 0.5 + 0.5; gl_Position = vec4(position, 0.0, 1.0); }`;

const BLUR = `#version 300 es
precision highp float;
uniform sampler2D image;
uniform vec2 direction;
uniform int radius;
uniform float sigma;
in vec2 uv;
out vec4 color;
void main() {
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = -64; i <= 64; i++) {
    if (i < -radius || i > radius) continue;
    float weight = exp(-float(i * i) / (2.0 * sigma * sigma));
    sum += texture(image, uv + direction * float(i)) * weight;
    total += weight;
  }
  color = sum / total;
}`;

const COLOUR = `#version 300 es
precision highp float;
uniform sampler2D image;
uniform sampler2D soft;
uniform sampler2D lut;
uniform float sharpen;
uniform mat3 hue;
uniform bool turnHue;
uniform float saturation, vibrance, grayscale, sepia, threshold, vignette, noise, scale;
uniform vec2 size;
in vec2 uv;
out vec4 color;
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float noiseAt(ivec2 p) {
  uint h = uint(p.x) * 374761393u + uint(p.y) * 668265263u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  h ^= h >> 16u;
  return float(h) / 4294967296.0 - 0.5;
}
float look(float value, int channel) { return texture(lut, vec2((value * 255.0 + 0.5) / 256.0, 0.5))[channel]; }
void main() {
  vec4 texel = texture(image, uv);
  vec3 c = texel.rgb;
  if (sharpen > 0.0) c = clamp(c + (c - texture(soft, uv).rgb) * sharpen, 0.0, 1.0);
  c = vec3(look(c.r, 0), look(c.g, 1), look(c.b, 2));
  if (turnHue) c = hue * c;
  if (saturation != 0.0 || vibrance != 0.0) {
    float gray = luma(c);
    float factor = 1.0 + saturation;
    if (vibrance != 0.0) {
      float high = max(c.r, max(c.g, c.b)), low = min(c.r, min(c.g, c.b));
      factor *= 1.0 + vibrance * (1.0 - (high > 0.0 ? (high - low) / high : 0.0)) * 1.5;
    }
    c = gray + (c - gray) * factor;
  }
  if (grayscale > 0.0) c = mix(c, vec3(luma(c)), grayscale);
  if (sepia > 0.0) c = mix(c, vec3(dot(c, vec3(0.393, 0.769, 0.189)), dot(c, vec3(0.349, 0.686, 0.168)), dot(c, vec3(0.272, 0.534, 0.131))), sepia);
  if (threshold > 0.0) c = vec3(luma(clamp(c, 0.0, 1.0)) * 255.0 >= threshold ? 1.0 : 0.0);
  c = clamp(c, 0.0, 1.0);
  vec2 pixel = vec2(uv.x * size.x, (1.0 - uv.y) * size.y);
  if (vignette != 0.0) {
    float reach = length(size / 2.0);
    float edge = clamp((length(pixel - size / 2.0) / reach - 0.35) / 0.65, 0.0, 1.0);
    c = mix(c, vec3(vignette > 0.0 ? 0.0 : 1.0), edge * edge * (3.0 - 2.0 * edge) * abs(vignette));
  }
  if (noise > 0.0) c += noiseAt(ivec2(floor(pixel / scale))) * noise / 255.0;
  color = vec4(clamp(c, 0.0, 1.0), texel.a);
}`;

function program(gl, fragment) {
  const shaders = [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]].map(([type, text]) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'shader');
    return shader;
  });
  const linked = gl.createProgram();
  for (const shader of shaders) gl.attachShader(linked, shader);
  gl.bindAttribLocation(linked, 0, 'position');
  gl.linkProgram(linked);
  if (!gl.getProgramParameter(linked, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(linked) || 'program');
  return linked;
}

/** The GPU adjuster: { render(source, adjustments, { scale }) → its canvas, the picture adjusted; maxSide }, or null. */
export function createGlAdjuster(canvas = document.createElement('canvas')) {
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
  if (!gl) return null;
  let blur, colour;
  try { blur = program(gl, BLUR); colour = program(gl, COLOUR); } catch { return null; }
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const texture = () => {
    const made = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, made);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
    return made;
  };
  const sourceTexture = texture(), lutTexture = texture();
  const targets = [0, 1, 2].map(() => ({ texture: texture(), framebuffer: gl.createFramebuffer(), width: 0, height: 0 }));
  let uploaded = null;
  const maxSide = gl.getParameter(gl.MAX_TEXTURE_SIZE);

  function target(index, width, height) {
    const chosen = targets[index];
    gl.bindTexture(gl.TEXTURE_2D, chosen.texture);
    if (chosen.width !== width || chosen.height !== height) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, chosen.framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, chosen.texture, 0);
      Object.assign(chosen, { width, height });
    }
    return chosen;
  }
  function blurInto(from, into, scratch, width, height, radius) {
    const sigma = Math.max(0.5, radius / 2);
    const reach = Math.ceil(sigma * 3), step = Math.max(1, reach / 64);
    gl.useProgram(blur);
    gl.uniform1i(gl.getUniformLocation(blur, 'image'), 0);
    gl.uniform1i(gl.getUniformLocation(blur, 'radius'), Math.min(64, Math.ceil(reach / step)));
    gl.uniform1f(gl.getUniformLocation(blur, 'sigma'), sigma / step);
    for (const [read, write, direction] of [[from, scratch, [step / width, 0]], [scratch.texture, into, [0, step / height]]]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, write.framebuffer);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, read);
      gl.uniform2f(gl.getUniformLocation(blur, 'direction'), ...direction);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    return into.texture;
  }

  function render(source, adjustments, { scale = 1 } = {}) {
    const width = source.width, height = source.height;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    gl.viewport(0, 0, width, height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sourceTexture);
    if (uploaded !== source) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      uploaded = source;
    }
    let image = sourceTexture;
    if (adjustments.blur) image = blurInto(image, target(0, width, height), target(2, width, height), width, height, adjustments.blur * scale);
    let soft = image;
    if (adjustments.sharpen) soft = blurInto(image, target(1, width, height), target(2, width, height), width, height, Math.max(1.7, 2 * scale));
    const luts = channelLuts(adjustments), table = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) { table[i * 4] = luts.r[i]; table[i * 4 + 1] = luts.g[i]; table[i * 4 + 2] = luts.b[i]; table[i * 4 + 3] = 255; }
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, lutTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, table);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, image);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, soft);
    gl.useProgram(colour);
    const set = (name, value) => gl.uniform1f(gl.getUniformLocation(colour, name), value);
    gl.uniform1i(gl.getUniformLocation(colour, 'image'), 0);
    gl.uniform1i(gl.getUniformLocation(colour, 'soft'), 1);
    gl.uniform1i(gl.getUniformLocation(colour, 'lut'), 2);
    set('sharpen', adjustments.sharpen / 100 * 2);
    const matrix = hueMatrix(adjustments.hue);
    // (GLSL matrices are column by column: the row-by-row matrix transposed)
    gl.uniformMatrix3fv(gl.getUniformLocation(colour, 'hue'), true, matrix);
    gl.uniform1i(gl.getUniformLocation(colour, 'turnHue'), adjustments.hue ? 1 : 0);
    set('saturation', adjustments.saturation / 100);
    set('vibrance', adjustments.vibrance / 100);
    set('grayscale', adjustments.grayscale / 100);
    set('sepia', adjustments.sepia / 100);
    set('threshold', adjustments.threshold);
    set('vignette', adjustments.vignette / 100);
    set('noise', adjustments.noise / 100 * 80);
    set('scale', scale);
    gl.uniform2f(gl.getUniformLocation(colour, 'size'), width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return canvas;
  }
  /** The picture uploaded again on the next render (its pixels changed, though it is the same canvas). */
  const forget = () => { uploaded = null; };
  return { render, forget, maxSide, lost: () => gl.isContextLost() };
}
