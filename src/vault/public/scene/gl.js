// Small WebGL2 helpers: programs, full-screen passes, render targets and the noise block.
import { wait } from '../dom.js';

const VERTEX = `#version 300 es
in vec2 position;
out vec2 v;
void main() {
  v = position * 0.5 + 0.5;
  gl_Position = vec4(position, 0.0, 1.0);
}`;
const FRAGMENT_HEAD = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 v;
`;
const CHECK_AGAIN_MS = 30;
const NOISE_SIZE = 112;
const ONE_TRIANGLE = new Float32Array([-1, -1, 3, -1, -1, 3]);

/** A WebGL2 context that can draw to float textures, or null. */
export function openContext(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!gl?.getExtension('EXT_color_buffer_float')) return null;
  gl.getExtension('OES_texture_float_linear');
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, ONE_TRIANGLE, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  return gl;
}

/** How to hand a value to each kind of uniform. */
function setterOf(gl, type, isList, at) {
  switch (type) {
    case gl.FLOAT: return isList ? (value) => gl.uniform1fv(at, value) : (value) => gl.uniform1f(at, value);
    case gl.FLOAT_VEC2: return (value) => gl.uniform2fv(at, value);
    case gl.FLOAT_VEC3: return (value) => gl.uniform3fv(at, value);
    case gl.FLOAT_VEC4: return (value) => gl.uniform4fv(at, value);
    default: return (value) => gl.uniform1i(at, value); // a texture's unit
  }
}

function shaderOf(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}

/**
 * A program that covers the picture. Preparing one takes seconds on some computers, so this waits without holding up
 * the page wherever the browser can say when it is done.
 */
export async function createProgram(gl, source) {
  const program = gl.createProgram();
  const fragment = shaderOf(gl, gl.FRAGMENT_SHADER, FRAGMENT_HEAD + source);
  gl.attachShader(program, shaderOf(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, fragment);
  gl.bindAttribLocation(program, 0, 'position');
  gl.linkProgram(program);
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  while (parallel && !gl.isContextLost() && !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) {
    await wait(CHECK_AGAIN_MS);
  }
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getShaderInfoLog(fragment) || gl.getProgramInfoLog(program) || 'The drawing was interrupted');
  }

  const setters = new Map();
  for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
    const { name, type, size } = gl.getActiveUniform(program, i);
    setters.set(name.replace('[0]', ''), setterOf(gl, type, size > 1, gl.getUniformLocation(program, name)));
  }
  return {
    /** Makes this the program in use. `values` go to the uniforms of the same names; the rest are left out. */
    use(values) {
      gl.useProgram(program);
      for (const [name, set] of setters) if (name in values) set(values[name]);
    },
    delete() { gl.deleteProgram(program); },
  };
}

/** Draws one full-screen pass into `target`, or onto the page when it is null. */
export function drawPass(gl, target, width, height) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null);
  gl.viewport(0, 0, width, height);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

export function bindTexture(gl, unit, texture, kind = gl.TEXTURE_2D) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(kind, texture);
}

export function createTexture(gl) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return texture;
}

/** Two float textures drawn together: the picture, with smaller copies for its glow, and what lies before the title. */
export function createTarget(gl, width, height) {
  const levels = Math.floor(Math.log2(Math.max(width, height))) + 1;
  const picture = createTexture(gl);
  gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA16F, width, height);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const front = createTexture(gl);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, width, height);
  const framebuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, picture, 0);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, front, 0);
  gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
  return { framebuffer, picture, front };
}

export function deleteTarget(gl, target) {
  gl.deleteTexture(target.picture);
  gl.deleteTexture(target.front);
  gl.deleteFramebuffer(target.framebuffer);
}

/** Draws the noise block once, slice by slice, on the graphics card. */
export function createNoiseBlock(gl, program) {
  const block = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, block);
  gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RGBA8, NOISE_SIZE, NOISE_SIZE, NOISE_SIZE);
  for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) {
    gl.texParameteri(gl.TEXTURE_3D, filter, gl.LINEAR);
  }
  for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) {
    gl.texParameteri(gl.TEXTURE_3D, wrap, gl.REPEAT);
  }
  const framebuffer = gl.createFramebuffer();
  for (let i = 0; i < NOISE_SIZE; i++) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, block, 0, i);
    program.use({ slice: (i + 0.5) / NOISE_SIZE });
    drawPass(gl, { framebuffer }, NOISE_SIZE, NOISE_SIZE);
  }
  gl.deleteFramebuffer(framebuffer);
  return block;
}
