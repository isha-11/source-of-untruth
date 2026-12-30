// Loads the shader files and puts them together. Files that hold only functions go in front of the ones that use them.
const PROGRAMS = {
  noise: ['noise.frag'],
  ground: ['ground.frag'],
  scene: ['tone.glsl', 'common.glsl', 'moon.glsl', 'sky.glsl', 'glow.glsl', 'scene.frag'],
  rings: ['tone.glsl', 'common.glsl', 'glow.glsl', 'rings.glsl', 'rings.frag'],
  blend: ['blend.frag'],
  finish: ['tone.glsl', 'finish.frag'],
};

async function load(name) {
  const response = await fetch(`/shaders/${name}`);
  if (!response.ok) throw new Error(`Could not load ${name}`);
  return response.text();
}

/** The source of each program, by its name. */
export async function loadShaders() {
  const files = [...new Set(Object.values(PROGRAMS).flat())];
  const texts = await Promise.all(files.map(load));
  const textOf = (file) => texts[files.indexOf(file)];
  return Object.fromEntries(
    Object.entries(PROGRAMS).map(([name, parts]) => [name, parts.map(textOf).join('\n')]),
  );
}
