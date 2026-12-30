// Mixes this frame into the ones before it. Colours that this frame does not have nearby are pulled back in, so a
// moving edge leaves no trail.
uniform sampler2D now, before, frontNow, frontBefore;
uniform float keep;
layout(location = 0) out vec4 colour;
layout(location = 1) out vec4 front;

void main() {
  vec2 pixel = 1.0 / vec2(textureSize(now, 0));
  vec4 c = texture(now, v);
  vec4 low = c;
  vec4 high = c;
  for (int i = 0; i < 4; i++) {
    vec4 near = texture(now, v + pixel * vec2(i < 2 ? -1.5 : 1.5, i % 2 == 0 ? -1.5 : 1.5));
    low = min(low, near);
    high = max(high, near);
  }
  vec4 slack = (high - low) * 0.75 + 0.03;
  colour = mix(c, clamp(texture(before, v), low - slack, high + slack), keep);
  front = mix(texture(frontNow, v), texture(frontBefore, v), keep);
}
