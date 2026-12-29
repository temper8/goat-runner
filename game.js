'use strict';

/**
 * Черепашка-раннер — бесконечный сайд-скроллер на Canvas 2D.
 * Без сборки и внешних зависимостей: достаточно открыть index.html.
 *
 * Логика разбита на три части:
 *   update(dt) — физика и правила, вызывается с фиксированным шагом STEP;
 *   draw()     — отрисовка текущего состояния;
 *   ввод       — клавиатура / мышь / тап, только меняет состояние игры.
 */
(function () {
  // ---------- Геометрия кадра (логические пиксели, не зависят от окна) ----------
  const W = 960;
  const H = 400;
  const GROUND_Y = 340; // линия земли: ниже неё — «песок»

  // ---------- Физика и баланс ----------
  const GRAVITY = 2600;       // px/с²
  const JUMP_V = 900;         // скорость отрыва, px/с (прыжок фиксированный)
  const SPEED_BASE = 340;     // скорость бега в начале, px/с
  const SPEED_MAX = 760;      // предельная скорость, px/с
  const SPEED_GROWTH = 0.018; // прирост скорости на пиксель дистанции
  const STEP = 1 / 120;       // фиксированный шаг физики, с
  const PLAYER_X = 150;       // экранная позиция черепашки по X
  const PLAYER_W = 44;        // ширина хитбокса
  const PLAYER_H = 40;        // высота хитбокса
  const STORAGE_KEY = 'turtle-runner-best';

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

  // ---------- Фон: облака, холмы, камушки (генерируются один раз) ----------
  const CLOUD_SPAN = 1500;
  const CLOUDS = [];
  for (let i = 0; i < 6; i++) {
    CLOUDS.push({ x: rand(0, CLOUD_SPAN), y: rand(84, 164), s: rand(0.7, 1.35) });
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

  const MARK_SPAN = 1000;
  const MARKS = [];
  for (let i = 0; i < 18; i++) {
    MARKS.push({ x: rand(0, MARK_SPAN), y: rand(6, H - GROUND_Y - 14), w: rand(6, 24) });
  }

  // ---------- Состояние игры ----------
  const game = {
    mode: 'ready',      // ready | playing | paused | gameover
    dist: 0,            // пройденная дистанция, px (она же двигает фон)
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
    if (game.score > game.best) {
      game.best = game.score;
      saveBest(game.best);
    }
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
    if (r < 0.42) o = { type: 'cactus', w: 20, h: 38 };
    else if (r < 0.72) o = { type: 'cactus', w: 30, h: 58 };
    else if (r < 0.88) o = { type: 'cactus', w: 46, h: 42 };
    else o = { type: 'rock', w: 46, h: 27 };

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

  // ---------- Обновление состояния (фиксированный шаг) ----------
  function update(dt) {
    if (game.mode === 'paused') return;

    if (game.mode === 'gameover') {
      game.shake = Math.max(0, game.shake - dt * 5);
      if (game.restartDelay > 0) game.restartDelay -= dt;
      return;
    }

    const p = game.player;

    // Скорость прокрутки: на экране ожидания черепашка «бежит» спокойнее.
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

    // Фаза бега привязана к скорости, чтобы лапы не «плыли».
    if (p.onGround) p.phase += dt * view.scrollSpeed / 32;

    if (game.mode !== 'playing') {
      game.obstacles.length = 0;
      return;
    }

    // Разгон по дистанции и счёт.
    game.speed = Math.min(SPEED_MAX, SPEED_BASE + game.dist * SPEED_GROWTH);
    game.score = Math.floor(game.dist / 10);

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

  // ---------- Отрисовка ----------
  function drawSky() {
    const g = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
    g.addColorStop(0, '#9fd0ee');
    g.addColorStop(0.6, '#cbe8fb');
    g.addColorStop(1, '#eaf7ff');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, GROUND_Y);

    // солнце
    ctx.beginPath();
    ctx.arc(W - 150, 82, 38, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 248, 200, 0.9)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(W - 150, 82, 56, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 248, 200, 0.22)';
    ctx.fill();
  }

  function drawClouds() {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    for (let i = 0; i < CLOUDS.length; i++) {
      const c = CLOUDS[i];
      let x = c.x - game.dist * 0.15;
      x = ((x % CLOUD_SPAN) + CLOUD_SPAN) % CLOUD_SPAN;
      for (let k = 0; k < 2; k++) {
        const cx = x - k * CLOUD_SPAN;
        if (cx < -200 || cx > W + 200) continue;
        const s = c.s;
        // три круга + плоское основание — облако не выглядит «пузырём»
        ctx.beginPath();
        ctx.arc(cx, c.y, 20 * s, 0, Math.PI * 2);
        ctx.arc(cx + 26 * s, c.y + 5 * s, 16 * s, 0, Math.PI * 2);
        ctx.arc(cx - 23 * s, c.y + 7 * s, 13 * s, 0, Math.PI * 2);
        ctx.fill();
        rr(ctx, cx - 30 * s, c.y + 6 * s, 68 * s, 12 * s, 6 * s);
        ctx.fill();
      }
    }
  }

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
    hillLayer(0.16, HILL_FAR_SPAN, HILLS_FAR, '#b6d9b8', GROUND_Y + 6);
    hillLayer(0.34, HILL_NEAR_SPAN, HILLS_NEAR, '#96c79b', GROUND_Y + 6);
  }

  function drawGround() {
    // песок
    ctx.fillStyle = '#e0c98f';
    ctx.fillRect(0, GROUND_Y, W, H - GROUND_Y);
    // кромка земли
    ctx.fillStyle = '#c2a066';
    ctx.fillRect(0, GROUND_Y, W, 4);
    // травинки/камушки, бегущие вместе с миром
    ctx.fillStyle = 'rgba(150, 120, 70, 0.45)';
    for (let i = 0; i < MARKS.length; i++) {
      const m = MARKS[i];
      let x = m.x - game.dist;
      x = ((x % MARK_SPAN) + MARK_SPAN) % MARK_SPAN;
      for (let k = 0; k < 2; k++) {
        const cx = x - k * MARK_SPAN;
        if (cx > -40 && cx < W + 40) ctx.fillRect(cx, GROUND_Y + 14 + m.y, m.w, 2.5);
      }
    }
  }

  function drawCactus(o) {
    const base = GROUND_Y;
    // куст из трёх «колонн» разной высоты — заполняет хитбокс целиком
    const cols = [
      { dx: 0.00, wf: 0.36, hf: 0.72 },
      { dx: 0.32, wf: 0.38, hf: 1.00 },
      { dx: 0.68, wf: 0.32, hf: 0.62 },
    ];
    ctx.fillStyle = '#2f9059';
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      const w = o.w * c.wf;
      const hh = o.h * c.hf;
      rr(ctx, o.x + o.w * c.dx, base - hh, w, hh, w * 0.45);
      ctx.fill();
    }
    // связка между колоннами
    rr(ctx, o.x + o.w * 0.16, base - o.h * 0.5, o.w * 0.68, Math.max(6, o.w * 0.22), o.w * 0.1);
    ctx.fill();
    // светлые продольные полоски
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      const w = o.w * c.wf;
      ctx.fillRect(o.x + o.w * c.dx + w * 0.28, base - o.h * c.hf + w * 0.5, Math.max(2, w * 0.16), o.h * c.hf - w * 0.9);
    }
  }

  function drawRock(o) {
    const base = GROUND_Y;
    const x = o.x;
    const h = o.h;
    const w = o.w;
    ctx.beginPath();
    ctx.moveTo(x, base);
    ctx.lineTo(x + w * 0.1, base - h * 0.62);
    ctx.lineTo(x + w * 0.44, base - h);
    ctx.lineTo(x + w * 0.78, base - h * 0.76);
    ctx.lineTo(x + w, base);
    ctx.closePath();
    ctx.fillStyle = '#9a9aa3';
    ctx.fill();
    ctx.strokeStyle = '#6a6a75';
    ctx.lineWidth = 2;
    ctx.stroke();
    // блик
    ctx.beginPath();
    ctx.moveTo(x + w * 0.3, base - h * 0.72);
    ctx.lineTo(x + w * 0.45, base - h * 0.94);
    ctx.lineTo(x + w * 0.6, base - h * 0.7);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.fill();
  }

  function drawObstacles() {
    for (let i = 0; i < game.obstacles.length; i++) {
      const o = game.obstacles[i];
      if (o.x > W + 60 || o.x + o.w < -60) continue;
      if (o.type === 'rock') drawRock(o);
      else drawCactus(o);
    }
  }

  function drawShadow() {
    // тень остаётся на земле и сжимается по мере подъёма черепашки
    const k = 1 - Math.min(game.player.h / 220, 0.55);
    ctx.beginPath();
    ctx.ellipse(PLAYER_X, GROUND_Y + 7, 26 * k, 6 * k, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(90, 70, 40, 0.2)';
    ctx.fill();
  }

  function drawLeg(lx, swing) {
    const lift = Math.max(0, swing) * 5;
    const dx = swing * 3;
    ctx.fillStyle = '#3d7f48';
    rr(ctx, lx + dx, -12 - lift, 9, 12, 4);
    ctx.fill();
  }

  /**
   * Черепашка. Начало координат — точка на земле под центром панциря.
   * phase — фаза бега, running — анимировать ли лапы.
   */
  function drawTurtle(x, feet, phase, running) {
    const swing = running ? Math.sin(phase) : 0;

    ctx.save();
    ctx.translate(x, feet);

    // лапы: задняя и передняя в противофазе
    drawLeg(-16, swing);
    drawLeg(5, -swing);

    // хвост
    ctx.beginPath();
    ctx.moveTo(-22, -27);
    ctx.lineTo(-30, -23);
    ctx.lineTo(-22, -20);
    ctx.closePath();
    ctx.fillStyle = '#4f9e52';
    ctx.fill();
    ctx.strokeStyle = '#2f6b38';
    ctx.lineWidth = 2;
    ctx.stroke();

    // шея (толстая линия под головой)
    ctx.beginPath();
    ctx.moveTo(14, -30);
    ctx.lineTo(22, -33);
    ctx.strokeStyle = '#4f9e52';
    ctx.lineWidth = 11;
    ctx.lineCap = 'round';
    ctx.stroke();

    // панцирь
    ctx.beginPath();
    ctx.ellipse(0, -26, 24, 16, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#4f9e52';
    ctx.fill();

    // брюшной щиток и пятна — внутри контура панциря
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, -26, 24, 16, 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#e2ce93';
    ctx.fillRect(-24, -16, 48, 10);
    ctx.fillStyle = '#33773c';
    const spots = [
      [-12, -31, 6, 4.5],
      [2, -35, 5.5, 4],
      [12, -29, 5, 4],
      [-2, -24, 5, 3.5],
    ];
    for (let i = 0; i < spots.length; i++) {
      const s = spots[i];
      ctx.beginPath();
      ctx.ellipse(s[0], s[1], s[2], s[3], 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    ctx.beginPath();
    ctx.ellipse(0, -26, 24, 16, 0, 0, Math.PI * 2);
    ctx.strokeStyle = '#2f6b38';
    ctx.lineWidth = 3;
    ctx.stroke();

    // голова
    ctx.beginPath();
    ctx.ellipse(26, -35, 10, 8.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#4f9e52';
    ctx.fill();
    ctx.strokeStyle = '#2f6b38';
    ctx.lineWidth = 3;
    ctx.stroke();

    // глаз
    ctx.beginPath();
    ctx.arc(29.5, -38, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(30.5, -38, 1.6, 0, Math.PI * 2);
    ctx.fillStyle = '#1e2a1f';
    ctx.fill();

    // улыбка
    ctx.beginPath();
    ctx.arc(26, -31, 4.2, 0.2 * Math.PI, 0.8 * Math.PI);
    ctx.strokeStyle = '#2f6b38';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.restore();
  }

  function drawPlayer() {
    const p = game.player;
    const feet = GROUND_Y - p.h;
    const running = p.onGround && (game.mode === 'playing' || game.mode === 'ready');
    drawTurtle(PLAYER_X, feet, p.phase, running);
  }

  function drawHud() {
    ctx.font = 'bold 20px "Segoe UI", system-ui, Arial, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#2b4a2f';
    ctx.fillText('Счёт ' + game.score, W - 24, 34);
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(43, 74, 47, 0.65)';
    ctx.fillText('Рекорд ' + game.best, 24, 34);
  }

  function pulse(now) {
    return 0.55 + 0.45 * Math.sin(now / 320);
  }

  function drawOverlay(now) {
    const cx = W / 2;

    if (game.mode === 'ready') {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.fillStyle = 'rgba(28, 48, 32, 0.85)';
      ctx.font = 'bold 46px "Segoe UI", system-ui, Arial, sans-serif';
      ctx.fillText('Черепашка-раннер', cx, 132);

      ctx.fillStyle = 'rgba(36, 62, 41, 0.7)';
      ctx.font = '20px "Segoe UI", system-ui, Arial, sans-serif';
      ctx.fillText('Прыгай через кактусы и камни — и не останавливайся', cx, 186);

      ctx.globalAlpha = pulse(now);
      ctx.fillStyle = '#26472b';
      ctx.font = 'bold 24px "Segoe UI", system-ui, Arial, sans-serif';
      ctx.fillText('Пробел или клик — начать', cx, 246);
      ctx.globalAlpha = 1;
      return;
    }

    if (game.mode === 'paused') {
      ctx.fillStyle = 'rgba(16, 26, 18, 0.55)';
      ctx.fillRect(0, 0, W, H);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f6fbff';
      ctx.font = 'bold 44px "Segoe UI", system-ui, Arial, sans-serif';
      ctx.fillText('Пауза', cx, H / 2 - 22);
      ctx.font = '20px "Segoe UI", system-ui, Arial, sans-serif';
      ctx.fillStyle = 'rgba(240, 248, 255, 0.8)';
      ctx.fillText('P — продолжить', cx, H / 2 + 30);
      return;
    }

    if (game.mode === 'gameover') {
      ctx.fillStyle = 'rgba(16, 26, 18, 0.5)';
      ctx.fillRect(0, 0, W, H);

      const pw = 460;
      const ph = 250;
      rr(ctx, cx - pw / 2, H / 2 - ph / 2 - 10, pw, ph, 18);
      ctx.fillStyle = 'rgba(24, 38, 27, 0.92)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.fillStyle = '#fff6e0';
      ctx.font = 'bold 36px "Segoe UI", system-ui, Arial, sans-serif';
      ctx.fillText('Игра окончена', cx, H / 2 - 66);

      ctx.font = 'bold 26px "Segoe UI", system-ui, Arial, sans-serif';
      ctx.fillStyle = '#bfe3c2';
      ctx.fillText('Счёт: ' + game.score + '      Рекорд: ' + game.best, cx, H / 2 - 10);

      if (game.restartDelay <= 0) {
        ctx.globalAlpha = pulse(now);
        ctx.fillStyle = '#e8f4ea';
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
    drawClouds();
    drawHills();
    drawGround();
    drawObstacles();
    drawShadow();
    drawPlayer();

    ctx.restore();

    drawHud();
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

  // Если вкладка ушла в фон — не теряем забег в «прыжке времени», а ставим паузу.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && game.mode === 'playing') game.mode = 'paused';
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
