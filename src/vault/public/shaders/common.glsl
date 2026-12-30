// Shared by the scene and the rings: inputs from scene.js, noise, and the camera. tone.glsl comes before this file.
uniform sampler3D noiseBlock;
uniform sampler2D slopeAndSeas, grainAndTint;   // the moon's ground, painted once by ground.frag
uniform vec2 resolution;
uniform vec2 sides;          // left and right of the divide: -1 door ajar, 0 closed, 1 full eclipse
uniform float divide;        // where the picture divides, 0 to 1
uniform vec3 camera;
uniform float lens, zoom, lift;   // field of view, a phone's wider view, and how far the picture is moved up
uniform float frameIndex, portrait;
uniform float doorOpen, flash, night, keyholeGlow, dial;
uniform float apart;         // 0 locked, 1 fully taken apart
uniform vec4 slotLights;     // one porthole for each word of the phrase
uniform vec2 ripple;         // age and strength of the last touch on the water
uniform vec4 lights[2];      // xyz place, w strength: the message, then the pointer
uniform vec3 lightColours[2];

const float TAU = 6.2832;
const vec3 CORNERS[4] = vec3[](   // of a tetrahedron, to feel out which way a surface faces
  vec3(1.0, -1.0, -1.0), vec3(-1.0, -1.0, 1.0), vec3(-1.0, 1.0, -1.0), vec3(1.0, 1.0, 1.0));
const float HORIZON = 0.155;
const float WATER = -1.05;
const vec3 GLOW = vec3(2.7, 1.30, 0.50);

// Always 0, but only known while drawing. A loop that starts here is not unrolled: on Windows that made this program
// take four times as long to prepare.
#define ZERO min(int(frameIndex), 0)

float side;                  // this pixel's side of the divide
float ajar, eclipse, totality;
vec2 uv;

vec4 noiseAt(vec3 p) { return textureLod(noiseBlock, p, 0.0); }

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

vec2 rotate(vec2 p, float angle) {
  float c = cos(angle), s = sin(angle);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

/** The direction in which a point of the picture looks. `at` runs from 0 to 1 both ways. */
vec3 rayThrough(vec2 at) {
  side = mix(sides.x, sides.y,
    smoothstep(divide - 0.0012, divide + 0.0012, mix(at.x, 1.0 - at.y, portrait)));
  ajar = max(-side, 0.0);
  eclipse = max(side, 0.0);
  totality = smoothstep(0.66, 1.0, eclipse);
  uv = (at * 2.0 - 1.0) * vec2(resolution.x / resolution.y, 1.0);
  uv.y -= lift;
  uv *= zoom;
  return normalize(vec3(uv * lens, 1.0));
}

/** Where a point in the scene lands on the picture, in the units of `uv`. */
vec2 onScreen(vec3 p) {
  p -= camera;
  return p.xy / (p.z * lens);
}
