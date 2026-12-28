export const TAU = Math.PI * 2;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, k) => a + (b - a) * k;
export const rand = (lo, hi) => lo + Math.random() * (hi - lo);
export const smoothstep = (a, b, v) => {
  const k = clamp((v - a) / (b - a), 0, 1);
  return k * k * (3 - 2 * k);
};
/** 角度の差を -π〜π に直す */
export const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
/** 毎秒 rate の速さで目標に近づく割合(コマ数に依存しない) */
export const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
