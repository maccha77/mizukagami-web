import { createContext } from './gl.js';
import { Water } from './water.js';
import { Scene } from './scene.js';
import { Gestures } from './gestures.js';
import { wrapTime } from './timeline.js';
import { Sound } from './sound.js';

const canvas = document.getElementById('stage');
const title = document.getElementById('title');

// 題名は最初に開いた時だけ。読み込み直しや描画の復帰では出さない
try {
  title.hidden = sessionStorage.getItem('seen') === '1';
  sessionStorage.setItem('seen', '1');
} catch {
  title.hidden = false; // 記憶できない環境では毎回出す
}

function fail() {
  title.hidden = true;
  document.getElementById('unsupported').hidden = false;
}

function start(gl) {
  const water = new Water(gl);
  const sound = new Sound();
  let scene = null;
  let short = 1;
  let quality = 1; // 重い端末では描く細かさを落とす

  function resize() {
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    if (!cw || !ch) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5) * quality;
    const width = Math.round(cw * dpr), height = Math.round(ch * dpr);
    if (scene && canvas.width === width && canvas.height === height) return;
    canvas.width = width;
    canvas.height = height;
    short = Math.min(cw, ch);
    const w = cw / short, h = ch / short;
    water.resize(w, h);
    if (scene) scene.resize(w, h);
    else {
      scene = new Scene(water, w, h);
      scene.sound = sound;
      // 確認用: ?t=0〜180 の目盛りで始まる時刻を選ぶ
      scene.clock = wrapTime(new URLSearchParams(location.search).get('t'));
    }
    water.render(scene);
  }

  // px(左上が原点) → 水面の座標(左下が原点、短辺=1)
  const X = (x) => x / short;
  const Y = (y) => (canvas.clientHeight - y) / short;

  resize();
  // 紺の紙から始める時だけ、題名を金にする
  if (scene?.sky.stain > 0.5) title.style.color = '#edc061';
  const gestures = new Gestures({
    press: (id, x, y) => {
      title.classList.add('gone');
      scene.press(id, X(x), Y(y));
    },
    tap: (id, x, y) => scene.tap(id, X(x), Y(y)),
    rapid: (id, x, y) => scene.rapid(id, X(x), Y(y)),
    drag: (id, x0, y0, x, y, speed) => scene.drag(id, X(x0), Y(y0), X(x), Y(y), (speed * 1000) / short),
    holdStart: (id, x, y) => scene.holdStart(id, X(x), Y(y)),
    holdMove: (id, x, y) => scene.holdMove(id, X(x), Y(y)),
    holdEnd: (id, x, y) => scene.holdEnd(id, X(x), Y(y)),
    holdCancel: (id) => scene.holdCancel(id),
    flick: (id, x, y, vx, vy) => {
      scene.flick(id, X(x), Y(y), (vx * 1000) / short, (-vy * 1000) / short);
      scene.strokeEnd(id, true); // さっと描いた短い線、ぎざぎざ、輪も生き物になる
    },
    circle: (x, y, r, turn) => scene.circle(X(x), Y(y), r / short, turn),
    strokeEnd: (id) => scene.strokeEnd(id),
    release: (id) => scene.release(id),
  });
  gestures.attach(canvas);
  // 音は利用者の操作の中でしか始められない。絵の処理より先に受け取る
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown']) {
    window.addEventListener(type, () => sound.unlock(), { capture: true });
  }
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyM' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) sound.toggleMute();
  });
  document.addEventListener('visibilitychange', () => sound.pause(document.hidden));
  window.addEventListener('resize', resize);
  new ResizeObserver(resize).observe(canvas);
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => location.reload());

  // 確認用: 開発者ツールから状態を見たり、時間を進めたりできる
  window.mizukagami = {
    water, scene, gestures, gl, sound,
    get fish() { return scene.fish; },
    get time() { return scene.clock; },
    set time(value) {
      scene.clock = value;
      water.render(scene);
    },
    advance(seconds) {
      scene.running = true;
      for (let t = 0; t < seconds - 1e-6; t += 1 / 60) scene.update(1 / 60);
      water.render(scene);
    },
  };

  // 遅いコマが続いたら細かさを一段落とす。裏に回った時などの極端な間は数えない
  let pace = 1 / 60, slow = 0;
  function watch(gap) {
    if (gap > 0.1 || quality < 0.7) return;
    pace += (gap - pace) * 0.05;
    slow = pace > 0.021 ? slow + 1 : 0;
    if (slow < 60) return;
    slow = 0;
    pace = 1 / 60;
    quality *= 0.8;
    resize();
  }

  let last = performance.now();
  function frame(now) {
    // 裏に回って時間が飛んでも、一度に進めすぎない
    const dt = Math.min(Math.max((now - last) / 1000, 0), 0.05);
    watch((now - last) / 1000);
    last = now;
    gestures.tick(performance.now());
    scene.update(dt);
    water.render(scene);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

const gl = createContext(canvas);
if (gl) {
  try {
    start(gl);
  } catch (error) {
    console.error(error);
    fail();
  }
} else fail();
