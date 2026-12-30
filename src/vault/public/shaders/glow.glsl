// Soft light around the rings and the message. It lies over the scene and over the rings alike.
uniform vec4 ringPlace[5];   // xyz centre, w size
uniform vec4 ringState[5];   // x glow, y 1 if the part is there, z how far it has shut, w turn
uniform vec4 beam;           // from and to, on the picture

/** The soft light that stands inside each ring. */
vec3 ringHalos() {
  vec3 c = vec3(0.0);
  for (int id = 0; id < 5; id++) {
    vec3 centre = ringPlace[id].xyz;
    vec2 away = uv - onScreen(centre);
    float radius = abs(onScreen(centre + vec3(ringPlace[id].w, 0.0, 0.0)).x - onScreen(centre).x);
    float strength = ringState[id].x * apart * (ringState[id].y > 0.5 ? 0.34 : 0.16);
    c += vec3(1.5, 0.72, 0.30) * strength * exp(-dot(away, away) / (radius * radius) * 2.1);
  }
  return c;
}

/** The line of light the message has drawn so far. */
vec3 beamLight() {
  vec2 from = uv - beam.xy;
  vec2 whole = beam.zw - beam.xy;
  float d = length(from - whole * clamp(dot(from, whole) / max(dot(whole, whole), 1e-5), 0.0, 1.0));
  vec3 tint = mix(vec3(2.6, 1.45, 0.62), vec3(2.4, 0.5, 0.3), totality);
  return tint * smoothstep(0.02, 0.06, length(whole)) * apart * (0.55 * exp(-d * d * 42000.0) + 0.16 * exp(-d * 44.0));
}

vec3 messageGlow() {
  vec2 away = uv - onScreen(lights[0].xyz);
  return lightColours[0] * lights[0].w * 0.0036 / (dot(away, away) + 0.0022);
}
