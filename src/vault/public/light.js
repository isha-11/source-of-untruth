// WebGL2 streams of light for the vault pipeline. No chat, dock or game rules live here.

const EDGES = {
  'in>access_control': ['in', 'access_control', 0, 0.5, 0.13, 0.07],
  'access_control>retrieval': ['access_control', 'retrieval', -0.05, 0.07, 0.09, 0.1],
  'retrieval>input_checks': ['retrieval', 'input_checks', -0.04, 0.1, 0.1, 0.08],
  'input_checks>llm_inference': ['input_checks', 'llm_inference', -0.08, 0.08, 0.14, 0.5],
  'llm_inference>tool_policy': ['llm_inference', 'tool_policy', 0.06, 0.7, 0.07, 0.12],
  'tool_policy>tool_call': ['tool_policy', 'tool_call', 0.07, 0.12, 0.06, 0.12],
  'tool_call>llm_inference': ['tool_call', 'llm_inference', 0.08, 0.12, 0.08, 0.7],
  'llm_inference>output_guard': ['llm_inference', 'output_guard', -0.1, 0.6, 0.16, 0.07],
  'tool_policy>output_guard': ['tool_policy', 'output_guard', 0.04, 0.12, 0.1, 0.07],
  'output_guard>tool_call': ['output_guard', 'tool_call', -0.06, 0.12, 0.08, 0.12],
  'output_guard>response': ['output_guard', 'response', 0.02, 0.07, 0.1, 0.12],
  'response>out': ['response', 'out', 0.02, 0.12, 0.1, 0.7],
};

const VS = `#version 300 es
precision highp float;layout(location=0)in vec2 a;layout(location=1)in vec4 s;uniform vec2 R,A,B,C,D;uniform vec3 S;uniform float T,K,M,O;out vec2 q;out vec4 z;
vec2 bz(float t){float i=1.-t;return i*i*i*A+3.*i*i*t*B+3.*i*t*t*C+t*t*t*D;}
vec2 f(float t){
 if(M>.5){float an=t*6.283*(.45+.75*s.y)+s.x*6.283+T*(.12+.3*s.z)*(s.w>.5?1.:-1.);float r=S.y*(.72+.42*s.z+.06*sin(an*3.+s.w*9.+T*.6));float ph=s.w*3.1416+T*.05;vec2 e=vec2(cos(an),sin(an)*(.35+.65*s.y))*r;return A+mat2(cos(ph),sin(ph),-sin(ph),cos(ph))*e;}
 vec2 p=bz(t),d=bz(min(t+.01,1.))-bz(max(t-.01,0.));vec2 n=normalize(vec2(-d.y,d.x)+1e-5);
 float w=mix(S.x,1.,smoothstep(0.,.45,t))*mix(S.z,1.,smoothstep(0.,.45,1.-t))*S.y,c=(s.x*2.-1.);c=sign(c)*pow(abs(c),1.35);
 return p+n*w*(c+.26*sin(t*(3.+s.y*7.)+s.w*6.28-T*(.35+s.z*.7)));}
void main(){vec2 p=f(a.x),d=f(a.x+.008)-f(a.x-.008);vec2 n=normalize(vec2(-d.y,d.x)+1e-5);p+=n*a.y*K*(.5+1.1*s.z*s.z);q=a;z=s;gl_Position=vec4(p/R*vec2(2,-2)+vec2(-1,1),0,1);}`;

const FS = `#version 300 es
precision highp float;in vec2 q;in vec4 z;uniform float T,L,E,G,M,O;uniform vec3 X;out vec4 o;
void main(){float b=exp(-q.y*q.y*3.)*.45+exp(-q.y*q.y*16.);float gd=step(z.w,G);
 vec3 ice=mix(vec3(.20,.38,1.),vec3(.86,.92,1.),smoothstep(.15,.95,z.z)),c=mix(ice,vec3(1.,.62,.2)*1.5,gd);c=mix(c,X,step(.01,X.r+X.g+X.b));
 float fl=fract(q.x*1.1-T*(.16+.24*z.y)+z.x*7.);float pu=.42+1.5*exp(-pow((fl-.5)*7.,2.));
 float e=M>.5?sin(q.x*3.1416):smoothstep(0.,.05,q.x)*smoothstep(0.,.05,1.-q.x)*.6+.4;
 float hd=M>.5?1.:smoothstep(E+.002,E-.05,q.x);float tip=M>.5?0.:exp(-pow((q.x-E)*26.,2.))*step(E,.995)*2.;
 float lv=mix(.105,L,hd*step(.001,L))+tip*L;
 o=vec4(c*b*e*pu*lv*O*(.35+.8*z.z),1.);}`;

export function startLight({ canvas, game, lab, chat, calm }) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
  const edges = {};
  for (const key of Object.keys(EDGES)) edges[key] = { l: 0, to: 0, h: 0, g: 0 };
  const fx = { ring: 0, ringTo: 0, rg: 0, rgTo: 0, burst: 0, slit: 0, slitTo: 0, bh: 0 };
  let W = 1;
  let H = 1;
  let scale = 1;
  let pts = {};
  let hidden = document.hidden;
  let onScreen = true;
  let lost = !gl;
  let raf = 0;
  let clock = 0;
  let prev = 0;

  const api = {
    ok: Boolean(gl),
    layout,
    setEdges(next) {
      for (const key of Object.keys(edges)) {
        const item = next[key] ?? { to: 0, h: 0, g: 0 };
        edges[key].to = item.to ?? 0;
        edges[key].h = item.h ?? edges[key].h;
        edges[key].g = item.g ?? 0;
        if (calm) edges[key].l = edges[key].to;
      }
    },
    setFx(next) {
      fx.ringTo = next.ring ?? 0;
      fx.rgTo = next.rg ?? 0;
      fx.slitTo = next.slit ?? 0;
      fx.burstTo = next.burst ?? 0;
      if (calm) {
        fx.ring = fx.ringTo;
        fx.rg = fx.rgTo;
        fx.slit = fx.slitTo;
        fx.burst = fx.burstTo;
        fx.bh = fx.burstTo ? 1 : 0;
      }
    },
    finish() {
      for (const edge of Object.values(edges)) edge.l = edge.to;
      fx.ring = fx.ringTo;
      fx.rg = fx.rgTo;
      fx.slit = fx.slitTo;
      fx.burst = fx.burstTo ?? 0;
    },
  };

  function layout() {
    const g = game.getBoundingClientRect();
    const l = lab.getBoundingClientRect();
    const c = chat.getBoundingClientRect();
    const mobile = innerWidth <= 860;
    const key = mobile ? 'm' : 'd';
    W = g.width;
    H = g.height;
    scale = mobile ? l.width * 1.35 : Math.min(l.width, l.height * 1.6);
    const places = {
      access_control: { d: [0.15, 0.20], m: [0.22, 0.08] },
      retrieval: { d: [0.42, 0.12], m: [0.70, 0.08] },
      input_checks: { d: [0.36, 0.38], m: [0.24, 0.26] },
      llm_inference: { d: [0.76, 0.32], m: [0.68, 0.38] },
      tool_policy: { d: [0.82, 0.66], m: [0.78, 0.60] },
      tool_call: { d: [0.60, 0.70], m: [0.55, 0.72] },
      output_guard: { d: [0.28, 0.56], m: [0.18, 0.56] },
      response: { d: [0.14, 0.78], m: [0.22, 0.86] },
    };
    pts = {};
    for (const [id, place] of Object.entries(places)) {
      const [x, y] = place[key];
      pts[id] = [l.x - g.x + x * l.width, l.y - g.y + y * l.height];
    }
    pts.in = mobile ? [l.x - g.x + l.width * 0.2, c.bottom - g.y - 30] : [c.right - g.x - 30, l.y - g.y + l.height * 0.32];
    pts.out = mobile ? [-20, pts.response[1] + 10] : [c.right - g.x - 30, pts.response[1]];
    if (gl) {
      const ratio = Math.min(devicePixelRatio || 1, 1.5);
      canvas.width = Math.max(1, Math.round(W * ratio));
      canvas.height = Math.max(1, Math.round(H * ratio));
      gl.viewport(0, 0, canvas.width, canvas.height);
    }
    return { places, key, scale };
  }

  if (!gl) {
    layout();
    return api;
  }

  const compile = (type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  };
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl.VERTEX_SHADER, VS));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(program);
  gl.useProgram(program);
  const U = Object.fromEntries([...'RABCDSTKMOLEGX'].map((name) => [name, gl.getUniformLocation(program, name)]));
  const SEG = 56;
  const verts = [];
  const seeds = [];
  for (let i = 0; i <= SEG; i++) verts.push(i / SEG, -1, i / SEG, 1);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 220 * 4; i++) seeds.push(rnd());
  const buf = (loc, data, n, div) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(loc, div);
  };
  buf(0, verts, 2, 0);
  buf(1, seeds, 4, 1);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.clearColor(0.0235, 0.0275, 0.0314, 1);

  const go = (a, b, c, d, s, o) => {
    gl.uniform2f(U.A, ...a);
    gl.uniform2f(U.B, ...b);
    gl.uniform2f(U.C, ...c);
    gl.uniform2f(U.D, ...d);
    gl.uniform3f(U.S, ...s);
    gl.uniform1f(U.M, o.m || 0);
    gl.uniform1f(U.L, o.l);
    gl.uniform1f(U.E, o.h ?? 1);
    gl.uniform1f(U.G, o.g || 0);
    gl.uniform3f(U.X, ...(o.x || [0, 0, 0]));
    for (const [k, al] of [[10, 0.075], [1.25, 1]]) {
      gl.uniform1f(U.K, k);
      gl.uniform1f(U.O, al * (o.o || 1));
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, verts.length / 2, o.n || 110);
    }
  };

  function draw(time) {
    if (!pts.llm_inference) return;
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(U.R, W, H);
    gl.uniform1f(U.T, time);
    for (const key of Object.keys(EDGES)) {
      const [a, b, bend, s0, w, s1] = EDGES[key];
      const rim = (u, v) => {
        const x = pts[v][0] - pts[u][0];
        const y = pts[v][1] - pts[u][1];
        const d = Math.hypot(x, y) || 1;
        return u === 'llm_inference' ? [pts[u][0] + (x / d) * scale * 0.118, pts[u][1] + (y / d) * scale * 0.118] : pts[u];
      };
      const p = rim(a, b);
      const e = rim(b, a);
      const dx = e[0] - p[0];
      const dy = e[1] - p[1];
      const n = [-dy * bend * 2.4, dx * bend * 2.4];
      const s = edges[key];
      const toolish = key.includes('tool') || key.includes('policy');
      go(
        p,
        [p[0] + dx * 0.38 + n[0], p[1] + dy * (Math.abs(dy) > Math.abs(dx) ? 0.38 : 0.08) + n[1]],
        [p[0] + dx * 0.62 + n[0], p[1] + dy * (Math.abs(dy) > Math.abs(dx) ? 0.62 : 0.92) + n[1]],
        e,
        [s0, w * scale * 0.55, s1],
        { l: s.l, h: s.h, g: s.g, n: toolish ? 46 : 120 },
      );
    }
    go(pts.llm_inference, [0, 0], [0, 0], [0, 0], [0, scale * 0.128, 0], { m: 1, l: 0.2 + fx.ring * 0.75, g: fx.rg * 0.3, n: 150 });
    const g = pts.output_guard;
    const q = scale * 0.07;
    go([g[0], g[1] - q], [g[0], g[1] - q * 0.3], [g[0], g[1] + q * 0.3], [g[0], g[1] + q], [1, 1.6, 1], {
      l: 0.25 + fx.slit * 0.8,
      n: 14,
      x: fx.burst > 0.02 ? [1, 0.62, 0.2] : [0.8, 0.88, 1],
    });
    if (fx.burst > 0.01) {
      go(g, [g[0] + scale * 0.01, g[1] - scale * 0.03], [g[0] + scale * 0.03, g[1] - scale * 0.1], [g[0] + scale * 0.015, g[1] - scale * 0.165], [0.02, scale * 0.1, 1.1], {
        l: fx.burst * 1.1,
        g: 1,
        n: 90,
        h: Math.min(1, fx.bh),
      });
    }
  }

  function frame(now) {
    raf = 0;
    if (lost || hidden || !onScreen) return;
    const dt = Math.min(0.05, (now - prev) / 1000 || 0);
    prev = now;
    if (!calm) clock += dt;
    const k = 1 - Math.exp(-dt * 5);
    for (const edge of Object.values(edges)) edge.l += (edge.to - edge.l) * k;
    fx.ring += (fx.ringTo - fx.ring) * k;
    fx.rg += (fx.rgTo - fx.rg) * k;
    fx.slit += (fx.slitTo - fx.slit) * k;
    fx.burst += ((fx.burstTo || 0) - fx.burst) * k * 0.8;
    fx.bh = fx.burstTo ? Math.min(1, (fx.bh || 0) + dt * 1.8) : 0;
    draw(clock + 3);
    raf = requestAnimationFrame(frame);
  }

  const kick = () => {
    if (!raf && !lost && !hidden && onScreen) raf = requestAnimationFrame(frame);
  };

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    lost = true;
  });
  document.addEventListener('visibilitychange', () => {
    hidden = document.hidden;
    kick();
  });
  new IntersectionObserver((entries) => {
    onScreen = entries.some((entry) => entry.isIntersecting);
    kick();
  }).observe(game);
  new ResizeObserver(() => {
    layout();
    kick();
  }).observe(game);

  layout();
  kick();
  return api;
}
