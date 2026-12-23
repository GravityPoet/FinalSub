/**
 * 光场：窗口最底层的一张画布。五条光带对应流水线的五条轨道，
 * 标了 data-glass 的元素会被画成玻璃板，边缘真实折射身后的光。
 *
 * macOS 的 WebKit 不支持在 backdrop-filter 里用 SVG 位移滤镜，
 * 所以折射由着色器自己算：光是我们画的，玻璃的位置也知道，两者在同一帧合成。
 */
export const RIBBONS = ["source", "subtitle", "translate", "dub", "compose"] as const;
export type Ribbon = (typeof RIBBONS)[number];
export type LightMix = Partial<Record<Ribbon, number>>;

export interface LightState {
  mix: LightMix;
  /** 有任务在跑：流速加快，光带上出现脉冲 */
  running: boolean;
}

const MAX_SLABS = 10;
/** 光场纹理的边长上限；光是柔的，低分辨率足够，省下的都是 GPU */
const FIELD_SIZE = 320;
const FRAME_MS = 1000 / 30;
/** 任务长跑、没人操作时再降一档，把 GPU 让给识别和配音 */
const BACKGROUND_FRAME_MS = 1000 / 20;
/** 新出现的面板用这么久成形：弯折和不透明度一起长出来 */
const FORM_MS = 340;
/** 没人操作、也没有任务在跑，光会慢慢停住，不空耗电 */
const REST_AFTER_MS = 25_000;

/** 圆角、斜面宽度、折射位移（CSS 像素），和 index.css 里的玻璃尺寸对应 */
const GLASS: Record<string, { radius: number; bezel: number; bend: number; kind: number }> = {
  sheet: { radius: 18, bezel: 5, bend: 90, kind: 0 },
  pane: { radius: 18, bezel: 12, bend: 70, kind: 1 },
  capsule: { radius: 99, bezel: 9, bend: 34, kind: 2 },
};

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FIELD = `#version 300 es
precision highp float;
out vec4 color;
uniform vec2 size, frame;
uniform float aspect, time, energy, surge, paper;
uniform float weight[5];
uniform vec3 hue[5];
uniform vec3 base;
uniform int count;
uniform vec4 box[${MAX_SLABS}];
uniform vec4 look[${MAX_SLABS}];
uniform float presence[${MAX_SLABS}];

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

// 一束光带。at 是画面坐标，rim 是弧线离窗口边的远近
vec3 ribbons(vec3 sum, vec2 at, float rim, float gain, float t) {
  vec2 q = max(vec2((aspect * 1.05 - at.x) / (aspect * 1.02), 1.08 - at.y), 1e-3);
  float f = pow(pow(q.x, 2.6) + pow(q.y, 2.6), 1.0 / 2.6);
  float s = atan(q.y, q.x) / 1.5707963;
  for (int k = 0; k < 5; k++) {
    float n = float(k);
    float phase = n * 1.93;
    float wave = 0.056 * sin(s * 4.7 + phase - t * 0.9)
               + 0.030 * sin(s * 9.3 - phase * 1.3 - t * 1.3)
               + 0.028 * sin(s * 2.1 + phase * 2.0 + t * 0.5);
    float side = k % 2 == 0 ? 1.0 : -1.0;
    float width = 0.075 + 0.055 * sin(s * 3.7 + phase * 2.1 + t * 0.6);
    float x = (f - rim - (n - 2.0) * 0.026 - wave) * side / width;
    // 一侧利落、一侧散开，像悬着的光膜；利落的那条边最亮
    float sheet = smoothstep(-0.10, 0.12, x) * exp(-max(x, 0.0) * 1.05);
    float edge = exp(-pow((x - 0.05) / 0.085, 2.0));
    float flow = 0.62 + 0.38 * sin(s * 6.1 - t * 1.7 + phase * 1.7);
    float pulse = energy * pow(0.5 + 0.5 * sin(s * 9.4 - t * 5.2 + phase), 12.0);
    float front = surge > 0.0 ? exp(-pow((s - surge * 1.5 + 0.15) / 0.13, 2.0)) * (1.3 - surge) : 0.0;
    float amount = (sheet * 0.55 + edge * 0.85) * (flow + pulse * 1.8 + front * 3.2) * weight[k] * gain;
    if (paper > 0.5) {
      sum = mix(sum, hue[k], 1.0 - exp(-amount * 1.5));
      sum = mix(sum, vec3(1.0), clamp(edge * weight[k] * gain * 0.16, 0.0, 0.4));
    } else {
      sum += hue[k] * amount;
    }
  }
  return sum;
}

void main() {
  vec2 at = vec2(gl_FragCoord.x / size.x * aspect, 1.0 - gl_FragCoord.y / size.y);
  // 主光绕过内容区：从左下的侧栏升起，越过顶部，流向右上；右下角再给一层弱一些的回光
  vec3 sum = ribbons(base, at, 1.030, 1.0, time);
  sum = ribbons(sum, vec2(aspect, 1.0) - at, 1.045, 0.42, time * 0.8 + 11.0);
  if (paper < 0.5) sum = 1.0 - exp(-sum * 1.25);
  // 面板投影是柔的，在低分辨率这一层算完放进 alpha，上面一层直接用
  vec2 p = vec2(at.x / aspect, at.y) * frame;
  float shade = 0.0;
  for (int i = 0; i < count; i++) {
    vec2 extent = box[i].zw * 0.5;
    float r = min(look[i].x, min(extent.x, extent.y));
    vec2 q = abs(p - box[i].xy - extent - vec2(0.0, 5.0)) - extent + r;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
    shade = max(shade, exp(-max(d, 0.0) / 11.0) * presence[i]);
  }
  color = vec4(sqrt(sum) + (hash(gl_FragCoord.xy + fract(time)) - 0.5) / 255.0, 1.0 - shade * mix(0.38, 0.07, paper));
}`;

const GLAZE = `#version 300 es
precision highp float;
out vec4 color;
uniform sampler2D field;
uniform vec2 size;
uniform float dpr, paper;
uniform int count;
uniform vec4 box[${MAX_SLABS}];
uniform vec4 look[${MAX_SLABS}];
uniform float presence[${MAX_SLABS}];
uniform vec3 panel, tint, pointer;

const vec2 KEY = vec2(-0.55, -0.835);

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

vec3 lit(vec2 p, float lod) {
  vec3 c = textureLod(field, vec2(p.x / size.x, 1.0 - p.y / size.y), lod).rgb;
  return c * c;
}

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

vec3 vivid(vec3 c, float amount) {
  return max(mix(vec3(dot(c, LUMA)), c, amount), 0.0);
}

float slab(vec2 p, vec2 extent, float r, out vec2 n) {
  vec2 q = abs(p) - extent + r;
  vec2 m = max(q, 0.0);
  float len = length(m);
  n = (len > 1e-4 ? m / len : (q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0))) * sign(p);
  return len + min(max(q.x, q.y), 0.0) - r;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y * dpr - gl_FragCoord.y) / dpr;
  vec4 raw = textureLod(field, vec2(p.x / size.x, 1.0 - p.y / size.y), 0.0);
  vec3 c = raw.rgb * raw.rgb * raw.a;
  // 先用外框粗筛，命中的那一块才算圆角距离
  int hit = -1;
  for (int i = 0; i < count; i++) {
    vec2 q = p - box[i].xy;
    if (q.x > -1.0 && q.y > -1.0 && q.x < box[i].z + 1.0 && q.y < box[i].w + 1.0) hit = i;
  }
  float depth = 1.0;
  vec2 normal = vec2(0.0);
  if (hit >= 0) {
    vec2 extent = box[hit].zw * 0.5;
    depth = slab(p - box[hit].xy - extent, extent, min(look[hit].x, min(extent.x, extent.y)), normal);
  }

  if (depth < 0.6) {
    float bezel = look[hit].y, kind = look[hit].w, formed = presence[hit];
    float t = clamp(-depth / bezel, 0.0, 1.0);
    vec2 reach = p - pointer.xy;
    float near = pointer.z * exp(-dot(reach, reach) / 26000.0);
    bool sheet = kind < 0.5;
    vec3 body;
    if (sheet && -depth > bezel + 1.0) {
      // 内容面板里面是实底，只在靠边处透进一点光；这块面积最大，走最短的路
      body = mix(panel, lit(p, 3.4), (0.05 + 0.22 * exp((depth + bezel) / 20.0)) * mix(1.0, 0.7, paper));
    } else {
      // 凸斜面把光往里折；红绿蓝折得略有先后，边缘就有一丝色散
      vec2 bend = normal * pow(1.0 - t, 2.2) * look[hit].z * formed;
      float frost = sheet ? 1.2 : mix(0.4, 3.6, smoothstep(0.0, 1.0, t));
      vec3 g = lit(p - bend, frost);
      if (t < 1.0) {
        g.r = lit(p - bend * 1.12, frost).r;
        g.b = lit(p - bend * 0.88, frost).b;
      }

      if (sheet) {
        vec3 rim = mix(vivid(g, 1.25) * 1.7 + 0.008, vivid(g, 1.5) * 1.02 + 0.01, paper);
        vec3 inner = mix(panel, lit(p, 3.4), 0.27 * mix(1.0, 0.7, paper));
        body = mix(rim, inner, smoothstep(-0.5, 0.5, -depth - bezel));
        body += smoothstep(1.4, 0.0, abs(depth + bezel)) * mix(0.004 + g * 0.35, vec3(0.05), paper);
        body += near * (1.0 - smoothstep(0.55, 1.0, t)) * mix(0.02 + g * 0.9, vec3(0.10), paper);
      } else {
        // 玻璃上有文字：越往里越收敛，光再亮，底子的亮度也有上限
        float calmness = smoothstep(0.0, 1.0, t);
        vec3 glow = vivid(g, 1.25) * mix(1.45, 1.0, paper);
        glow *= mix(1.0, 0.17 / (0.17 + dot(glow, LUMA)), calmness * (1.0 - paper));
        body = mix(glow, tint, mix(0.18, 0.56, calmness));
        body += near * mix(0.010 + g * 0.10, vec3(0.05), paper);
      }

      // 受光的两侧有一线高光，颜色取自身后的光；浅色下背光面压一条暗线，边界才清楚
      float line = smoothstep(1.7, 0.2, abs(depth + 0.75));
      if (line > 0.0) {
        float facing = dot(normal, KEY);
        float key = pow(max(facing, 0.0), 2.5) + 0.55 * pow(max(-facing, 0.0), 3.0);
        vec3 glint = mix(0.05 + vivid(g, 1.1) * 3.4, vec3(1.0), paper);
        body += line * (key + 0.06 + near * 0.85) * glint * mix(1.0, 0.75, paper);
        body *= 1.0 - paper * line * (1.0 - key) * 0.10;
      }
    }
    c = mix(c, body, smoothstep(0.55, -0.45, depth) * formed);
  }
  color = vec4(pow(max(c, 0.0), vec3(1.0 / 2.2)) + (hash(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
}`;

const linear = (hex: string) => [1, 3, 5].map((at) => (parseInt(hex.slice(at, at + 2), 16) / 255) ** 2.2);

const PALETTE = {
  dark: {
    base: linear("#0b0b10"),
    panel: linear("#17171a"),
    tint: linear("#1a1a1f"),
    hue: ["#8fa3d6", "#7a45ff", "#1f7dff", "#0fd6bd", "#ff2f7a"].flatMap(linear),
  },
  light: {
    base: linear("#e8eaf2"),
    panel: linear("#fcfcfd"),
    tint: linear("#f7f8fb"),
    hue: ["#8ea6e6", "#8a63ff", "#3f94ff", "#1fd0b8", "#ff5f9a"].flatMap(linear),
  },
};

function link(gl: WebGL2RenderingContext, fragment: string): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type) as WebGLShader;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const reason = gl.getProgramInfoLog(program)
      || gl.getAttachedShaders(program)?.map((shader) => gl.getShaderInfoLog(shader)).join("\n");
    throw new Error(`light field shader: ${reason}`);
  }
  return program;
}

function uniforms(gl: WebGL2RenderingContext, program: WebGLProgram) {
  const cache = new Map<string, WebGLUniformLocation | null>();
  return (name: string) => {
    if (!cache.has(name)) cache.set(name, gl.getUniformLocation(program, name));
    return cache.get(name) ?? null;
  };
}

export interface LightField {
  /** 页面、任务或布局变了，让光动起来 */
  wake: () => void;
  /** 开始处理的那一下：一道光从左扫到右 */
  surge: () => void;
  dispose: () => void;
}

/** 起不来（没有 WebGL2、着色器编译失败）就返回 null，由 CSS 画静态玻璃。 */
export function createLightField(canvas: HTMLCanvasElement, read: () => LightState): LightField | null {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
  });
  if (!gl) return null;

  let fieldProgram: WebGLProgram;
  let glazeProgram: WebGLProgram;
  try {
    fieldProgram = link(gl, FIELD);
    glazeProgram = link(gl, GLAZE);
  } catch (error) {
    console.warn(error);
    return null;
  }
  const fieldAt = uniforms(gl, fieldProgram);
  const glazeAt = uniforms(gl, glazeProgram);
  const root = canvas.parentElement ?? document.body;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  const compact = window.matchMedia("(max-width: 1023px)");

  gl.bindVertexArray(gl.createVertexArray());
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
  const target = gl.createFramebuffer();

  const weights = new Float32Array(RIBBONS.length);
  const boxes = new Float32Array(MAX_SLABS * 4);
  const looks = new Float32Array(MAX_SLABS * 4);
  const presence = new Float32Array(MAX_SLABS);
  let bornAt = new Map<Element, number>();
  const pointer = { x: 0, y: 0, toX: 0, toY: 0, on: 0, toOn: 0 };
  let count = 0;
  let layoutKey = "";
  let fieldW = 0;
  let fieldH = 0;
  let time = 40;
  let speed = 0;
  let energy = 0;
  let surgeAt = -Infinity;
  let awakeUntil = performance.now() + REST_AFTER_MS;
  let last = 0;
  let raf = 0;
  let probe = 0;
  /** 有面板正在浮现，还得接着画 */
  let forming = false;
  let disposed = false;

  const observer = new ResizeObserver(schedule);

  /** 返回真表示画面该重画：面板挪了、变了大小，或正在浮现 */
  const measure = (now: number): boolean => {
    const width = Math.max(1, root.clientWidth);
    const height = Math.max(1, root.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const seen = new Map<Element, number>();
    forming = false;
    count = 0;
    // 窄窗口里面板跟着页面滚动，由 CSS 画边框，画布只管侧栏和工具栏
    const selector = compact.matches ? '[data-glass="pane"], [data-glass="capsule"]' : "[data-glass]";
    for (const element of root.querySelectorAll<HTMLElement>(selector)) {
      if (count === MAX_SLABS) break;
      const rect = element.getBoundingClientRect();
      const glass = GLASS[element.dataset.glass ?? ""];
      if (!glass || rect.width < 8 || rect.height < 8) continue;
      boxes.set([rect.left, rect.top, rect.width, rect.height], count * 4);
      looks.set([glass.radius, glass.bezel, glass.bend, glass.kind], count * 4);
      const born = bornAt.get(element) ?? (calm.matches ? 0 : now);
      const age = Math.min(1, (now - born) / FORM_MS);
      presence[count] = 1 - (1 - age) ** 3;
      forming ||= age < 1;
      seen.set(element, born);
      if (!bornAt.has(element)) observer.observe(element);
      count += 1;
    }
    for (const element of bornAt.keys()) if (!seen.has(element)) observer.unobserve(element);
    bornAt = seen;
    const key = `${width}x${height}@${dpr}:${boxes.subarray(0, count * 4).join()}`;
    if (key === layoutKey) return forming;
    layoutKey = key;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const scale = FIELD_SIZE / Math.max(width, height);
    const nextW = Math.max(2, Math.round(width * scale));
    const nextH = Math.max(2, Math.round(height * scale));
    if (nextW !== fieldW || nextH !== fieldH) {
      fieldW = nextW;
      fieldH = nextH;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, fieldW, fieldH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    }
    return true;
  };

  const draw = (now: number) => {
    const paper = document.documentElement.classList.contains("dark") ? 0 : 1;
    const palette = paper ? PALETTE.light : PALETTE.dark;
    const width = root.clientWidth;
    const height = root.clientHeight;
    const surge = (now - surgeAt) / 1300;

    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, fieldW, fieldH);
    gl.useProgram(fieldProgram);
    gl.uniform2f(fieldAt("size"), fieldW, fieldH);
    gl.uniform1f(fieldAt("aspect"), width / height);
    gl.uniform1f(fieldAt("time"), time);
    gl.uniform1f(fieldAt("energy"), energy);
    gl.uniform1f(fieldAt("surge"), surge > 0 && surge < 1.3 ? surge : 0);
    gl.uniform1f(fieldAt("paper"), paper);
    gl.uniform1fv(fieldAt("weight"), weights);
    gl.uniform3fv(fieldAt("hue"), palette.hue);
    gl.uniform3fv(fieldAt("base"), palette.base);
    gl.uniform2f(fieldAt("frame"), width, height);
    gl.uniform1i(fieldAt("count"), count);
    gl.uniform4fv(fieldAt("box"), boxes);
    gl.uniform4fv(fieldAt("look"), looks);
    gl.uniform1fv(fieldAt("presence"), presence);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.generateMipmap(gl.TEXTURE_2D);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(glazeProgram);
    gl.uniform2f(glazeAt("size"), width, height);
    gl.uniform1f(glazeAt("dpr"), canvas.width / width);
    gl.uniform1f(glazeAt("paper"), paper);
    gl.uniform1i(glazeAt("count"), count);
    gl.uniform4fv(glazeAt("box"), boxes);
    gl.uniform4fv(glazeAt("look"), looks);
    gl.uniform1fv(glazeAt("presence"), presence);
    gl.uniform3f(glazeAt("pointer"), pointer.x, pointer.y, pointer.on);
    gl.uniform3fv(glazeAt("panel"), palette.panel);
    gl.uniform3fv(glazeAt("tint"), palette.tint);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const frame = (now: number) => {
    raf = 0;
    if (disposed) return;
    const tracking = Math.abs(pointer.toX - pointer.x) + Math.abs(pointer.toY - pointer.y) > 0.5 || Math.abs(pointer.toOn - pointer.on) > 0.01;
    if (!measure(now) && !tracking && now - last < (now < awakeUntil ? FRAME_MS : BACKGROUND_FRAME_MS) - 3) {
      schedule();
      return;
    }
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const state = read();
    const still = calm.matches;
    const flowing = !still && !document.hidden && (now < awakeUntil || (state.running && document.hasFocus()));
    const ease = still ? 1 : 1 - Math.exp(-dt / 0.45);
    speed += ((flowing ? (state.running ? 0.42 : 0.2) : 0) - speed) * (1 - Math.exp(-dt / 0.9));
    energy += ((state.running && !still ? 1 : 0) - energy) * ease;
    const follow = still ? 1 : 1 - Math.exp(-dt / 0.09);
    pointer.x += (pointer.toX - pointer.x) * follow;
    pointer.y += (pointer.toY - pointer.y) * follow;
    pointer.on += (pointer.toOn - pointer.on) * (still ? 1 : 1 - Math.exp(-dt / 0.22));
    let unsettled = tracking;
    RIBBONS.forEach((ribbon, index) => {
      const goal = state.mix[ribbon] ?? 0;
      const gap = goal - weights[index];
      // 存进去的是单精度，不能拿它和目标值判相等，否则永远停不下来
      if (Math.abs(gap) < 0.004) return;
      weights[index] += gap * ease;
      unsettled = true;
    });
    time += speed * dt;
    draw(now);
    if (flowing || forming || speed > 0.004 || unsettled || now - surgeAt < 1800) schedule();
  };

  function schedule() {
    if (!raf && !disposed) raf = requestAnimationFrame(frame);
  }

  const wake = () => {
    awakeUntil = performance.now() + REST_AFTER_MS;
    schedule();
  };
  const rest = () => {
    awakeUntil = performance.now();
    pointer.toOn = 0;
    schedule();
  };
  const point = (event: PointerEvent) => {
    if (pointer.on < 0.02) { pointer.x = event.clientX; pointer.y = event.clientY; }
    pointer.toX = event.clientX;
    pointer.toY = event.clientY;
    pointer.toOn = 1;
    wake();
  };
  const leave = () => { pointer.toOn = 0; schedule(); };

  observer.observe(root);
  // 任务自己跑完、数据刚读好，布局会在没人动鼠标时变化；休眠中也要让玻璃跟上
  const rearranged = new MutationObserver(() => {
    if (raf || probe) return;
    probe = requestAnimationFrame((now) => {
      probe = 0;
      if (!disposed && measure(now)) frame(now);
    });
  });
  rearranged.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "data-glass"] });
  const themed = new MutationObserver(schedule);
  themed.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  const inputs = ["keydown", "wheel", "focus"] as const;
  for (const name of inputs) window.addEventListener(name, wake, { passive: true });
  window.addEventListener("pointermove", point, { passive: true });
  window.addEventListener("pointerdown", point, { passive: true });
  document.documentElement.addEventListener("pointerleave", leave);
  window.addEventListener("blur", rest);
  document.addEventListener("visibilitychange", wake);
  const lost = (event: Event) => {
    event.preventDefault();
    dispose();
    document.documentElement.dataset.light = "off";
  };
  canvas.addEventListener("webglcontextlost", lost);

  function dispose() {
    disposed = true;
    cancelAnimationFrame(raf);
    cancelAnimationFrame(probe);
    observer.disconnect();
    rearranged.disconnect();
    themed.disconnect();
    for (const name of inputs) window.removeEventListener(name, wake);
    window.removeEventListener("pointermove", point);
    window.removeEventListener("pointerdown", point);
    document.documentElement.removeEventListener("pointerleave", leave);
    window.removeEventListener("blur", rest);
    document.removeEventListener("visibilitychange", wake);
    canvas.removeEventListener("webglcontextlost", lost);
  }

  measure(performance.now());
  RIBBONS.forEach((ribbon, index) => { weights[index] = read().mix[ribbon] ?? 0; });
  draw(performance.now());
  schedule();
  return {
    wake,
    surge: () => { surgeAt = performance.now(); wake(); },
    dispose,
  };
}
