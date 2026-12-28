// 水の計算と、画面を描くシェーダー。uSize は画面の大きさ(短辺=1、y は上向き)

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 o;
`;

export const COPY = `${HEAD}
uniform sampler2D uTex;
void main(){ o = texture(uTex, vUv); }`;

// ---- 流れ ----
export const ADVECT = `${HEAD}
uniform sampler2D uVel;
uniform vec2 uSize;
uniform float uDt, uDamp;
uniform vec4 uVortex;   // x, y, 半径, 回る強さ
void main(){
  vec2 v = texture(uVel, vUv - texture(uVel, vUv).xy * uDt / uSize).xy * exp(-uDamp * uDt);
  vec2 d = vUv * uSize - uVortex.xy;
  float r = length(d) + 1e-5, k = exp(-pow(r / max(uVortex.z, 1e-3), 2.0));
  v += vec2(-d.y, d.x) / r * uVortex.w * k * uDt * 0.4;
  o = vec4(clamp(v, -2.0, 2.0), 0.0, 1.0);
}`;

const NEIGHBOURS = `
vec2 px = 1.0 / vec2(textureSize(uVel, 0));
vec2 L = texture(uVel, vUv - vec2(px.x, 0)).xy, R = texture(uVel, vUv + vec2(px.x, 0)).xy;
vec2 B = texture(uVel, vUv - vec2(0, px.y)).xy, T = texture(uVel, vUv + vec2(0, px.y)).xy;`;

export const CURL = `${HEAD}
uniform sampler2D uVel;
void main(){ ${NEIGHBOURS}
  o = vec4(0.5 * (R.y - L.y - T.x + B.x), 0, 0, 1);
}`;

export const VORTICITY = `${HEAD}
uniform sampler2D uVel, uCurl;
uniform float uDt;
void main(){
  vec2 px = 1.0 / vec2(textureSize(uVel, 0));
  float c = texture(uCurl, vUv).x;
  vec2 g = vec2(abs(texture(uCurl, vUv + vec2(px.x, 0)).x) - abs(texture(uCurl, vUv - vec2(px.x, 0)).x),
                abs(texture(uCurl, vUv + vec2(0, px.y)).x) - abs(texture(uCurl, vUv - vec2(0, px.y)).x));
  g /= length(g) + 1e-4;
  o = vec4(texture(uVel, vUv).xy + vec2(g.y, -g.x) * c * 2.5 * uDt, 0, 1);
}`;

export const DIVERGENCE = `${HEAD}
uniform sampler2D uVel;
void main(){ ${NEIGHBOURS}
  vec2 C = texture(uVel, vUv).xy;
  if (vUv.x < px.x) L.x = -C.x;
  if (vUv.x > 1.0 - px.x) R.x = -C.x;
  if (vUv.y < px.y) B.y = -C.y;
  if (vUv.y > 1.0 - px.y) T.y = -C.y;
  o = vec4(0.5 * (R.x - L.x + T.y - B.y), 0, 0, 1);
}`;

export const PRESSURE = `${HEAD}
uniform sampler2D uPressure, uDiv;
void main(){
  vec2 px = 1.0 / vec2(textureSize(uPressure, 0));
  float s = texture(uPressure, vUv - vec2(px.x, 0)).x + texture(uPressure, vUv + vec2(px.x, 0)).x
          + texture(uPressure, vUv - vec2(0, px.y)).x + texture(uPressure, vUv + vec2(0, px.y)).x;
  o = vec4((s - texture(uDiv, vUv).x) * 0.25, 0, 0, 1);
}`;

export const GRADIENT = `${HEAD}
uniform sampler2D uVel, uPressure;
void main(){
  vec2 px = 1.0 / vec2(textureSize(uVel, 0));
  vec2 g = vec2(texture(uPressure, vUv + vec2(px.x, 0)).x - texture(uPressure, vUv - vec2(px.x, 0)).x,
                texture(uPressure, vUv + vec2(0, px.y)).x - texture(uPressure, vUv - vec2(0, px.y)).x);
  o = vec4(texture(uVel, vUv).xy - 0.5 * g, 0, 1);
}`;

export const SPLAT_VEL = `${HEAD}
uniform vec2 uSize, uPos, uForce;
uniform float uRadius;
void main(){
  vec2 d = vUv * uSize - uPos;
  o = vec4(uForce * exp(-dot(d, d) / (uRadius * uRadius)), 0, 0);
}`;

// ---- 波 (r:高さ g:速さ) ----
export const WAVE = `${HEAD}
uniform sampler2D uWave;
uniform float uDamp;
void main(){
  vec2 px = 1.0 / vec2(textureSize(uWave, 0));
  vec2 c = texture(uWave, vUv).xy;
  float avg = 0.2 * (texture(uWave, vUv - vec2(px.x, 0)).x + texture(uWave, vUv + vec2(px.x, 0)).x
                   + texture(uWave, vUv - vec2(0, px.y)).x + texture(uWave, vUv + vec2(0, px.y)).x)
            + 0.05 * (texture(uWave, vUv - px).x + texture(uWave, vUv + px).x
                    + texture(uWave, vUv + vec2(px.x, -px.y)).x + texture(uWave, vUv + vec2(-px.x, px.y)).x);
  float v = (c.y + (avg - c.x) * 1.25) * uDamp;
  o = vec4((c.x + v) * 0.9985, v, 0, 1);
}`;

export const DROP = `${HEAD}
uniform vec2 uSize, uPos;
uniform float uRadius, uAmp;
void main(){
  float d = length(vUv * uSize - uPos) / uRadius;
  o = vec4(d < 1.0 ? uAmp * (0.5 + 0.5 * cos(3.14159 * d)) : 0.0, 0, 0, 0);
}`;

// ---- 墨 (r:濡れた墨 g:紙に残った跡、b と a はそのうち小魚になる線のぶん) ----
export const SPLAT_INK = `${HEAD}
uniform sampler2D uNoise;
uniform vec2 uSize, uA, uB;
uniform float uRa, uRb, uAmount, uRough, uRag;
uniform vec4 uChannels;
void main(){
  vec2 p = vUv * uSize, ab = uB - uA;
  float len = length(ab);
  vec2 dir = len > 1e-5 ? ab / len : vec2(1, 0);
  float h = clamp(dot(p - uA, dir) / max(len, 1e-5), 0.0, 1.0);
  float r = mix(uRa, uRb, h);
  // 輪郭は向きごとのむらと、紙の繊維の毛羽で崩す
  vec2 from = p - uA - ab * h;
  float dist = length(from);
  vec2 around = from / max(dist, 1e-5);
  float n = texture(uNoise, around * 0.11 + (uA + ab * h) * 0.9).r - 0.5;
  float f = texture(uNoise, around * 0.6 + p * 1.3).g - 0.5;
  float d = dist + (n * 0.8 + f * 0.55) * r * uRag;
  float m = 1.0 - smoothstep(r * 0.6, r * 1.05, d);
  // かすれ: 進む向きに沿った筋
  float across = dot(p - uA, vec2(-dir.y, dir.x)) / max(r, 1e-4);
  float streak = texture(uNoise, vec2(across * 0.014 + 0.3, dot(p, dir) * 0.05)).g;
  float gap = smoothstep(0.3, 0.7, texture(uNoise, p * 0.9 + 0.2).r);
  m *= mix(1.0, smoothstep(0.38, 0.55, streak) * (0.7 + 0.5 * gap), uRough);
  // 穂先の筋と、墨の含みのむら
  m *= 0.55 + 0.9 * texture(uNoise, vec2(across * 0.009 + 0.7, dot(p, dir) * 0.02)).g;
  m *= 0.7 + 0.6 * texture(uNoise, p * 1.7 + 0.5).r;
  o = m * uAmount * uChannels;
}`;

export const INK = `${HEAD}
uniform sampler2D uInk, uVel, uNoise;
uniform vec2 uSize;
uniform float uDt, uSettle, uFade, uSubtract;
uniform vec4 uVortex;
uniform vec4 uBurst[3];  // x, y, 広がった半径, 強さ
void main(){
  vec2 p = vUv * uSize;
  vec2 v = texture(uVel, vUv).xy;
  vec2 d = p - uVortex.xy;
  float r = length(d) + 1e-5;
  float k = smoothstep(0.0, uVortex.z * 0.5, r) * exp(-pow(r / max(uVortex.z, 1e-3), 2.0));
  v += (vec2(-d.y, d.x) * uVortex.w * 0.55 - d * abs(uVortex.w) * 0.05) / r * k;
  for (int i = 0; i < 3; i++) {
    vec2 e = p - uBurst[i].xy;
    float l = length(e) + 1e-5;
    float n = texture(uNoise, e / l * 0.35 + 0.1).r;
    v += e / l * uBurst[i].w * exp(-pow((l - uBurst[i].z * 0.6) / (uBurst[i].z * 0.6 + 0.02), 2.0)) * (0.2 + 1.6 * n);
  }
  vec2 back = vUv - v * uDt / uSize;
  vec2 px = 1.0 / vec2(textureSize(uInk, 0));
  vec2 wet = texture(uInk, back).rb;
  vec2 avg = 0.25 * (texture(uInk, back - vec2(px.x, 0)).rb + texture(uInk, back + vec2(px.x, 0)).rb
                   + texture(uInk, back - vec2(0, px.y)).rb + texture(uInk, back + vec2(0, px.y)).rb);
  // にじみ: 紙の繊維が多い所へ伸びる
  float fib = texture(uNoise, mat2(0.8, 0.6, -0.6, 0.8) * p * 2.3).b * texture(uNoise, mat2(0.5, -0.87, 0.87, 0.5) * p * 2.1).b * 2.0;
  wet = mix(wet, avg, clamp(fib * fib * 0.35, 0.0, 0.5));
  vec2 settle = wet * uSettle;
  wet = clamp(wet - settle - uDt * 0.004, 0.0, 1.3);
  vec2 dry = texture(uInk, vUv).ga;
  dry = min(vec2(0.4), dry + settle * 0.35 * (0.3 + 1.2 * texture(uNoise, p * 0.6).g));
  dry = max(vec2(0.0), dry * uFade - uSubtract);
  o = vec4(wet.x, dry.x, min(wet.y, wet.x), min(dry.y, dry.x));
}`;

// 画面のうち墨で埋まった割合を調べるための縮小版
export const COVERAGE = `${HEAD}
uniform sampler2D uInk;
void main(){
  vec2 c = texture(uInk, vUv).rg;
  o = vec4(step(0.07, c.r * 0.6 + c.g), 0, 0, 1);
}`;

// ---- 画面 ----
// 合成と小魚で同じものを使う部分。紙の目、波の歪み、夜の前線、霧
const PAPER_GLSL = `
uniform sampler2D uNoise;
uniform vec2 uSize;
float noise(vec2 p){ return texture(uNoise, p).r; }
float grain(vec2 p){ return texture(uNoise, p).g; }
// 一方向の繊維に粒を混ぜて、織り目に見えないようにする
float paperFib(vec2 p){ return texture(uNoise, mat2(0.98, 0.2, -0.2, 0.98) * p * 1.3).b * 0.55 + grain(p * 1.4 + 0.61) * 0.45; }
`;

const SCENERY_GLSL = `
uniform sampler2D uWave;
uniform vec4 uSky;    // 霧, 雨雲, 暮れ, 夕の映り込みの裂け
uniform vec4 uNight;  // 紺の割合, 前線の向き, 月, 星
uniform float uTime, uMistAlpha;
const vec3 PAPER = vec3(0.945, 0.920, 0.860);
const vec3 INKC = vec3(0.090, 0.100, 0.120);
// 夜: 紺の紙に金泥
const vec3 INDIGO = vec3(0.055, 0.085, 0.200);
const vec3 GOLD = vec3(0.930, 0.750, 0.380);

// 波の高さ h と傾き grad。返り値は映る物の歪み
vec2 waveAt(vec2 uv, vec2 p, out float h, out vec2 grad, out float crest){
  // 波は紙の上で少し歪めて読み、真円を崩す
  vec2 jitter = vec2(noise(p * 0.8), noise(p * 0.8 + 0.37)) - 0.5;
  jitter += (vec2(noise(p * 3.0 + 0.1), noise(p * 3.0 + 0.71)) - 0.5) * 0.35;
  vec2 wuv = uv + jitter * 0.04 / uSize;
  vec2 wx = 1.6 / vec2(textureSize(uWave, 0));
  h = texture(uWave, wuv).x;
  float hl = texture(uWave, wuv - vec2(wx.x, 0)).x, hr = texture(uWave, wuv + vec2(wx.x, 0)).x;
  float hb = texture(uWave, wuv - vec2(0, wx.y)).x, ht = texture(uWave, wuv + vec2(0, wx.y)).x;
  grad = vec2(hr - hl, ht - hb) * 0.65;
  crest = 4.0 * h - hl - hr - hb - ht;
  return clamp(grad * 0.09, -0.03, 0.03);
}

// 紺は前線となって紙に染み、朝は別の向きから抜ける。正なら紺の側
float nightFront(vec2 uv, vec2 p, float fib){
  if (uNight.x <= 0.0) return -1.0;
  float order = mix(1.0 - uv.y, uv.x * 0.85 + (1.0 - uv.y) * 0.15, uNight.y);
  // 大きな舌状のむらに、紙の繊維の毛羽を足す
  float ragged = (textureLod(uNoise, p * 0.55 + 0.31, 2.5).r - 0.5) * 1.5
               + (textureLod(uNoise, p * 1.7 + 0.77, 1.5).r - 0.5) * 0.4;
  return mix(-0.1, 1.1, uNight.x) - (order * 0.7 + 0.15 + ragged * 0.24 + (fib - 0.5) * 0.016);
}
float nightAt(float front){ return smoothstep(-0.04, 0.04, front); } // 繊維の毛羽より広くぼかし、にじみに見せる
vec3 inkColor(vec2 p, float night){ return mix(INKC, GOLD * (0.86 + 0.28 * grain(p * 1.1 + 0.4)), night); }
// 生き物ごとの淡彩。hue 0〜1 で墨・藍・代赭・緑青・葡萄、夜は金・銀・赤金・青金・藤。amount は色の強さ
vec3 tinted(vec3 ink, float hue, float amount, float night){
  int k = int(hue * 5.0);
  if (k == 0) return ink;
  vec3 day = k == 1 ? vec3(0.075, 0.185, 0.360) : k == 2 ? vec3(0.390, 0.210, 0.095)
           : k == 3 ? vec3(0.075, 0.285, 0.215) : vec3(0.290, 0.125, 0.290);
  vec3 dark = k == 1 ? vec3(0.780, 0.820, 0.860) : k == 2 ? vec3(0.900, 0.600, 0.400)
            : k == 3 ? vec3(0.660, 0.800, 0.520) : vec3(0.780, 0.680, 0.860);
  return mix(ink, mix(day, dark, night), amount * 0.8);
}

// 霧は一番上に薄くかかる。払うと流れる。a は濃さ
vec4 fogVeil(vec2 p, vec2 bend, float fib, float night){
  if (uSky.x <= 0.0) return vec4(0.0);
  vec2 fp = (p + bend * 0.4) * vec2(0.45, 1.05);
  float fn = noise(fp + vec2(uTime * 0.007, 0.0) + noise(fp * 1.6 - uTime * 0.004) * 0.45);
  float veil = uSky.x * uMistAlpha * (0.1 + 0.62 * smoothstep(0.36, 0.68, fn)) * (0.9 + 0.2 * fib);
  return vec4(mix(vec3(0.950, 0.938, 0.900), vec3(0.17, 0.21, 0.34), night), veil);
}
`;

// 墨の場が画面でどれだけの濃さになるか。take=1 なら印のぶんを除いた残り
const LOOK_GLSL = `
uniform sampler2D uInk;
vec2 inkAt(vec2 uv, float take){ vec4 t = texture(uInk, uv); return max(t.rg - min(t.ba, t.rg) * take, 0.0); }
float inkLook(vec2 iuv, vec2 p, float fog, float take){
  vec4 n1 = texture(uNoise, p * 0.42 + 0.3);
  float fib = paperFib(p);
  vec2 ix = (2.2 + fog * 4.0) / vec2(textureSize(uInk, 0));
  vec2 ink = inkAt(iuv, take);
  float around = 0.25 * (inkAt(iuv + vec2(ix.x, 0), take).r + inkAt(iuv - vec2(ix.x, 0), take).r
                       + inkAt(iuv + vec2(0, ix.y), take).r + inkAt(iuv - vec2(0, ix.y), take).r);
  float fine = grain(p * 1.4 + 0.23);
  float aroundDry = 0.25 * (inkAt(iuv + vec2(ix.x * 2.0, 0), take).g + inkAt(iuv - vec2(ix.x * 2.0, 0), take).g
                          + inkAt(iuv + vec2(0, ix.y * 2.0), take).g + inkAt(iuv - vec2(0, ix.y * 2.0), take).g);
  // 乾いた跡はむらになり、縁に墨がたまる
  float mottle = noise(p * 2.6 + 0.19);
  float dry = ink.g * (0.45 + 0.6 * fib) * (0.15 + 1.7 * smoothstep(0.3, 0.7, mottle))
            + max(0.0, ink.g - aroundDry) * 0.9;
  dry = clamp(dry * smoothstep(0.0, 0.5, fine + ink.g), 0.0, 0.38);
  float w = mix(ink.r, around, fog * 0.75);
  float body = smoothstep(0.015, 0.75, w);
  float edge = clamp((w - around) * 2.6, 0.0, 1.0) * smoothstep(0.03, 0.2, w) * (1.0 - fog);
  float tooth = smoothstep(0.0, 0.55, w * 2.2 + fine - 0.42 + (fib - 0.5));
  float wet = clamp(body * (0.72 + 0.32 * n1.r) * (0.88 + 0.24 * fib) * tooth + edge * 0.45, 0.0, 0.94);
  return 1.0 - (1.0 - dry) * (1.0 - wet);
}
`;

// 16点の曲線。返り値は (始点からの割合, 符号つきの距離)。両端の外は接線の向きに測る
const CURVE_GLSL = `
vec2 nearCurve(vec2 p, vec2 pts[16]){
  float best = 1e3, s = 0.0, lat = 0.0;
  for (int i = 0; i < 15; i++) {
    vec2 a = pts[i], ab = pts[i + 1] - a, ap = p - a;
    float h = dot(ap, ab) / max(dot(ab, ab), 1e-10);
    h = clamp(h, i == 0 ? -8.0 : 0.0, i == 14 ? 9.0 : 1.0);
    vec2 r = ap - ab * h;
    float d = length(r);
    if (d < best) {
      best = d;
      s = (float(i) + h) / 15.0;
      lat = ab.x * r.y - ab.y * r.x < 0.0 ? -d : d;
    }
  }
  return vec2(s, lat);
}
`;

// 線の墨を (線に沿う向き, 横の向き) の帯に写す
export const CAPTURE = `${HEAD}${PAPER_GLSL}${LOOK_GLSL}
uniform vec2 uCurve[16];
uniform float uHalf, uFog;
void main(){
  float at = clamp(vUv.x, 0.0, 1.0) * 15.0;
  int i = min(int(at), 14);
  vec2 ab = uCurve[i + 1] - uCurve[i], n = vec2(-ab.y, ab.x) / max(length(ab), 1e-6);
  float v = vUv.y * 2.0 - 1.0;
  vec2 p = uCurve[i] + ab * (at - float(i)) + n * v * uHalf;
  vec2 uv = p / uSize;
  float all = inkLook(uv, p, uFog, 0.0), rest = inkLook(uv, p, uFog, 1.0);
  // 残りの墨の上に重ねると、今の見た目になる濃さ
  float a = clamp(1.0 - (1.0 - all) / max(1.0 - rest, 0.02), 0.0, 1.0);
  o = vec4(a * (1.0 - smoothstep(0.82, 1.0, abs(v))), 0, 0, 1);
}`;

// 写した範囲の印つきの墨を、水面から外す
export const LIFT = `${HEAD}${CURVE_GLSL}
uniform sampler2D uInk;
uniform vec2 uSize;
uniform vec2 uCurve[16];
uniform float uHalf;
void main(){
  vec4 t = texture(uInk, vUv);
  vec2 q = nearCurve(vUv * uSize, uCurve);
  float mask = 1.0 - smoothstep(uHalf * 0.82, uHalf, abs(q.y));
  mask *= step(-0.01, q.x) * step(q.x, 1.01);
  o = vec4(t.rg - min(t.ba, t.rg) * mask, t.ba * (1.0 - mask));
}`;

export const SMALL_VERTEX = `#version 300 es
// 属性は配列にできないので、背骨の16点を8つに分ける
layout(location = 0) in vec4 aS0;
layout(location = 1) in vec4 aS1;
layout(location = 2) in vec4 aS2;
layout(location = 3) in vec4 aS3;
layout(location = 4) in vec4 aS4;
layout(location = 5) in vec4 aS5;
layout(location = 6) in vec4 aS6;
layout(location = 7) in vec4 aS7;
layout(location = 8) in vec4 aLook;   // 長さ, 集まった割合, 残っている濃さ, 写しの行と個体差
layout(location = 9) in vec4 aExt;    // 線の太さ, 両端の余白の割合, 描いた速さ, 種類+色
uniform vec2 uSize;
uniform float uHalf;
out vec2 vP;
flat out vec4 vSpine[8];
flat out vec4 vLook;
flat out vec4 vExt;
void main(){
  vec2 lo = vec2(1e3), hi = vec2(-1e3);
  vec4 spine[8] = vec4[8](aS0, aS1, aS2, aS3, aS4, aS5, aS6, aS7);
  for (int i = 0; i < 8; i++) {
    lo = min(lo, min(spine[i].xy, spine[i].zw));
    hi = max(hi, max(spine[i].xy, spine[i].zw));
    vSpine[i] = spine[i];
  }
  float pad = mix(uHalf * 1.2, aLook.x * (aExt.w < 1.0 ? 0.3 : 0.46), aLook.y) + 0.006;
  vP = mix(lo - pad, hi + pad, vec2(gl_VertexID & 1, gl_VertexID >> 1));
  vLook = aLook;
  vExt = aExt;
  gl_Position = vec4(vP / uSize * 2.0 - 1.0, 0.0, 1.0);
}`;

export const SMALL = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vP;
flat in vec4 vSpine[8];
flat in vec4 vLook;
flat in vec4 vExt;
out vec4 o;
${PAPER_GLSL}${SCENERY_GLSL}${CURVE_GLSL}
uniform sampler2D uStrips;
uniform float uHalf;

// 一筆で描いたような小魚の半身の幅(長さに対する比)。s は頭0〜尾1
// ゆっくり描くと丸く、さっと描くと細い
float fatness(float K){ return (0.9 + 0.22 * fract(K * 7.31)) * mix(1.28, 0.7, vExt.z); }
float sat(float x){ return clamp(x, 0.0, 1.0); }
// 種類の番号は shoal.js の SPECIES と同じ
float wideAt(float s, float K){
  int kind = int(vExt.w);
  if (kind == 1) {        // 金魚: 丸い胴に、大きく開く尾
    float trunk = mix(0.165 * pow(sin(sat(s / 0.26) * 1.5708), 0.6), 0.035, smoothstep(0.24, 0.56, s));
    return max(trunk, s < 0.5 ? 0.0 : 0.035 + 0.25 * pow(sat((s - 0.5) / 0.5), 0.75));
  }
  if (kind == 2) return 0.004 + 0.04 * pow(sat(s / 0.06), 0.5) * (1.0 - 0.8 * smoothstep(0.55, 1.0, s)); // 鰻
  if (kind == 3) return mix(0.122 * pow(sat(s / 0.1), 0.45), 0.02, smoothstep(0.15, 0.9, s));            // 鯰
  if (kind == 4) {        // エイ: 翼のような鰭をゆっくり打つ
    float wing = pow(sin(3.1416 * pow(sat(s / 0.64), 0.85)), 1.2);
    return max(0.37 * wing * (0.93 + 0.07 * sin(uTime * 2.6 + K * 20.0)), 0.013);
  }
  float u = clamp(s / 0.3, 0.0, 1.0);
  float body = mix(0.125 * fatness(K) * pow(sin(u * 1.5708), 0.7), 0.022, smoothstep(0.27, 0.92, s));
  float t = clamp((s - 0.76) / 0.24, 0.0, 1.0);
  return max(body, 0.022 + t * 0.14 * (0.85 + 0.3 * fract(K * 3.7)));
}
// 墨の面。縁に墨がたまり、穂の筋が残る
float mass(float s, float v, float wide, float K, float px){
  float rough = (grain(vec2(s * 0.9 + K, v * 2.2)) - 0.5) * 0.03;
  float inside = (1.0 - smoothstep(wide - px - 0.006, wide + px + 0.006, abs(v) + rough)) * smoothstep(-0.01, 0.015, s);
  float dens = (0.62 + 0.6 * noise(vec2(s * 0.8, v * 1.6) + K)) * (0.78 + 0.4 * smoothstep(0.3, 0.7, grain(vec2(s * 0.13 + K, v * 3.0))));
  return inside * clamp(dens + 0.22 * smoothstep(wide - 0.04, wide, abs(v)), 0.0, 0.94);
}
// 斜め後ろへ払う鰭。at は付け根
float fin(float s, float v, vec2 at, vec2 size){
  vec2 q = mat2(0.82, -0.57, 0.57, 0.82) * (vec2(s, abs(v)) - at);
  return 1.0 - smoothstep(0.6, 1.2, length(q / size));
}
// 後ろへなびくひげ
float whisker(float s, float v, float reach, float spread, float px){
  float u = (s - 0.03) / reach;
  if (u <= 0.0 || u > 1.0) return 0.0;
  float at = 0.06 + spread * sqrt(u) + 0.014 * u * sin(uTime * 1.7 + u * 5.0 + sign(v));
  float slope = min(0.5 * spread / (reach * sqrt(u)), 4.0); // 付け根で無限に伸びないように
  float d = abs(abs(v) - at) / sqrt(1.0 + slope * slope);
  return (1.0 - smoothstep(0.003, 0.004 + px, d * (1.0 + 0.6 * u))) * (1.0 - 0.6 * u) * step(abs(abs(v) - at), 0.05);
}
float dot_(float s, float v, vec2 at, float r, float px){
  return 1.0 - smoothstep(r, r + px * 1.3, length(vec2(s, abs(v)) - at));
}
float goldfish(float s, float v, float K, float px){
  float trunk = mix(0.165 * pow(sin(sat(s / 0.26) * 1.5708), 0.6), 0.035, smoothstep(0.24, 0.56, s));
  // 斑: 墨の濃い所と、紙の透ける所
  float patch_ = mix(0.3, 1.0, smoothstep(0.4, 0.54, noise(vec2(s * 1.3, v * 1.9) + K * 3.0)));
  float a = mass(s, v, trunk, K, px) * patch_ * (1.0 - smoothstep(0.56, 0.64, s));
  float t = (s - 0.5) / 0.5;
  if (t > 0.0) {          // 透ける尾。三つに分かれて広がる
    float half_ = wideAt(s, K), r = v / half_;
    float end = 0.8 + 0.2 * cos(r * 7.0);
    float f = (1.0 - smoothstep(0.86, 1.02, abs(r))) * (1.0 - smoothstep(end - 0.16, end, t));
    a = max(a, f * mix(0.8, 0.26, sat(t * 1.3)) * (0.5 + 0.8 * smoothstep(0.3, 0.7, grain(vec2(r * 0.28 + K, s * 0.12)))));
  }
  a = max(a, fin(s, v, vec2(0.34, 0.19), vec2(0.12, 0.045)) * 0.36);
  a = max(a, dot_(s, v, vec2(0.075, 0.115), 0.028, px) * 0.95);
  return a * (1.0 - 0.6 * dot_(s, v, vec2(0.07, 0.12), 0.009, px));
}
float eel(float s, float v, float K, float px){
  float a = mass(s, v, wideAt(s, K), K, px) * (1.0 - smoothstep(0.96, 1.0, s));
  a *= 1.0 - 0.3 * exp(-v * v * 9000.0) * smoothstep(0.08, 0.2, s); // 背の淡い筋
  a = max(a, fin(s, v, vec2(0.13, 0.05), vec2(0.034, 0.014)) * 0.5);
  return a * (1.0 - 0.6 * dot_(s, v, vec2(0.035, 0.02), 0.005, px));
}
float catfish(float s, float v, float K, float px){
  float a = mass(s, v, wideAt(s, K), K, px) * (1.0 - smoothstep(0.88, 0.94, s));
  float t = (s - 0.84) / 0.16;
  if (t > 0.0) a = max(a, (1.0 - smoothstep(0.7, 1.05, length(vec2(t * 1.1 - 0.35, v / 0.06)))) * 0.6);
  a = max(a, fin(s, v, vec2(0.27, 0.145), vec2(0.085, 0.03)) * 0.5);
  a = max(a, fin(s, v, vec2(0.6, 0.07), vec2(0.05, 0.018)) * 0.35);
  a = max(a, max(whisker(s, v, 0.36, 0.27, px), whisker(s, v, 0.13, 0.11, px)) * 0.85);
  return a * (1.0 - 0.6 * dot_(s, v, vec2(0.07, 0.075), 0.007, px));
}
float ray(float s, float v, float K, float px){
  float wide = wideAt(s, K);
  float a = mass(s, v, wide, K, px) * (1.0 - smoothstep(0.95, 1.0, s));
  float disc = 1.0 - smoothstep(0.56, 0.64, s);
  // 翼は淡く透け、背は濃い。紙の色の斑が散る
  a *= mix(1.0, 0.5 + 0.5 * exp(-v * v * 45.0), disc);
  a *= 1.0 - 0.55 * disc * smoothstep(0.62, 0.72, grain(vec2(s * 0.55, v * 0.55) + K)) * step(0.05, abs(v));
  a = max(a, fin(s, v, vec2(0.63, 0.05), vec2(0.06, 0.03)) * 0.45);
  return a * (1.0 - 0.65 * dot_(s, v, vec2(0.12, 0.045), 0.008, px));
}
// s は体に沿う位置、v は長さに対する横の距離
float minnow(float s, float v, float K, float px){
  float wide = wideAt(min(s, 0.76), K);
  float rough = (grain(vec2(s * 0.9 + K, v * 2.2)) - 0.5) * 0.04;
  float body = (1.0 - smoothstep(wide - px - 0.008, wide + px + 0.008, abs(v) + rough))
             * smoothstep(-0.01, 0.02, s) * (1.0 - smoothstep(0.78, 0.87, s));
  // 穂の筋と墨だまり。腹側は少し淡い
  float streak = smoothstep(0.3, 0.7, grain(vec2(s * 0.13 + K, v * 3.4)));
  float blot = noise(vec2(s * 0.8, v * 2.0) + K);
  float dens = mix(0.95, 0.6, s) * (0.66 + 0.7 * blot) * (0.74 + 0.45 * streak);
  dens += 0.2 * smoothstep(wide - 0.045, wide, abs(v)) + 0.25 * exp(-v * v * 1800.0) * (1.0 - s);
  // ゆっくりは墨を含んで濃く、さっとは穂が割れてかすれる
  float dry = smoothstep(0.4, 1.0, vExt.z);
  float split_ = smoothstep(0.4, 0.62, grain(vec2(s * 0.11 + K * 3.0, v * 7.0)));
  dens = mix(dens * mix(1.35, 1.0, smoothstep(0.0, 0.6, vExt.z)), dens * (0.35 + 1.05 * split_), dry);
  float a = body * clamp(dens, 0.0, 0.95);
  // にじみ
  a = max(a, exp(-max(abs(v) - wide, 0.0) * 40.0) * 0.12 * step(0.02, s) * step(s, 0.8));
  // 尾びれ: 二股に払う
  float t = (s - 0.76) / 0.24;
  if (t > 0.0) {
    float half_ = wideAt(s, K);
    float end = 0.66 + 0.46 * smoothstep(0.0, 0.12, abs(v));
    float f = (1.0 - smoothstep(half_ - px - 0.01, half_ + px + 0.01, abs(v) + rough)) * (1.0 - smoothstep(end - 0.25, end, t));
    a = max(a, f * mix(0.85, 0.45, t) * (0.35 + 0.9 * smoothstep(0.25, 0.75, grain(vec2(v * 3.6 + K, s * 0.3)))));
  }
  // 胸びれは淡い一筆
  vec2 q = vec2(s - 0.42, abs(v) - 0.135 * fatness(K));
  q = mat2(0.82, -0.57, 0.57, 0.82) * q;
  a = max(a, (1.0 - smoothstep(0.6, 1.2, length(q / vec2(0.11, 0.034)))) * 0.42);
  // 目は紙を小さく残す
  float eye = 1.0 - smoothstep(0.009, 0.009 + px * 1.3, length(vec2(s - 0.14, abs(v) - 0.055 * fatness(K))));
  return a * (1.0 - eye * 0.55);
}

void main(){
  vec2 uv = vP / uSize, grad;
  float h, crest;
  vec2 bend = waveAt(uv, vP, h, grad, crest);
  float len = vLook.x, g = vLook.y, K = fract(vLook.w);
  float radius = vExt.x, margin = vExt.y;
  vec2 pts[16];
  for (int i = 0; i < 8; i++) {
    pts[i * 2] = vSpine[i].xy;
    pts[i * 2 + 1] = vSpine[i].zw;
  }
  vec2 q = nearCurve(vP + bend * 0.1, pts);
  int kind = int(vExt.w);
  float shape = smoothstep(0.02, 0.95, g);
  // 線の太さから体の輪郭へ、ひと続きに変わる。写した墨も魚の模様も同じ輪郭の中で読む
  float wide = max(wideAt(q.x, K), 0.004); // 頭の先で幅が0になると、真横へ線が伸びる
  float half_ = mix(radius, len * wide, shape);
  float n = q.y / max(half_, 1e-5);
  float a = 0.0;
  if (shape < 1.0) {
    float across = n * radius / uHalf;
    float along_ = mix(q.x, margin + q.x * (1.0 - 2.0 * margin), shape);
    if (along_ >= 0.0 && along_ <= 1.0 && abs(across) < 1.0) {
      vec2 at = vec2(along_, (floor(vLook.w) + clamp(across * 0.5 + 0.5, 0.008, 0.992)) / 16.0);
      a = texture(uStrips, at).r;
      a = mix(a, smoothstep(0.0, 0.85, a), smoothstep(0.1, 0.6, g) * 0.6); // にじみが少し締まる
    }
  }
  if (shape > 0.0) {
    float px = 1.2 * fwidth(vP.x) / len;
    float v = n * wide;
    float form = kind == 0 ? minnow(q.x, v, K, px) : kind == 1 ? goldfish(q.x, v, K, px) : kind == 2 ? eel(q.x, v, K, px)
               : kind == 3 ? catfish(q.x, v, K, px) : ray(q.x, v, K, px);
    a = mix(a, form, smoothstep(0.2, 0.9, shape));
  }
  // 線の丸い端は、頭と尾の形になるにつれて消える
  a *= mix(1.0, smoothstep(-0.04, 0.015, q.x) * (1.0 - smoothstep(0.98, 1.04, q.x)), shape);
  float fib = paperFib(vP);
  float night = nightAt(nightFront(uv, vP, fib));
  vec4 veil = fogVeil(vP, bend, fib, night);
  vec3 ink = tinted(inkColor(vP, night), fract(vExt.w), shape, night); // 形になるにつれて色が差す
  o = vec4(mix(ink, veil.rgb, veil.a), a * vLook.z);
}`;

export const COMPOSITE = `${HEAD}${PAPER_GLSL}${SCENERY_GLSL}${LOOK_GLSL}
uniform vec2 uSun, uSunLook, uMoon;
uniform float uStir, uRain;
uniform vec2 uSpine[24];
uniform vec4 uFish[2];  // 長さ, 跳ねの高さ, 胸びれの開き, 尾の向き

const vec3 SHU = vec3(0.780, 0.225, 0.130);
const vec3 SHU_NIGHT = vec3(0.930, 0.400, 0.230);
const vec3 MOONC = vec3(0.970, 0.860, 0.580);
const vec3 DEEP = vec3(0.012, 0.022, 0.075);

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }

// 金の砂子。q を scale で区切り、群れのある所にだけまばらに置く
float flecks(vec2 q, float scale, float amount, float cluster){
  vec2 g = floor(q * scale), f = fract(q * scale) - 0.5;
  float h = hash(g + scale);
  if (h < 1.0 - amount * cluster) return 0.0;
  float a = hash(g + 3.1) * 6.283, size = 0.07 + 0.11 * pow(hash(g + 7.7), 3.0);
  f -= (vec2(hash(g + 1.3), hash(g + 5.9)) - 0.5) * 0.45;
  f = mat2(cos(a), -sin(a), sin(a), cos(a)) * f;
  // 箔のかけらは縁がちぎれている
  float d = abs(f.x + f.y * 0.4) * 0.8 + abs(f.y) * 1.2 + (grain(q * scale * 0.06 + h) - 0.5) * 0.16;
  return (1.0 - smoothstep(size * 0.55, size * 1.25, d)) * (0.55 + 0.45 * hash(g + 9.2));
}

// 鯉の形。返り値は墨の濃さ、d は胴の外形までの距離
float koi(int k, vec2 p, out float d, out float eye){
  int base = k * 12;
  float len = uFish[k].x;
  d = 1e3; eye = 0.0;
  if (length(p - uSpine[base + 5]) > len * 1.15) return 0.0;
  float s = 0.0, lat = 0.0;
  for (int i = 0; i < 11; i++) {
    vec2 a = uSpine[base + i], ab = uSpine[base + i + 1] - a, ap = p - a;
    float h = clamp(dot(ap, ab) / dot(ab, ab), 0.0, 1.0);
    float t = (float(i) + h) / 11.0;
    float w = t < 0.27 ? mix(0.070, 0.142, sin(t / 0.27 * 1.5708))
                       : mix(0.142, 0.027, smoothstep(0.27, 1.02, t));
    float e = length(ap - ab * h) - w * len;
    if (e < d) {
      d = e; s = t;
      lat = (ab.x * ap.y - ab.y * ap.x) / (length(ab) * len);
    }
  }
  float K = float(k) * 0.37;
  float rough = d / len + (grain(vec2(s * 0.9, lat * 2.2) + K) - 0.5) * 0.018;
  float soft = uSky.x * 0.022; // 霧の中では輪郭がゆるむ
  float inside = 1.0 - smoothstep(-0.008 - soft, 0.007 + soft, rough);
  float streak = grain(vec2(s * 0.12 + K, lat * 1.9));
  float blot = noise(vec2(s * 0.7, lat * 1.6) + K + 0.2);
  float dens = mix(0.97, 0.7, s) * (0.62 + 0.75 * blot) * (0.8 + 0.4 * streak);
  dens += 0.22 * smoothstep(-0.035, 0.0, rough);             // 縁の墨だまり
  dens += 0.30 * exp(-lat * lat * 2600.0) * smoothstep(0.15, 0.3, s) * (1.0 - s); // 背の線
  float a = inside * clamp(dens, 0.0, 0.97);
  a = max(a, exp(-max(d, 0.0) / len * 38.0) * 0.13 * (1.0 - inside));

  // 尾びれ
  vec2 dir = vec2(cos(uFish[k].w), sin(uFish[k].w)), q = p - uSpine[base + 11];
  float u = dot(q, dir) / len + 0.02, v = dot(q, vec2(-dir.y, dir.x)) / len;
  if (u > 0.0 && u < 0.36) {
    float half_ = 0.02 + u * 0.46;
    float end = 0.19 + 0.13 * smoothstep(0.0, 0.11, abs(v));
    float f = (1.0 - smoothstep(half_ * 0.65, half_, abs(v))) * (1.0 - smoothstep(end * 0.7, end, u));
    float st = smoothstep(0.25, 0.75, grain(vec2(v / half_ * 0.11 + K, u * 0.3)));
    a = max(a, f * mix(0.85, 0.3, u / 0.32) * (0.45 + 0.75 * st));
  }
  // 胸びれと腹びれ
  for (int j = 0; j < 2; j++) {
    int at = j == 0 ? 3 : 7;
    float size = j == 0 ? 1.25 : 0.7;
    vec2 c = uSpine[base + at];
    vec2 f = normalize(uSpine[base + at - 1] - uSpine[base + at + 1]), n = vec2(-f.y, f.x);
    for (int m = 0; m < 2; m++) {
      float side = m == 0 ? 1.0 : -1.0;
      float open = uFish[k].z;
      vec2 fd = -f * cos(open) + n * side * sin(open);
      vec2 r = p - c - n * side * len * (j == 0 ? 0.092 : 0.058);
      float fu = dot(r, fd) / (len * size), fv = dot(r, vec2(-fd.y, fd.x)) / (len * size);
      float wide = 0.050 * sqrt(clamp(fu / 0.1, 0.0, 1.0));
      float e = length(vec2((fu - 0.075) / 0.095, fv / max(wide, 0.008)));
      float st = 0.6 + 0.7 * grain(vec2(fv * 2.4 + K, fu * 0.4));
      a = max(a, (1.0 - smoothstep(0.7, 1.05, e)) * 0.46 * st * (1.0 - inside));
    }
  }
  // 目
  vec2 f = normalize(uSpine[base] - uSpine[base + 2]), n = vec2(-f.y, f.x);
  vec2 h = uSpine[base] - f * len * 0.04;
  float e = min(length(p - h - n * len * 0.05), length(p - h + n * len * 0.05)) / len;
  eye = 1.0 - smoothstep(0.007, 0.013, e);
  return a;
}

void main(){
  vec2 p = vUv * uSize;
  float h, crest;
  vec2 grad;
  vec2 bend = waveAt(vUv, p, h, grad, crest);

  // 紙
  vec4 n1 = texture(uNoise, p * 0.42 + 0.3);
  float fib = paperFib(p);
  // 各点は紙と紺のどちらかへすぐ移る
  float fog = uSky.x, overcast = uSky.y, dusk = uSky.z, split = uSky.w;
  float front = nightFront(vUv, p, fib);
  float night = nightAt(front);
  float tone = 0.944 + 0.032 * fib + 0.075 * n1.r, speck = 0.978 + 0.044 * grain(p * 1.9);
  vec3 col = mix(PAPER * tone, INDIGO * (tone + 0.02), night) * speck;
  // 染みの縁は濃く、その先の紙はわずかに湿る
  col *= 1.0 - night * (1.0 - smoothstep(0.01, 0.07, front)) * 0.4;
  col = mix(col, INDIGO, (1.0 - night) * smoothstep(-0.16, -0.02, front) * 0.26);
  vec3 inkc = inkColor(p, night);
  vec3 shu = mix(SHU, SHU_NIGHT, night);
  float day = 1.0 - night;

  // 雨雲の灰と、暮れの深まりは薄墨で重ねる
  if (overcast + dusk > 0.0) {
    // 細かい粒を落とした段を読み、雲を大きくやわらかくする
    vec2 cp = p * vec2(0.3, 0.75) + vec2(uTime * 0.006, 0.0);
    // 向きの違う二枚を重ね、格子の四角い塊を消す
    cp += (vec2(textureLod(uNoise, p * 0.31 + 0.2, 3.0).r, textureLod(uNoise, p * 0.31 + 0.7, 3.0).r) - 0.5) * 0.3;
    float cloud = 0.5 * (textureLod(uNoise, mat2(0.8, 0.6, -0.6, 0.8) * cp, 2.0).r
                       + textureLod(uNoise, mat2(0.94, -0.34, 0.34, 0.94) * cp * 1.37 + 0.4, 2.0).r);
    cloud = clamp((cloud - 0.5) * 1.35 + 0.5, 0.0, 1.0);
    col = mix(col, INKC, overcast * day * (0.06 + 0.17 * smoothstep(0.34, 0.7, cloud) * (0.8 + 0.4 * fib)) * uMistAlpha);
    col *= mix(vec3(1.0), vec3(0.87, 0.81, 0.76), dusk * day * (0.6 + 0.6 * smoothstep(0.3, 0.7, cloud)));
    col = mix(col, INKC, dusk * day * 0.2 * smoothstep(0.45, 0.75, cloud) * smoothstep(0.1, 0.9, vUv.y));
  }
  // 霧の下地
  col = mix(col, vec3(0.66, 0.69, 0.70), fog * day * 0.2);

  // 映り込みを読む位置。水が騒ぐと横に揺れる
  float sway = uStir * (sin(p.y * 120.0 + uTime * 2.3) * 0.003 + (noise(vec2(p.y * 2.2, uTime * 0.05)) - 0.5) * 0.022);
  vec2 sp = p + clamp(grad * 0.12, -0.03, 0.03) + vec2(sway, 0.0);
  float slit = smoothstep(0.55, 0.72, noise(vec2(p.x * 0.55, p.y * 6.0 - uTime * 0.09)));
  float torn = clamp(smoothstep(0.15, 0.75, uStir) * 0.9 + length(grad) * 8.0, 0.0, 0.92);

  // 星(金の砂子)
  if (uNight.w * night > 0.0) {
    vec2 rp = p + clamp(grad * 0.22, -0.035, 0.035) + vec2(sway * 0.8, 0.0);
    float cluster = 0.15 + 1.7 * smoothstep(0.42, 0.68, noise(rp * 0.6 + 0.83));
    float stars = max(flecks(rp, 9.0, 0.12, cluster), flecks(rp + 0.37, 26.0, 0.075, cluster) * 0.85);
    float twinkle = 0.85 + 0.15 * sin(uTime * 0.9 + noise(rp * 3.0) * 30.0);
    col = mix(col, MOONC, stars * twinkle * uNight.w * night * (1.0 - clamp(length(grad) * 3.0, 0.0, 0.7)));
  }

  // 霞の薄墨
  vec2 m = (p + bend * 0.6) * vec2(0.34, 0.82);
  vec2 warp = vec2(noise(m * 0.8 + uTime * 0.004), noise(m * 0.8 + 0.47 - uTime * 0.003));
  float ww = noise(m + warp * 0.55);
  float y = vUv.y;
  float band = smoothstep(0.62, 0.02, y) * 0.95 + smoothstep(0.72, 1.0, y) * 0.35;
  float wash = smoothstep(0.46, 0.74, ww);
  float rim = smoothstep(0.46, 0.5, ww) * (1.0 - smoothstep(0.5, 0.6, ww));
  float mist = (wash * 0.27 + rim * 0.07) * band * uMistAlpha * (0.8 + 0.4 * fib);
  col = mix(col, inkc, mist * mix(1.0 + 0.7 * dusk, 0.45, night));

  // 日。夕は大きく、縦に伸びて横に裂ける
  float sunR = 0.072 * uSunLook.x, sunA = uSunLook.y * day;
  if (sunA > 0.0) {
    vec2 rel = sp - uSun;
    float sd = length(rel / vec2(1.0, 1.0 + 0.3 * split)) + (noise(sp * 0.9) - 0.5) * 0.006 + (grain(sp * 2.0) - 0.5) * 0.003;
    float disc = 1.0 - smoothstep(sunR - 0.002, sunR + 0.002 + fog * 0.03 + overcast * 0.05, sd);
    disc *= 1.0 - slit * torn;
    float gap = smoothstep(0.47, 0.6, noise(vec2(p.x * 0.8, p.y * 13.0 - uTime * 0.13)));
    disc *= 1.0 - gap * split * smoothstep(sunR * 0.5, -sunR * 0.7, rel.y) * 0.9;
    col = mix(col, INKC, (1.0 - smoothstep(sunR, sunR + 0.12, sd)) * (1.0 - disc) * 0.07 * (1.0 - dusk) * sunA);
    col = mix(col, SHU, exp(-max(sd - sunR, 0.0) * 9.0) * (1.0 - disc) * dusk * 0.13 * sunA);
    // 水面に引く映り込みの筋
    float below = -rel.y / (sunR * 5.0);
    if (split > 0.0 && below > 0.0 && below < 1.0) {
      float row = noise(vec2(p.y * 7.0, uTime * 0.08)) - 0.5;
      float half_ = sunR * (1.05 - 0.7 * below) * (0.4 + 1.2 * noise(vec2(p.y * 11.0 + 0.3, uTime * 0.05)));
      float dash = 1.0 - smoothstep(half_ * 0.6, half_, abs(rel.x + row * 0.09 * (0.3 + below)));
      dash *= smoothstep(0.5, 0.58, noise(vec2(p.x * 1.1 + 0.6, p.y * 17.0 - uTime * 0.16)));
      col = mix(col, SHU, dash * split * (1.0 - below) * smoothstep(0.08, 0.2, below) * 0.6 * sunA);
    }
    col = mix(col, SHU, disc * (0.62 + 0.2 * n1.r + 0.12 * fib) * sunA * (1.0 + 0.12 * split));
  }

  // 月と暈
  float moonA = uNight.z * night;
  if (moonA > 0.0) {
    float md = length(sp - uMoon) + (noise(sp * 1.3 + 0.2) - 0.5) * 0.007 + (grain(sp * 2.0) - 0.5) * 0.003;
    float disc = (1.0 - smoothstep(0.082, 0.087, md)) * (1.0 - slit * torn);
    float halo = exp(-max(md - 0.085, 0.0) * 13.0) * (0.75 + 0.5 * fib);
    col = mix(col, MOONC, halo * (1.0 - disc) * 0.2 * moonA);
    col = mix(col, MOONC * (0.82 + 0.3 * noise(sp * 2.4 + 0.5)), disc * 0.95 * moonA);
  }

  // 紙に残った跡と、濡れた墨
  col = mix(col, inkc, inkLook(vUv + bend * 0.1 / uSize, p, fog, 0.0));

  // 波の峰: 太さの変わる、かすれた筆の線
  vec2 dir = grad / (length(grad) + 1e-5);
  float brk = noise(p * 0.95 + dir * 0.19);
  float thick = noise(p * 1.7 + 0.53);
  float hair = grain(p * 0.7 + dir * 1.3 + vec2(0.0, h * 3.0));
  float th = 0.001 + 0.022 * max(0.0, 0.62 - thick) * max(0.0, 0.62 - thick) + abs(h) * 0.035 * (1.4 - thick);
  float line = smoothstep(th * 0.6, th * 3.2, crest) * smoothstep(0.002, 0.022, h);
  line *= smoothstep(0.36, 0.56, brk) * (0.35 + 0.9 * smoothstep(0.25, 0.7, hair));
  // 弱った波は線にしない。雨の間は基準を上げ、触れた波を際立たせる
  float strength = smoothstep(0.02 + 0.035 * uRain, 0.085 + 0.06 * uRain, abs(h) + length(grad));
  col = mix(col, inkc, clamp(line * strength * 1.2, 0.0, 0.76));
  col = mix(col, inkc, smoothstep(0.004, 0.11, h) * (0.06 + 0.12 * brk));
  col += smoothstep(0.008, 0.09, -h) * mix(0.035, -0.02, night);
  // 雨の小さな輪は、触れた波より淡い細線で拾う
  float drizzle = smoothstep(0.0025, 0.018, crest) * smoothstep(0.0008, 0.008, h) * (1.0 - strength);
  col = mix(col, inkc, drizzle * uRain * smoothstep(0.3, 0.65, brk) * 0.36);

  // 鯉
  for (int k = 0; k < 2; k++) {
    float leap = uFish[k].y, scale = 1.0 + 0.45 * leap;
    vec2 c = uSpine[k * 12 + 5];
    float d, eye;
    if (leap > 0.01) {
      vec2 sq = p - vec2(0.075, -0.13) * leap;
      koi(k, c + (sq - c) * 1.06, d, eye);
      col = mix(col, mix(INKC, DEEP, night), (1.0 - smoothstep(-0.015, 0.035, d)) * 0.52 * smoothstep(0.0, 0.3, leap));
    }
    vec2 q = c + (p + bend * 0.3 * (1.0 - leap) - c) / scale;
    float a = koi(k, q, d, eye);
    vec3 ink_ = k == 0 ? inkc : shu * (0.93 + 0.14 * n1.r);
    col = mix(col, ink_, a);
    col = k == 0 ? mix(col, mix(PAPER, INDIGO, night), eye * mix(0.55, 0.85, night)) : mix(col, INKC, eye * 0.9);
  }

  vec4 veil = fogVeil(p, bend, fib, night);
  col = mix(col, veil.rgb, veil.a);
  o = vec4(col, 1.0);
}`;

// ---- 線から生まれるもの ----
// 写す範囲 uBox の墨を、そのまま切り取る
export const PATCH = `${HEAD}${PAPER_GLSL}${LOOK_GLSL}
uniform vec4 uBox;
uniform float uFog;
void main(){
  vec2 p = uBox.xy + vUv * uBox.zw, uv = p / uSize;
  float all = inkLook(uv, p, uFog, 0.0), rest = inkLook(uv, p, uFog, 1.0);
  // 残りの墨の上に重ねると、今の見た目になる濃さ
  o = vec4(clamp(1.0 - (1.0 - all) / max(1.0 - rest, 0.02), 0.0, 1.0), 0, 0, 1);
}`;

// 写した印つきの墨を、水面から外す
export const LIFT_ALL = `${HEAD}
uniform sampler2D uInk;
void main(){
  vec4 t = texture(uInk, vUv);
  o = vec4(t.rg - min(t.ba, t.rg), 0, 0);
}`;

// 生まれる途中: 今の線の近くの点を、描いた線の同じ所へ戻して墨を読む。始まりは描いた形そのもの
export const MORPH_VERTEX = `#version 300 es
uniform vec2 uSize;
uniform vec4 uBounds;
out vec2 vP;
void main(){
  vP = mix(uBounds.xy, uBounds.zw, vec2(gl_VertexID & 1, gl_VertexID >> 1));
  gl_Position = vec4(vP / uSize * 2.0 - 1.0, 0.0, 1.0);
}`;

export const MORPH = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vP;
out vec4 o;
${PAPER_GLSL}${SCENERY_GLSL}
uniform sampler2D uPatch;
uniform vec4 uPts[24];   // 今の点, 描いた点
uniform vec4 uBox;
uniform float uReach, uSqueeze, uAlpha;
void main(){
  vec2 uv = vP / uSize, grad;
  float h, crest;
  vec2 bend = waveAt(uv, vP, h, grad, crest);
  vec2 p = vP + bend * 0.1;
  // 近い線分ほど重くしてならし、曲がり角に切れ目を作らない
  vec2 sumQ = vec2(0);
  float sumW = 0.0, near = 1e3;
  for (int i = 0; i < 23; i++) {
    vec2 a = uPts[i].xy, ab = uPts[i + 1].xy - a;
    float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-10), 0.0, 1.0);
    vec2 e = p - a - ab * t;
    float d = dot(e, e), k = 1.0 / (d * d + 2e-9);
    vec2 oa = uPts[i].zw, ob = uPts[i + 1].zw - oa;
    vec2 u = ab / max(length(ab), 1e-6), w = ob / max(length(ob), 1e-6);
    vec2 turn = dot(ab, ab) < 1e-8 || dot(ob, ob) < 1e-8 ? vec2(1, 0) : vec2(dot(u, w), u.x * w.y - u.y * w.x);
    // 細くなるほど、描いた太さを詰めて読む
    sumQ += (oa + ob * t + mat2(turn.x, turn.y, -turn.y, turn.x) * e * uSqueeze) * k;
    sumW += k;
    near = min(near, d);
  }
  if (sqrt(near) * uSqueeze > uReach) discard;
  vec2 q = (sumQ / sumW - uBox.xy) / uBox.zw;
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) discard;
  float a = texture(uPatch, q).r;
  float fib = paperFib(vP);
  float night = nightAt(nightFront(uv, vP, fib));
  vec4 veil = fogVeil(vP, bend, fib, night);
  o = vec4(mix(inkColor(vP, night), veil.rgb, veil.a), a * uAlpha);
}`;

export const BRUSH_VERTEX = `#version 300 es
precision highp float;
precision highp sampler2D;
layout(location = 0) in vec4 aPlace;  // x, y, s, v
layout(location = 1) in vec4 aInfo;   // 種類, 濃さ, 個体差, 補助
${PAPER_GLSL}${SCENERY_GLSL}
out vec2 vP;
out vec2 vBend;
out vec2 vC;
flat out vec4 vInfo;
void main(){
  float h, crest;
  vec2 grad;
  // 波に合わせて揺れる
  vec2 bend = waveAt(aPlace.xy / uSize, aPlace.xy, h, grad, crest);
  vP = aPlace.xy - bend * 0.3;
  vBend = bend;
  vC = aPlace.zw;
  vInfo = aInfo;
  gl_Position = vec4(vP / uSize * 2.0 - 1.0, 0.0, 1.0);
}`;

// 種類は mesh.js の KIND と同じ
export const BRUSH = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vP;
in vec2 vBend;
in vec2 vC;
flat in vec4 vInfo;
out vec4 o;
${PAPER_GLSL}${SCENERY_GLSL}
void main(){
  int kind = int(vInfo.x); // 小数部は色
  float alpha = vInfo.y, K = fract(vInfo.z), s = vC.x, v = vC.y;
  float fib = paperFib(vP);
  float night = nightAt(nightFront(vP / uSize, vP, fib));
  vec3 ink = tinted(inkColor(vP, night), fract(vInfo.x), 1.0, night);
  vec3 ground = mix(vec3(0.945, 0.920, 0.860) * (0.95 + 0.07 * fib), INDIGO * 1.15, night);
  vec3 col = ink;
  float a = 0.0;
  if (kind == 0) {          // 葉の一筆: 縁の墨だまり、中の筋、かすれ
    float rough = (grain(vec2(s * 0.45 + K, v * 0.02)) - 0.5) * 0.12;
    float body = (1.0 - smoothstep(0.66, 1.0, abs(v) + rough)) * smoothstep(0.0, 0.16, s); // 根元は水に溶ける
    float streak = smoothstep(0.3, 0.65, grain(vec2(s * 0.18 + K, v * 0.04 + K)));
    float dens = (0.55 + 0.5 * noise(vec2(s * 1.6, v * 0.1) + K)) * (0.75 + 0.35 * streak);
    dens += 0.25 * smoothstep(0.45, 0.8, abs(v)) + 0.3 * exp(-v * v * 30.0);
    a = body * clamp(dens * mix(1.0, 0.75, s), 0.0, 0.92);
  } else if (kind == 1) {   // 透ける墨点: 縁が濃く、中は淡い
    float d = length(vC) + (grain(vP * 3.0 + K) - 0.5) * 0.18;
    float body = 1.0 - smoothstep(0.82, 1.05, d);
    a = body * mix(0.55 + 0.55 * smoothstep(0.45, 0.9, d) + 0.35 * (noise(vP * 6.0 + K) - 0.5), 1.0, vInfo.w);
  } else if (kind == 2) {   // 細い線
    a = (1.0 - smoothstep(0.35, 1.0, abs(v))) * (0.75 + 0.5 * grain(vec2(s * 1.3 + K, K)));
  } else if (kind == 3) {   // 蓮の葉: s は半径の割合、v は切れ込みからの角
    float fill = vInfo.w;
    float rough = (grain(vP * 2.3 + K) - 0.5) * 0.05 + (noise(vP * 5.0 + K) - 0.5) * 0.07;
    float r = s + rough;
    float px = max(fwidth(s), 0.01);
    float cover = 1.0 - smoothstep(1.0 - px, 1.0 + px, r);
    // 切れ込み
    cover *= smoothstep(0.0, 0.03, abs(v) * s - 0.13 * max(s - 0.14, 0.0) * fill);
    cover *= smoothstep(1.0 - fill * 1.12 - 0.07, 1.0 - fill * 1.12 + 0.07, r);
    // 脈は中心を外した一点から、曲がりながら不揃いに出て、先で二股になる
    vec2 q = vec2(cos(v), sin(v)) * s + vec2(0.16, 0.05);
    float len = length(q), ang = atan(q.y, q.x);
    float bent = ang + 0.16 * sin(len * 3.4 + ang * 2.0 + K * 9.0) + 0.1 * sin(ang * 3.0 + K * 20.0);
    float fork = 0.11 * smoothstep(0.45, 0.85, len);
    float n = 9.0 / 6.2832;
    float off = min(abs(fract((bent + fork) * n) - 0.5), abs(fract((bent - fork) * n) - 0.5)) / n * len;
    float line = (1.0 - smoothstep(0.004, 0.034 - 0.022 * len, off + (noise(vP * 11.0) - 0.5) * 0.022))
               * (1.0 - smoothstep(0.6, 0.93, s)) * smoothstep(0.35, 0.6, grain(vP * 1.6 + K) + 0.25);
    // 淡墨の面に、濃い溜まりを片側に寄せる
    float pool = noise(vP * 3.4 + K);
    float dens = 0.22 + 0.5 * smoothstep(0.36, 0.68, pool) + 0.12 * fib + 0.16 * sin(v + K * 6.0) * s;
    dens += 0.34 * smoothstep(0.86, 1.0, r) * smoothstep(0.3, 0.6, noise(vP * 4.0 + K * 3.0));
    dens = clamp(dens, 0.1, 0.82);
    col = mix(ground, ink, dens * mix(1.0, 0.92, night));
    col = mix(col, ink, line * 0.72);
    col = mix(col, ink, (1.0 - smoothstep(0.035, 0.075, len)) * 0.6);
    a = cover * 0.97;
  } else if (kind == 4) {   // 玉: 縁は濃く、中は紙が透け、光を一点残す
    float d = length(vC);
    float glint = 1.0 - smoothstep(0.16, 0.34, length(vC - vec2(-0.35, 0.38)));
    col = mix(mix(ground, ink, 0.12 + 0.75 * smoothstep(0.5, 0.95, d)), mix(vec3(1.0), GOLD * 1.2, night), glint);
    a = 1.0 - smoothstep(0.85, 1.02, d);
  } else {                  // 花びら: 淡い紅を差した墨
    // 輪郭は途切れる細筆、先にだけ淡い色
    float edge = (smoothstep(0.68, 0.98, abs(v)) + smoothstep(0.9, 1.0, s)) * smoothstep(0.25, 0.6, grain(vP * 1.7 + K));
    vec3 tint = mix(vec3(0.945, 0.915, 0.865), vec3(0.770, 0.630, 0.620), smoothstep(0.35, 1.0, s) * (0.5 + 0.6 * noise(vP * 5.0 + K)));
    tint = mix(tint, vec3(0.44, 0.36, 0.32), night);
    col = mix(tint, ink, clamp(edge * 0.55 + 0.22 * (1.0 - smoothstep(0.0, 0.35, s)), 0.0, 0.7));
    a = 0.97;
  }
  vec4 veil = fogVeil(vP, vBend, fib, night);
  o = vec4(mix(col, veil.rgb, veil.a), clamp(a, 0.0, 1.0) * alpha);
}`;
