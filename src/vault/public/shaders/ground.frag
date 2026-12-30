// The moon's ground, seen from the front and painted once. Every later frame reads it from two textures, which is far
// cheaper than working out the craters again for each pixel.
layout(location = 0) out vec4 slopeAndSeas;   // xyz: how craters tilt the ground, w: the darker lowlands
layout(location = 1) out vec4 grainAndTint;   // xy: fine grain, z: small changes in brightness

vec3 hash3(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

float corner(vec3 cell, vec3 offset, vec3 local) {
  return dot(hash3(cell + offset) * 2.0 - 1.0, local - offset);
}

float gradientNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 o = vec2(0.0, 1.0);
  return mix(
    mix(mix(corner(i, o.xxx, f), corner(i, o.yxx, f), u.x), mix(corner(i, o.xyx, f), corner(i, o.yyx, f), u.x), u.y),
    mix(mix(corner(i, o.xxy, f), corner(i, o.yxy, f), u.x), mix(corner(i, o.xyy, f), corner(i, o.yyy, f), u.x), u.y),
    u.z);
}

float fbm(vec3 p, int octaves) {
  float gain = 0.5;
  float sum = 0.0;
  for (int i = 0; i < octaves; i++) {
    sum += gain * gradientNoise(p);
    p = p * 2.03 + vec3(7.1, 3.7, 1.9);
    gain *= 0.5;
  }
  return sum;
}

/** How craters of one size tilt the ground. `share` is how many cells hold one. */
vec3 craterSlope(vec3 p, float size, float share) {
  p *= size;
  vec3 cell = floor(p);
  vec3 slope = vec3(0.0);
  for (int i = 0; i < 27; i++) {
    vec3 at = cell + vec3(i % 3, (i / 3) % 3, i / 9) - 1.0;
    vec3 h = hash3(at + size);
    if (h.z > share) continue;
    vec3 away = p - (at + 0.2 + 0.6 * h);
    float r = 0.18 + 0.30 * h.x * h.y;
    float d = length(away) / r;
    if (d > 1.7) continue;
    float bowl = d < 1.0 ? 2.2 * d * smoothstep(1.06, 0.86, d) * 0.9 : 0.0;
    float rim = 1.9 * exp(-pow((d - 1.12) * 7.0, 2.0));
    slope += away / (d * r + 1e-4) * (bowl - rim);
  }
  return slope;
}

void main() {
  vec2 p = v * 2.0 - 1.0;
  p /= max(length(p), 1.0);
  vec3 k = vec3(p, -sqrt(max(1.0 - dot(p, p), 0.0)));
  vec3 slope = craterSlope(k, 2.5, 0.34) * 0.34 + craterSlope(k, 5.4, 0.44) * 0.27 + craterSlope(k, 12.0, 0.5) * 0.16;
  float seas = smoothstep(-0.03, 0.16, fbm(k * 1.25 + 4.6, 6) + 0.07 * sin(k.x * 3.0 + 1.0));
  slopeAndSeas = vec4(slope, seas);
  grainAndTint = vec4(fbm(k * 11.0, 3), fbm(k * 11.0 + 5.0, 3), 1.0 + 0.35 * fbm(k * 7.0 + 2.0, 4), 1.0);
}
