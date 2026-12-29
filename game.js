'use strict';

/**
 * Козлёнок-раннер — бесконечный сайд-скроллер на Canvas 2D в зимнюю ночь.
 * Без сборки и внешних зависимостей: достаточно открыть index.html.
 *
 * Логика разбита на три части:
 *   update(dt) — физика и правила, вызывается с фиксированным шагом STEP;
 *   draw()     — отрисовка текущего состояния;
 *   ввод       — клавиатура / мышь / тап, только меняет состояние игры.
 *
 * Сцена: ночное небо со звёздами и луной, заснеженные холмы и ёлочки на фоне,
 * снегопад. Козлёнок бежит по снегу и прыгает через сугробы и льдышки.
 */
(function () {
  // ---------- Геометрия кадра (логические пиксели, не зависят от окна) ----------
  const W = 960;
  const H = 540;
  // земля привязана к высоте кадра (470 при H = 540), чтобы менять пропорции было просто
  const GROUND_Y = Math.round(H * 0.87);

  // ---------- Физика и баланс ----------
  const GRAVITY = 2600;       // px/с²
  const JUMP_V = 900;         // скорость отрыва, px/с (прыжок фиксированный)
  const SPEED_BASE = 340;     // скорость бега в начале, px/с
  const SPEED_MAX = 760;      // предельная скорость, px/с
  const SPEED_GROWTH = 0.018; // прирост скорости на пиксель дистанции
  const STEP = 1 / 120;       // фиксированный шаг физики, с
  const PLAYER_X = 150;       // экранная позиция козлёнка по X
  const PLAYER_W = 44;        // ширина хитбокса
  const PLAYER_H = 40;        // высота хитбокса
  const STORAGE_KEY = 'goat-runner-best';

  // ---------- Служебные помощники ----------
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rand = (a, b) => a + Math.random() * (b - a);

  /** Прямоугольник со скруглёнными углами (начинает новый путь). */
  function rr(c, x, y, w, h, r) {
    const k = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + k, y);
    c.arcTo(x + w, y, x + w, y + h, k);
    c.arcTo(x + w, y + h, x, y + h, k);
    c.arcTo(x, y + h, x, y, k);
    c.arcTo(x, y, x + w, y, k);
    c.closePath();
  }

  function loadBest() {
    try {
      return parseInt(localStorage.getItem(STORAGE_KEY) || '0', 10) || 0;
    } catch (e) {
      return 0; // localStorage недоступен (приватный режим) — играем без рекорда
    }
  }

  function saveBest(v) {
    try {
      localStorage.setItem(STORAGE_KEY, String(v));
    } catch (e) { /* молча игнорируем */ }
  }

  // ---------- Canvas и масштаб под HiDPI ----------
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');

  function setupCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  setupCanvas();
  window.addEventListener('resize', setupCanvas);

  // ---------- Фон: звёзды, холмы, ёлочки, сугробы-бугорки, снежинки ----------
  const STARS = [];
  for (let i = 0; i < 90; i++) {
    STARS.push({
      x: rand(0, W), y: rand(6, GROUND_Y * 0.8),
      r: rand(0.6, 1.7), a: rand(0.35, 0.95),
      ph: rand(0, Math.PI * 2), sp: rand(0.6, 2.2),
    });
  }

  const HILL_FAR_SPAN = 1600;
  const HILLS_FAR = [];
  for (let i = 0; i < 6; i++) {
    HILLS_FAR.push({ x: (i / 6) * HILL_FAR_SPAN + rand(0, 120), r: rand(110, 200) });
  }

  const HILL_NEAR_SPAN = 1200;
  const HILLS_NEAR = [];
  for (let i = 0; i < 6; i++) {
    HILLS_NEAR.push({ x: (i / 6) * HILL_NEAR_SPAN + rand(0, 90), r: rand(60, 110) });
  }

  // Ёлочки — только фон, через них не прыгаем
  const FIR_FAR_SPAN = 1500;
  const FIRS_FAR = [];
  for (let i = 0; i < 7; i++) {
    FIRS_FAR.push({ x: (i / 7) * FIR_FAR_SPAN + rand(0, 90), s: rand(0.55, 0.9) });
  }

  const FIR_NEAR_SPAN = 1150;
  const FIRS_NEAR = [];
  for (let i = 0; i < 6; i++) {
    FIRS_NEAR.push({
      x: (i / 6) * FIR_NEAR_SPAN + rand(0, 80),
      s: rand(0.85, 1.25),
      lights: Math.random() < 0.6, // на части ближних ёлок — огоньки
    });
  }

  // Снежные бугорки на земле (движутся вместе с миром)
  const MARK_SPAN = 1000;
  const MARKS = [];
  for (let i = 0; i < 16; i++) {
    MARKS.push({ x: rand(0, MARK_SPAN), y: rand(4, H - GROUND_Y - 16), w: rand(5, 16) });
  }

  // Блёстки на снегу (мерцают)
  const GLITTER = [];
  for (let i = 0; i < 26; i++) {
    GLITTER.push({
      x: rand(0, MARK_SPAN), y: rand(GROUND_Y + 8, H - 6),
      r: rand(0.9, 1.6), ph: rand(0, Math.PI * 2), sp: rand(1.2, 3),
    });
  }

  // Снежинки: слой задаёт, насколько сильно на них влияет прокрутка мира
  const SNOW = [];
  for (let i = 0; i < 120; i++) {
    SNOW.push({
      x: rand(0, W), y: rand(0, H),
      r: rand(0.9, 2.4),
      vy: rand(18, 46),
      drift: rand(4, 14),
      layer: rand(0.25, 1),
      a: rand(0.35, 0.85),
    });
  }

  // ---------- Состояние игры ----------
  const game = {
    mode: 'ready',      // ready | playing | paused | gameover
    dist: 0,            // пройденная дистанция, px (она же двигает фон)
    time: 0,            // время в секундах — для мерцания звёзд и блёсток
    speed: SPEED_BASE,
    score: 0,
    best: loadBest(),
    gap: 420,           // минимальный зазор до следующего препятствия, px
    obstacles: [],
    shake: 0,           // сила тряски экрана при столкновении, 0..1
    restartDelay: 0,    // пауза перед разрешением перезапуска, с
    player: { h: 0, vy: 0, onGround: true, phase: 0 },
  };

  const view = {
    scrollSpeed: SPEED_BASE,
  };

  // ---------- Правила ----------
  function resetRun() {
    game.dist = 0;
    game.speed = SPEED_BASE;
    game.score = 0;
    game.gap = 420;
    game.obstacles.length = 0;
    game.shake = 0;
    game.player.h = 0;
    game.player.vy = 0;
    game.player.onGround = true;
    game.player.phase = 0;
  }

  function start() {
    resetRun();
    game.mode = 'playing';
    // сразу стартуем с прыжка, чтобы нажатие сработало «в одно касание»
    game.player.vy = JUMP_V;
    game.player.onGround = false;
  }

  function gameOver() {
    game.mode = 'gameover';
    game.shake = 1;
    game.restartDelay = 0.4;
    saveBest(game.best);
  }

  function togglePause() {
    if (game.mode === 'playing') game.mode = 'paused';
    else if (game.mode === 'paused') game.mode = 'playing';
  }

  /** Главное действие: прыжок и, если нужно, запуск/перезапуск. */
  function jump() {
    if (game.mode === 'ready') {
      start();
      return;
    }
    if (game.mode === 'paused') return;
    if (game.mode === 'gameover') {
      if (game.restartDelay <= 0) start();
      return;
    }
    if (game.player.onGround) {
      game.player.vy = JUMP_V;
      game.player.onGround = false;
    }
  }

  // ---------- Препятствия ----------
  function spawnObstacle() {
    const t = clamp((game.speed - SPEED_BASE) / (SPEED_MAX - SPEED_BASE), 0, 1);
    // Время на реакцию слегка сокращается по мере роста скорости.
    const gapTime = 1.55 - 0.45 * t;
    game.gap = Math.max(game.speed * gapTime * rand(0.85, 1.35), game.speed * 0.95 + 60);

    const r = Math.random();
    let o;
    if (r < 0.30) o = { type: 'ice', w: 22, h: 40 };        // льдышка-осколок
    else if (r < 0.56) o = { type: 'ice', w: 30, h: 58 };   // высокая льдина
    else if (r < 0.80) o = { type: 'drift', w: 54, h: 34 }; // большой сугроб
    else o = { type: 'drift', w: 40, h: 24 };               // маленький сугроб

    o.x = W + 40;
    game.obstacles.push(o);
  }

  function playerBox() {
    const feet = GROUND_Y - game.player.h;
    return { x: PLAYER_X - PLAYER_W / 2, y: feet - PLAYER_H, w: PLAYER_W, h: PLAYER_H };
  }

  function obstacleBox(o) {
    // Хитбокс чуть уже картинки — столкновение не должно казаться нечестным.
    return { x: o.x + 3, y: GROUND_Y - o.h + 2, w: o.w - 6, h: o.h - 2 };
  }

  function overlaps(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function checkCollision() {
    const pb = playerBox();
    for (let i = 0; i < game.obstacles.length; i++) {
      if (overlaps(pb, obstacleBox(game.obstacles[i]))) return true;
    }
    return false;
  }

  // ---------- Снегопад ----------
  function updateSnow(dt) {
    for (let i = 0; i < SNOW.length; i++) {
      const f = SNOW[i];
      f.y += f.vy * dt;
      f.x -= (f.drift + view.scrollSpeed * f.layer * 0.45) * dt;
      if (f.y > H + 6) { f.y = -6; f.x = rand(0, W); }
      if (f.x < -8) f.x += W + 16;
    }
  }

  // ---------- Обновление состояния (фиксированный шаг) ----------
  function update(dt) {
    if (game.mode === 'paused') return;

    game.time += dt;
    updateSnow(dt);

    if (game.mode === 'gameover') {
      game.shake = Math.max(0, game.shake - dt * 5);
      if (game.restartDelay > 0) game.restartDelay -= dt;
      return;
    }

    const p = game.player;

    // Скорость прокрутки: на экране ожидания козлёнок «бежит» спокойнее.
    view.scrollSpeed = game.mode === 'playing' ? game.speed : SPEED_BASE * 0.6;
    game.dist += view.scrollSpeed * dt;

    // Физика прыжка. Прыжок фиксированный: высота задаётся JUMP_V и GRAVITY.
    p.vy -= GRAVITY * dt;
    p.h += p.vy * dt;
    if (p.h <= 0) {
      p.h = 0;
      p.vy = 0;
      p.onGround = true;
    }

    // Фаза бега привязана к скорости, чтобы ноги не «плыли».
    if (p.onGround) p.phase += dt * view.scrollSpeed / 32;

    if (game.mode !== 'playing') {
      game.obstacles.length = 0;
      return;
    }

    // Разгон по дистанции и счёт.
    game.speed = Math.min(SPEED_MAX, SPEED_BASE + game.dist * SPEED_GROWTH);
    game.score = Math.floor(game.dist / 10);
    // Рекорд обновляем на лету, чтобы HUD не показывал «Рекорд 0» во время забега.
    if (game.score > game.best) game.best = game.score;

    // Препятствия едут справа налево вместе с миром.
    for (let i = 0; i < game.obstacles.length; i++) {
      game.obstacles[i].x -= game.speed * dt;
    }
    while (game.obstacles.length && game.obstacles[0].x + game.obstacles[0].w < -80) {
      game.obstacles.shift();
    }

    // Спавн: следующее препятствие появляется, когда зазор до последнего достаточен.
    const last = game.obstacles[game.obstacles.length - 1];
    if (!last || last.x + last.w + game.gap <= W) spawnObstacle();

    if (checkCollision()) gameOver();
  }

  // ---------- Отрисовка: небо, звёзды, луна ----------
  function drawSky() {
    const g = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
    g.addColorStop(0, '#070c24');
    g.addColorStop(0.45, '#152549');
    g.addColorStop(0.8, '#2a477a');
    g.addColorStop(1, '#486d9d');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, GROUND_Y);

    // звёзды мерцают с разными фазой и скоростью
    for (let i = 0; i < STARS.length; i++) {
      const s = STARS[i];
      const tw = 0.45 + 0.55 * Math.abs(Math.sin(game.time * s.sp + s.ph));
      ctx.globalAlpha = s.a * tw;
      ctx.fillStyle = '#e9f1ff';
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    drawMoon();
  }

  /**
   * Месяц (не полная луна). Строится как путь из двух дуг: большой диск минус
   * смещённый диск-вырез, поэтому не требует составных операций и точно ложится
   * на градиент неба. Вырез смещён вправо-вверх — серп толще снизу-слева.
   */
  function drawMoon() {
    const mx = W - 102;
    const my = Math.round(H * 0.2);
    const R = 30;        // радиус видимого диска
    const ox = 13;       // сдвиг выреза
    const oy = -6;
    const R2 = 30;       // радиус выреза

    const d = Math.hypot(ox, oy);
    const phi = Math.atan2(oy, ox);
    // расстояние от центра диска до общей хорды и углы пересечения окружностей
    const a = (R * R - R2 * R2 + d * d) / (2 * d);
    const alpha = Math.acos(clamp(a / R, -1, 1));
    const beta = Math.acos(clamp((d - a) / R2, -1, 1));

    // ореол вокруг месяца
    ctx.beginPath();
    ctx.arc(mx - ox * 0.4, my - oy * 0.4, 64, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(190, 214, 255, 0.07)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(mx - ox * 0.4, my - oy * 0.4, 46, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(205, 224, 255, 0.11)';
    ctx.fill();

    // сам серп: внешняя дуга диска + внутренняя дуга выреза
    ctx.beginPath();
    ctx.arc(mx, my, R, phi + alpha, phi - alpha + Math.PI * 2, false);
    ctx.arc(mx + ox, my + oy, R2, phi - (Math.PI - beta), phi + (Math.PI - beta), true);
    ctx.closePath();
    ctx.fillStyle = '#f7f3e0';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // ---------- Отрисовка: холмы и ёлочки ----------
  function hillLayer(factor, span, hills, color, yBase) {
    ctx.fillStyle = color;
    for (let i = 0; i < hills.length; i++) {
      const h = hills[i];
      let x = h.x - game.dist * factor;
      x = ((x % span) + span) % span;
      for (let k = 0; k < 2; k++) {
        const cx = x + k * span;
        if (cx + h.r < 0 || cx - h.r > W) continue;
        ctx.beginPath();
        ctx.moveTo(cx - h.r, yBase);
        ctx.bezierCurveTo(cx - h.r, yBase - h.r * 0.95, cx + h.r, yBase - h.r * 0.95, cx + h.r, yBase);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  function drawHills() {
    hillLayer(0.16, HILL_FAR_SPAN, HILLS_FAR, '#1b2f55', GROUND_Y + 6);
    hillLayer(0.34, HILL_NEAR_SPAN, HILLS_NEAR, '#25406c', GROUND_Y + 6);
  }

  // Палитра ёлок под ночь: тёмная хвоя, холодный снег, приглушённый ствол.
  // Замечание: у снега b - r < 60 — чтобы снег на ёлках нельзя было принять за льдышку.
  const FIR_FAR_COLORS = { green: '#1b3548', snow: '#9bb0c6', shade: '#8098b2', trunk: '#2a3a48' };
  const FIR_NEAR_COLORS = { green: '#12312f', snow: '#c2d8ee', shade: '#9db5cf', trunk: '#43403c' };

  /**
   * Один ярус ёлки по мотивам референсов (упрощённо, без градиентов):
   * кончики ветвей опущены, нижняя кромка вогнута, сверху лежит снег —
   * сплошной шапкой и округлыми «плюшками» по кромке, чуть нависающими за края.
   */
  function drawFirTier(x, yTop, yBot, half, col) {
    const hh = Math.max(2, yBot - yTop);

    // хвоя: два склона и вогнутый подол с опущенными кончиками
    ctx.beginPath();
    ctx.moveTo(x, yTop);
    ctx.quadraticCurveTo(x + half * 0.62, yBot - hh * 0.48, x + half, yBot);
    ctx.quadraticCurveTo(x + half * 0.46, yBot - hh * 0.20, x, yBot - hh * 0.08);
    ctx.quadraticCurveTo(x - half * 0.46, yBot - hh * 0.20, x - half, yBot);
    ctx.quadraticCurveTo(x - half * 0.62, yBot - hh * 0.48, x, yTop);
    ctx.closePath();
    ctx.fillStyle = col.green;
    ctx.fill();

    // геометрия снега: сплошная шапка до уровня edge + веер «плюшек»
    const edge = yBot - hh * 0.90;
    const clumps = [
      [-0.76, 0.05, 0.11],
      [-0.38, 0.07, 0.125],
      [ 0.00, 0.08, 0.135],
      [ 0.38, 0.07, 0.125],
      [ 0.76, 0.04, 0.11],
    ];

    // тень под снегом — тот же веер, чуть ниже
    ctx.fillStyle = col.shade;
    for (let i = 0; i < clumps.length; i++) {
      const c = clumps[i];
      ctx.beginPath();
      ctx.arc(x + half * c[0], edge + hh * c[1] + hh * 0.06, half * c[2], 0, Math.PI * 2);
      ctx.fill();
    }

    // сама шапка от вершины до кромки (повторяет склоны яруса, не шире их)
    ctx.fillStyle = col.snow;
    ctx.beginPath();
    ctx.moveTo(x, yTop - hh * 0.04);
    ctx.lineTo(x + half * 0.74, edge + hh * 0.04);
    ctx.lineTo(x - half * 0.74, edge + hh * 0.04);
    ctx.closePath();
    ctx.fill();

    // плюшки по кромке
    for (let i = 0; i < clumps.length; i++) {
      const c = clumps[i];
      ctx.beginPath();
      ctx.arc(x + half * c[0], edge + hh * c[1], half * c[2], 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** Ёлка: ствол + три яруса хвои в снегу, на ближних — огоньки. */
  function drawFir(x, baseY, h, col, lights) {
    const yOf = (t) => baseY - h + h * t;

    // ствол (нижняя часть уходит под снег земли)
    const tw = Math.max(3, h * 0.06);
    ctx.fillStyle = col.trunk;
    ctx.fillRect(x - tw / 2, yOf(0.82), tw, baseY - yOf(0.82));

    const tiers = [
      { top: 0.00, bot: 0.44, half: 0.135 },
      { top: 0.26, bot: 0.70, half: 0.190 },
      { top: 0.52, bot: 0.94, half: 0.245 },
    ];
    for (let i = 0; i < tiers.length; i++) {
      const t = tiers[i];
      drawFirTier(x, yOf(t.top), yOf(t.bot), h * t.half, col);
    }

    // огоньки на хвое ближних ёлок
    if (lights) {
      const spots = [[0.06, 0.405], [-0.13, 0.660], [0.10, 0.900]];
      for (let i = 0; i < spots.length; i++) {
        ctx.beginPath();
        ctx.arc(x + h * spots[i][0], yOf(spots[i][1]), Math.max(1.6, h * 0.016), 0, Math.PI * 2);
        ctx.fillStyle = '#ffd583';
        ctx.fill();
      }
    }
  }

  function drawFirLayer(factor, span, firs, baseH, col) {
    for (let i = 0; i < firs.length; i++) {
      const f = firs[i];
      let x = f.x - game.dist * factor;
      x = ((x % span) + span) % span;
      for (let k = 0; k < 2; k++) {
        const cx = x + k * span;
        if (cx < -100 || cx > W + 100) continue;
        drawFir(cx, GROUND_Y + 6, baseH * f.s, col, f.lights);
      }
    }
  }

  function drawFirs() {
    drawFirLayer(0.14, FIR_FAR_SPAN, FIRS_FAR, 104, FIR_FAR_COLORS);
    drawFirLayer(0.32, FIR_NEAR_SPAN, FIRS_NEAR, 146, FIR_NEAR_COLORS);
  }

  // ---------- Отрисовка: снег ----------
  function drawGround() {
    const g = ctx.createLinearGradient(0, GROUND_Y, 0, H);
    g.addColorStop(0, '#c6d8f0');
    g.addColorStop(1, '#8ba6ca');
    ctx.fillStyle = g;
    ctx.fillRect(0, GROUND_Y, W, H - GROUND_Y);

    // освещённая кромка снега
    ctx.fillStyle = '#e8f2ff';
    ctx.fillRect(0, GROUND_Y, W, 3);

    // снежные бугорки, бегущие вместе с миром
    ctx.fillStyle = 'rgba(108, 140, 186, 0.35)';
    for (let i = 0; i < MARKS.length; i++) {
      const m = MARKS[i];
      let x = m.x - game.dist;
      x = ((x % MARK_SPAN) + MARK_SPAN) % MARK_SPAN;
      for (let k = 0; k < 2; k++) {
        const cx = x - k * MARK_SPAN;
        if (cx < -40 || cx > W + 40) continue;
        ctx.beginPath();
        ctx.ellipse(cx, GROUND_Y + 12 + m.y, m.w * 0.5, 2.2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // блёстки на снегу
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < GLITTER.length; i++) {
      const s = GLITTER[i];
      let x = s.x - game.dist;
      x = ((x % MARK_SPAN) + MARK_SPAN) % MARK_SPAN;
      for (let k = 0; k < 2; k++) {
        const cx = x - k * MARK_SPAN;
        if (cx < -10 || cx > W + 10) continue;
        const tw = 0.15 + 0.85 * Math.abs(Math.sin(game.time * s.sp + s.ph));
        ctx.globalAlpha = tw * 0.9;
        ctx.beginPath();
        ctx.arc(cx, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawSnow() {
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < SNOW.length; i++) {
      const f = SNOW[i];
      ctx.globalAlpha = f.a;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // ---------- Отрисовка: препятствия ----------
  /** Льдышка: скальный осколок с гранями, бликом и снежной подушкой у основания. */
  function drawIce(o) {
    const x = o.x;
    const w = o.w;
    const h = o.h;
    const base = GROUND_Y;

    ctx.beginPath();
    ctx.moveTo(x, base);
    ctx.lineTo(x + w * 0.06, base - h * 0.55);
    ctx.lineTo(x + w * 0.38, base - h);
    ctx.lineTo(x + w * 0.68, base - h * 0.72);
    ctx.lineTo(x + w * 0.84, base - h * 0.34);
    ctx.lineTo(x + w, base);
    ctx.closePath();

    const g = ctx.createLinearGradient(x, base - h, x + w, base);
    g.addColorStop(0, '#d3f4ff');
    g.addColorStop(0.5, '#8fd4f2');
    g.addColorStop(1, '#3f8fb8');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#2c6d90';
    ctx.lineWidth = 2;
    ctx.stroke();

    // внутренняя грань
    ctx.beginPath();
    ctx.moveTo(x + w * 0.38, base - h);
    ctx.lineTo(x + w * 0.36, base - h * 0.28);
    ctx.lineTo(x + w * 0.84, base - h * 0.34);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // блик на левой грани
    ctx.beginPath();
    ctx.moveTo(x + w * 0.33, base - h * 0.85);
    ctx.lineTo(x + w * 0.18, base - h * 0.52);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // снежная подушка у основания
    ctx.beginPath();
    ctx.ellipse(x + w * 0.5, base, w * 0.66, 5, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#eef6ff';
    ctx.fill();
  }

  /** Сугроб: пологий снежный холмик со светлой шапкой и теневым скатом. */
  function drawDrift(o) {
    const x = o.x;
    const w = o.w;
    const h = o.h;
    const base = GROUND_Y;

    ctx.beginPath();
    ctx.moveTo(x, base);
    ctx.bezierCurveTo(
      x + w * 0.06, base - h * 0.95,
      x + w * 0.42, base - h * 1.06,
      x + w * 0.62, base - h * 0.62
    );
    ctx.bezierCurveTo(
      x + w * 0.76, base - h * 0.34,
      x + w * 0.92, base - h * 0.22,
      x + w, base
    );
    ctx.closePath();

    const g = ctx.createLinearGradient(x, base - h, x + w * 0.35, base);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.55, '#e4effc');
    g.addColorStop(1, '#b3c9e5');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(112, 144, 186, 0.6)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // теневой скат
    ctx.beginPath();
    ctx.moveTo(x + w * 0.62, base - h * 0.62);
    ctx.bezierCurveTo(
      x + w * 0.76, base - h * 0.34,
      x + w * 0.92, base - h * 0.22,
      x + w, base
    );
    ctx.lineTo(x + w * 0.74, base);
    ctx.closePath();
    ctx.fillStyle = 'rgba(126, 158, 200, 0.3)';
    ctx.fill();

    // блёстки
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.arc(x + w * 0.3, base - h * 0.62, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + w * 0.46, base - h * 0.78, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawObstacles() {
    for (let i = 0; i < game.obstacles.length; i++) {
      const o = game.obstacles[i];
      if (o.x > W + 60 || o.x + o.w < -60) continue;
      if (o.type === 'ice') drawIce(o);
      else drawDrift(o);
    }
  }

  // ---------- Отрисовка: козлёнок ----------
  function drawShadow() {
    // тень остаётся на земле и сжимается по мере подъёма козлёнка
    const k = 1 - Math.min(game.player.h / 220, 0.55);
    ctx.beginPath();
    ctx.ellipse(PLAYER_X, GROUND_Y + 7, 26 * k, 6 * k, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(40, 62, 100, 0.28)';
    ctx.fill();
  }

  /** Нога козлёнка: светлая штанина и тёмное копытце (низ — на y = 0). */
  function drawGoatLeg(lx, swing, w, h) {
    const lift = Math.max(0, swing) * 5;
    const dx = swing * 3;
    const x = lx + dx;
    const yTop = -h - lift;

    ctx.fillStyle = '#eef3fb';
    rr(ctx, x, yTop, w, h, w * 0.45);
    ctx.fill();
    ctx.strokeStyle = '#b3c2d8';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // копытце
    ctx.fillStyle = '#3d3844';
    rr(ctx, x - 0.5, yTop + h - 4.5, w + 1, 4.5, 2);
    ctx.fill();
  }

  /**
   * Козлёнок. Начало координат — точка на снегу под корпусом.
   * phase — фаза бега, running — анимировать ли ноги (в прыжке они поджаты).
   */
  function drawGoat(x, feet, phase, running) {
    const swing = running ? Math.sin(phase) : 0;

    ctx.save();
    ctx.translate(x, feet);

    // хвостик-торчок
    ctx.beginPath();
    ctx.moveTo(-19, -32);
    ctx.lineTo(-28, -38);
    ctx.lineTo(-23, -28);
    ctx.closePath();
    ctx.fillStyle = '#f2f6fd';
    ctx.fill();
    ctx.strokeStyle = '#b3c2d8';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // ноги: задняя и передняя в противофазе, в прыжке поджаты
    const legH = running ? 16 : 11;
    const tuck = running ? 0 : 6;
    ctx.save();
    ctx.translate(0, -tuck);
    drawGoatLeg(-15, swing, 7, legH);
    drawGoatLeg(6, -swing, 7, legH);
    ctx.restore();

    // корпус
    ctx.beginPath();
    ctx.ellipse(-2, -27, 21, 12.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#f5f8fe';
    ctx.fill();
    ctx.strokeStyle = '#b3c2d8';
    ctx.lineWidth = 2;
    ctx.stroke();

    // прохладная тень на брюхе — объём
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(-2, -27, 21, 12.5, 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = 'rgba(150, 176, 212, 0.4)';
    ctx.fillRect(-24, -19, 44, 11);
    ctx.restore();

    // рожки
    ctx.strokeStyle = '#c9b592';
    ctx.lineWidth = 3.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(19, -44);
    ctx.quadraticCurveTo(14, -51, 7, -50);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(23, -43);
    ctx.quadraticCurveTo(20, -53, 13, -54);
    ctx.stroke();

    // ушко
    ctx.save();
    ctx.translate(15, -41);
    ctx.rotate(-0.55);
    ctx.beginPath();
    ctx.ellipse(0, 0, 6.5, 3.2, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#eef3fb';
    ctx.fill();
    ctx.strokeStyle = '#b3c2d8';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();

    // голова и мордочка
    ctx.beginPath();
    ctx.ellipse(21, -37, 11, 9.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#f5f8fe';
    ctx.fill();
    ctx.strokeStyle = '#b3c2d8';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(29, -34, 6, 4.8, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#e6eef9';
    ctx.fill();
    ctx.strokeStyle = '#b3c2d8';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // ноздря
    ctx.beginPath();
    ctx.arc(31.5, -34.5, 1.1, 0, Math.PI * 2);
    ctx.fillStyle = '#6b7686';
    ctx.fill();

    // бородка
    ctx.beginPath();
    ctx.moveTo(26, -30);
    ctx.lineTo(24, -23);
    ctx.lineTo(20, -29);
    ctx.closePath();
    ctx.fillStyle = '#eef3fb';
    ctx.fill();
    ctx.strokeStyle = '#b3c2d8';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // глаз
    ctx.beginPath();
    ctx.arc(25, -40, 2.4, 0, Math.PI * 2);
    ctx.fillStyle = '#2a3242';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(25.8, -40.9, 0.9, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    // шарфик: поясок на шее
    ctx.save();
    ctx.translate(12, -36);
    ctx.rotate(0.42);
    rr(ctx, -9, -5, 19, 10, 5);
    ctx.fillStyle = '#d8383f';
    ctx.fill();
    ctx.restore();

    // развевающийся конец шарфика
    const wave = running ? Math.sin(phase * 1.4) * 2.2 : 1.4;
    ctx.save();
    ctx.translate(3, -33);
    ctx.rotate(0.9 + wave * 0.06);
    rr(ctx, -4, 0, 8, 14, 4);
    ctx.fillStyle = '#b92c33';
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  function drawPlayer() {
    const p = game.player;
    const feet = GROUND_Y - p.h;
    const running = p.onGround && (game.mode === 'playing' || game.mode === 'ready');
    drawGoat(PLAYER_X, feet, p.phase, running);
  }

  // ---------- Отрисовка: интерфейс ----------
  function drawHud() {
    ctx.font = 'bold 20px "Segoe UI", system-ui, Arial, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#f2f8ff';
    ctx.fillText('Счёт ' + game.score, W - 24, 34);
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(214, 232, 255, 0.72)';
    ctx.fillText('Рекорд ' + game.best, 24, 34);
  }

  function pulse(now) {
    return 0.5 + 0.5 * Math.sin(now / 320);
  }

  /**
   * Новогодняя надпись по центру верха игрового поля:
   * «С Новым Годом!» тёплым белым и год золотым — два цвета в одной строке.
   */
  function drawGreeting() {
    const parts = [
      { text: 'С Новым Годом! ', color: '#fff3d6' },
      { text: '2027', color: '#ffd583' },
    ];
    ctx.font = 'bold 22px "Segoe UI", system-ui, Arial, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    let total = 0;
    for (let i = 0; i < parts.length; i++) total += ctx.measureText(parts[i].text).width;

    let x = W / 2 - total / 2;
    for (let i = 0; i < parts.length; i++) {
      ctx.fillStyle = parts[i].color;
      ctx.fillText(parts[i].text, x, 34);
      x += ctx.measureText(parts[i].text).width;
    }
  }

  function drawOverlay(now) {
    const cx = W / 2;

    if (game.mode === 'ready') {
      // подложка, чтобы текст читался на фоне ёлок; верх панели — от высоты кадра
      const py = Math.round(H * 0.258);
      rr(ctx, cx - 340, py, 680, 200, 22);
      ctx.fillStyle = 'rgba(8, 14, 30, 0.62)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(190, 214, 255, 0.16)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.fillStyle = '#eef6ff';
      ctx.font = 'bold 44px "Segoe UI", system-ui, Arial, sans-serif';
      ctx.fillText('Козлёнок-раннер', cx, py + 46);

      ctx.fillStyle = 'rgba(206, 226, 255, 0.82)';
      ctx.font = '19px "Segoe UI", system-ui, Arial, sans-serif';
      ctx.fillText('Прыгай через сугробы и льдышки — и не останавливайся', cx, py + 98);

      ctx.globalAlpha = pulse(now);
      ctx.fillStyle = '#cfe6ff';
      ctx.font = 'bold 24px "Segoe UI", system-ui, Arial, sans-serif';
      ctx.fillText('Пробел или клик — начать', cx, py + 154);
      ctx.globalAlpha = 1;
      return;
    }

    if (game.mode === 'paused') {
      ctx.fillStyle = 'rgba(8, 14, 30, 0.6)';
      ctx.fillRect(0, 0, W, H);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#eef6ff';
      ctx.font = 'bold 44px "Segoe UI", system-ui, Arial, sans-serif';
      ctx.fillText('Пауза', cx, H / 2 - 22);
      ctx.font = '20px "Segoe UI", system-ui, Arial, sans-serif';
      ctx.fillStyle = 'rgba(214, 232, 255, 0.85)';
      ctx.fillText('P — продолжить', cx, H / 2 + 30);
      return;
    }

    if (game.mode === 'gameover') {
      ctx.fillStyle = 'rgba(8, 14, 30, 0.55)';
      ctx.fillRect(0, 0, W, H);

      const pw = 460;
      const ph = 250;
      rr(ctx, cx - pw / 2, H / 2 - ph / 2 - 10, pw, ph, 18);
      ctx.fillStyle = 'rgba(16, 28, 54, 0.94)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(190, 214, 255, 0.22)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.fillStyle = '#eef6ff';
      ctx.font = 'bold 36px "Segoe UI", system-ui, Arial, sans-serif';
      ctx.fillText('Игра окончена', cx, H / 2 - 66);

      ctx.font = 'bold 26px "Segoe UI", system-ui, Arial, sans-serif';
      ctx.fillStyle = '#a9d4ff';
      ctx.fillText('Счёт: ' + game.score + '      Рекорд: ' + game.best, cx, H / 2 - 10);

      if (game.restartDelay <= 0) {
        ctx.globalAlpha = pulse(now);
        ctx.fillStyle = '#e2eefc';
        ctx.font = 'bold 22px "Segoe UI", system-ui, Arial, sans-serif';
        ctx.fillText('Пробел или клик — ещё раз', cx, H / 2 + 56);
        ctx.globalAlpha = 1;
      }
    }
  }

  function draw(now) {
    ctx.save();

    // тряска при столкновении
    if (game.shake > 0) {
      const amp = game.shake * 7;
      ctx.translate((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp);
    }

    drawSky();
    drawHills();
    drawFirs();
    drawGround();
    drawObstacles();
    drawShadow();
    drawPlayer();
    drawSnow();

    ctx.restore();

    drawHud();
    drawGreeting();
    drawOverlay(now);
  }

  // ---------- Ввод ----------
  function onKeyDown(e) {
    if (e.repeat) return;

    switch (e.code) {
      case 'Space':
      case 'ArrowUp':
      case 'KeyW':
      case 'Enter':
        e.preventDefault();
        jump();
        break;
      case 'KeyP':
        e.preventDefault();
        togglePause();
        break;
      default:
        break;
    }
  }

  window.addEventListener('keydown', onKeyDown);

  // pointerdown покрывает мышь, тап и касание стилусом
  canvas.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    jump();
  });

  // Если вкладка ушла в фон — ставим паузу и на всякий случай сохраняем рекорд.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      saveBest(game.best);
      if (game.mode === 'playing') game.mode = 'paused';
    }
  });

  // ---------- Главный цикл: фиксированный шаг физики + плавная отрисовка ----------
  let acc = 0;
  let last = performance.now();

  function frame(now) {
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.25) dt = 0.25; // защита от больших скачков после сворачивания окна

    acc += dt;
    let guard = 0;
    while (acc >= STEP && guard < 600) {
      update(STEP);
      acc -= STEP;
      guard++;
    }
    if (guard >= 600) acc = 0;

    draw(now);
    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
})();
