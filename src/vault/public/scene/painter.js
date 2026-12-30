// Draws one frame of the scene on the graphics card. The picture is drawn small and rough, blended with the frames
// before it, and scaled up with the title set into it. The rings are drawn over that at the screen's full resolution.
import {
  bindTexture, createNoiseBlock, createProgram, createTarget, createTexture, deleteTarget, drawPass, openContext,
} from './gl.js';
import { wait } from '../dom.js';
import { createQuality } from './quality.js';
import { loadShaders } from './shaders.js';
import { paintTitle, TITLE_FONT } from './title.js';

/** How finely to draw: the picture's size as a share of the page's, and the rays for each pixel of a ring. */
const LEVELS = [
  { scale: 0.34, raysPerPixel: 1 }, { scale: 0.44, raysPerPixel: 2 }, { scale: 0.56, raysPerPixel: 2 },
  { scale: 0.70, raysPerPixel: 4 }, { scale: 0.90, raysPerPixel: 4 }, { scale: 1.15, raysPerPixel: 4 },
];
const FIRST_LEVEL = 3;
const RING_REACH = 1.3;          // in ring sizes: how far a ring's teeth and bolts can stick out
const KEEP_OF_LAST_FRAME = 0.86;
const MAX_PIXEL_RATIO = 2;
const GROUND_SIZE = 1024;
const FONT_WAIT_MS = 1800;
const DARK_INK = [0.050, 0.010, 0.060];

/** Rejects when this browser cannot draw the scene. */
export async function createPainter(canvas) {
  const gl = openContext(canvas);
  if (!gl) throw new Error('This browser cannot draw the scene');
  const sources = await loadShaders();
  const names = Object.keys(sources);
  const made = await Promise.all(names.map((name) => createProgram(gl, sources[name])));
  const programs = Object.fromEntries(names.map((name, i) => [name, made[i]]));
  await Promise.race([document.fonts.load(TITLE_FONT), wait(FONT_WAIT_MS)]);

  const noise = createNoiseBlock(gl, programs.noise);
  programs.noise.delete();
  const ground = createTarget(gl, GROUND_SIZE, GROUND_SIZE);
  programs.ground.use({});
  drawPass(gl, ground, GROUND_SIZE, GROUND_SIZE);
  programs.ground.delete();

  const titleCanvas = document.createElement('canvas');
  const titleTexture = createTexture(gl);
  let page = { width: 1, height: 1, portrait: false };
  const quality = createQuality({ start: FIRST_LEVEL, highest: LEVELS.length - 1 });
  let drawn = { width: 1, height: 1 };
  let targets = []; // now, and the two that take turns holding the blended picture
  let startOver = true;

  function resizePicture() {
    const scale = Math.min(LEVELS[quality.level].scale, canvas.width / page.width);
    drawn = { width: Math.round(page.width * scale), height: Math.round(page.height * scale) };
    targets.forEach((target) => deleteTarget(gl, target));
    targets = [1, 2, 3].map(() => createTarget(gl, drawn.width, drawn.height));
    startOver = true;
  }

  function drawPicture(values) {
    bindTexture(gl, 0, noise, gl.TEXTURE_3D);
    bindTexture(gl, 1, ground.picture);
    bindTexture(gl, 2, ground.front);
    programs.scene.use({
      ...values, resolution: [drawn.width, drawn.height], noiseBlock: 0, slopeAndSeas: 1, grainAndTint: 2,
    });
    drawPass(gl, targets[0], drawn.width, drawn.height);
  }

  function blendFrames() {
    const [now, before, next] = targets;
    [now.picture, before.picture, now.front, before.front].forEach((texture, i) => bindTexture(gl, i, texture));
    programs.blend.use({
      now: 0, before: 1, frontNow: 2, frontBefore: 3, keep: startOver ? 0 : KEEP_OF_LAST_FRAME,
    });
    startOver = false;
    drawPass(gl, next, drawn.width, drawn.height);
    targets = [now, next, before];
  }

  function drawToPage(values) {
    const [, picture] = targets;
    bindTexture(gl, 0, picture.picture);
    gl.generateMipmap(gl.TEXTURE_2D);
    bindTexture(gl, 1, picture.front);
    bindTexture(gl, 2, titleTexture);
    programs.finish.use({ ...values, scene: 0, front: 1, title: 2, darkInk: DARK_INK });
    drawPass(gl, null, canvas.width, canvas.height);
  }

  /** Only the part of the page that holds the rings is drawn. `ringsAt` lists their middles and sizes in pixels. */
  function drawRings(values, ringsAt) {
    const ratio = canvas.width / page.width;
    const edge = (axis, sign) => ringsAt.map((ring) => ring[axis] + sign * ring.size * RING_REACH);
    const left = Math.max(0, Math.min(...edge('x', -1)));
    const right = Math.min(page.width, Math.max(...edge('x', 1)));
    const top = Math.max(0, Math.min(...edge('y', -1)));
    const bottom = Math.min(page.height, Math.max(...edge('y', 1)));
    if (right <= left || bottom <= top) return;
    gl.enable(gl.SCISSOR_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.scissor(
      Math.floor(left * ratio), Math.floor((page.height - bottom) * ratio),
      Math.ceil((right - left) * ratio), Math.ceil((bottom - top) * ratio),
    );
    programs.rings.use({
      ...values, resolution: [canvas.width, canvas.height], raysPerPixel: LEVELS[quality.level].raysPerPixel,
    });
    drawPass(gl, null, canvas.width, canvas.height);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
  }

  return {
    /** `size` is the page's `{ width, height, portrait }`, in CSS pixels. */
    resize(size) {
      page = { ...size };
      const ratio = Math.min(devicePixelRatio, MAX_PIXEL_RATIO);
      canvas.width = Math.round(page.width * ratio);
      canvas.height = Math.round(page.height * ratio);
      resizePicture();
    },
    setTitle(title) {
      titleCanvas.width = canvas.width;
      titleCanvas.height = canvas.height;
      paintTitle(titleCanvas, { ...title, phone: page.portrait });
      bindTexture(gl, 0, titleTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, titleCanvas);
    },
    /**
     * `values` holds everything the shaders ask for by name. `ringsAt` is empty while no ring shows, and `gap` is the
     * time since the last frame.
     */
    draw({ values, ringsAt, gap }) {
      if (gl.isContextLost()) return;
      if (quality.judge(gap)) resizePicture();
      drawPicture(values);
      blendFrames();
      drawToPage(values);
      if (ringsAt.length > 0) drawRings(values, ringsAt);
    },
  };
}
