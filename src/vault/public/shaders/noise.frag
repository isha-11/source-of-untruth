// One slice of a tileable block of noise. The clouds, the sea and the haze all read from this block.
// r: soft billows   g, b: cells at two sizes   a: large single cells
uniform float slice;
out vec4 noise;

vec3 hash(vec3 p) {
  uvec3 q = uvec3(ivec3(p)) * uvec3(1597334673u, 3812015801u, 2798796415u);
  uint n = q.x ^ q.y ^ q.z;
  return vec3(n * uvec3(1597334673u, 3812015801u, 2798796415u)) / float(0xffffffffu);
}

float corner(vec3 cell, vec3 offset, vec3 local, float period) {
  return dot(hash(mod(cell + offset, period)) * 2.0 - 1.0, local - offset);
}

float gradientNoise(vec3 p, float period) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 o = vec2(0.0, 1.0);
  return mix(
    mix(mix(corner(i, o.xxx, f, period), corner(i, o.yxx, f, period), u.x),
        mix(corner(i, o.xyx, f, period), corner(i, o.yyx, f, period), u.x), u.y),
    mix(mix(corner(i, o.xxy, f, period), corner(i, o.yxy, f, period), u.x),
        mix(corner(i, o.xyy, f, period), corner(i, o.yyy, f, period), u.x), u.y),
    u.z);
}

float cellNoise(vec3 p, float period) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  float nearest = 1e3;
  for (int x = -1; x < 2; x++) for (int y = -1; y < 2; y++) for (int z = -1; z < 2; z++) {
    vec3 o = vec3(x, y, z);
    vec3 away = o + hash(mod(i + o, period)) - f;
    nearest = min(nearest, dot(away, away));
  }
  return 1.0 - min(1.0, sqrt(nearest));
}

float layeredCells(vec3 p, float period) {
  return cellNoise(p * period, period) * 0.625
    + cellNoise(p * period * 2.0, period * 2.0) * 0.25
    + cellNoise(p * period * 4.0, period * 4.0) * 0.125;
}

void main() {
  vec3 p = vec3(v, slice);
  float billow = 0.0;
  float gain = 1.0;
  float period = 4.0;
  for (int i = 0; i < 5; i++) {
    billow += gain * gradientNoise(p * period, period);
    period *= 2.0;
    gain *= 0.55;
  }
  billow = clamp(billow * 0.62 + 0.5, 0.0, 1.0);
  noise = vec4(
    clamp(mix(billow, layeredCells(p, 4.0), 0.42), 0.0, 1.0),
    layeredCells(p, 5.0), layeredCells(p, 9.0), cellNoise(p * 3.0, 3.0));
}
