// The last touches, shared by the scene and the rings: darker corners, a shade from below, a tone curve and film grain.
uniform float time, shade;

float grainAt(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

vec3 tone(vec3 c, vec2 at) {
  c *= 1.0 - 0.42 * smoothstep(0.32, 0.86, length((at - 0.5) * vec2(1.05, 0.95)));
  c *= mix(1.0, mix(0.30, 1.0, smoothstep(0.02, 0.80, at.y)), shade);
  c = c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14);
  return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
}

vec3 withGrain(vec3 c) {
  float grain = grainAt(gl_FragCoord.xy + fract(time * 7.0) * 431.0)
    + grainAt(gl_FragCoord.xy * 1.3 - fract(time * 3.0) * 211.0) - 1.0;
  return c + grain * 0.034 * (1.0 - 0.5 * dot(c, vec3(0.33)));
}
