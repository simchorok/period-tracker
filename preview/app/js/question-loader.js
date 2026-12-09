/* 달의 기록 — 오늘의 질문 로딩 화면
   · 3D 달 구슬: 빛을 받는 파스텔 구슬이 자전하고, 작은 달 세 개가 기울어진 궤도를 앞뒤로 돈다(캔버스, blur 없음)
   · 문구가 2.4초마다 바뀌어 진행되는 느낌을 준다
   · 질문이 오면 구슬이 환하게 밝아진 뒤(0.7초) 질문을 보여 준다 */
const QuestionLoader = (() => {
  const LINES = ['오늘 남긴 기록을 읽고 있어요', '달이 어울리는 질문을 고르는 중이에요', '거의 다 됐어요'];
  const PAL = [[165,180,226],[190,176,238],[246,186,210],[255,212,182],[252,248,255]];
  let run = 0;          // 실행 번호: 새로 시작하거나 멈추면 이전 루프가 스스로 끝난다
  let bright = 0, speed = 1, lineTimer = null;

  function col(h) {
    h = ((h % 1) + 1) % 1 * PAL.length;
    const i = Math.floor(h), a = PAL[i], b = PAL[(i + 1) % PAL.length];
    let f = h - i; f = f * f * (3 - 2 * f);
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  }

  function start(canvas, lineEl) {
    const my = ++run;
    bright = 0; speed = 1;
    const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

    // 문구 순환
    clearInterval(lineTimer);
    let li = 0;
    if (lineEl) {
      lineEl.textContent = LINES[0];
      lineTimer = setInterval(() => {
        if (run !== my) return;
        li = Math.min(li + 1, LINES.length - 1);
        lineEl.textContent = LINES[li];
        lineEl.classList.remove('q-line-in'); void lineEl.offsetWidth; lineEl.classList.add('q-line-in');
        if (li === LINES.length - 1) clearInterval(lineTimer);
      }, 2400);
    }

    if (!canvas || !canvas.getContext) return;
    const S = 150, dpr = Math.min(2, window.devicePixelRatio || 1), N = Math.round(S * dpr);
    canvas.width = canvas.height = N;
    canvas.style.width = canvas.style.height = S + 'px';
    const ctx = canvas.getContext('2d');
    const R = Math.round(N * .27), W = 2 * R;
    const off = document.createElement('canvas'); off.width = off.height = W;
    const octx = off.getContext('2d'), img = octx.createImageData(W, W), D = img.data;
    let L = [-.45, -.55, .7]; const ln = Math.hypot(...L); L = L.map(v => v / ln);
    let H = [L[0], L[1], L[2] + 1]; const hn = Math.hypot(...H); H = H.map(v => v / hn);

    function sphere(t) {
      const th = t * .5, c = Math.cos(th), s = Math.sin(th);
      for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
        const nx = (x + .5 - R) / R, ny = (y + .5 - R) / R, d2 = nx * nx + ny * ny, o = (y * W + x) * 4;
        if (d2 > 1) { D[o + 3] = 0; continue; }
        const nz = Math.sqrt(1 - d2), tx = nx * c + nz * s, tz = -nx * s + nz * c;
        const h = .5 + .22 * Math.sin(3.1 * ny + 2.2 * tx + t * .35) + .18 * Math.sin(4.3 * tz - 1.7 * ny) + .1 * Math.sin(7 * tx * ny);
        const k = col(h);
        const dif = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
        const sp = Math.pow(Math.max(0, nx * H[0] + ny * H[1] + nz * H[2]), 48) * .7;
        const rim = Math.pow(1 - nz, 2.2), sh = .8 + .28 * dif + bright * .35;
        D[o]     = Math.min(255, k[0] * sh + 255 * sp * .9 + 60 * rim);
        D[o + 1] = Math.min(255, k[1] * sh + 255 * sp * .9 + 30 * rim);
        D[o + 2] = Math.min(255, k[2] * sh + 255 * sp * .9 + 80 * rim);
        D[o + 3] = Math.min(255, (1 - d2) * R * 255 * 2);
      }
      octx.putImageData(img, 0, 0);
    }
    function moonlet(x, y, r, z) {
      const g = ctx.createRadialGradient(x - r * .35, y - r * .4, r * .1, x, y, r);
      g.addColorStop(0, '#FFFFFF'); g.addColorStop(.6, '#F4E6F4'); g.addColorStop(1, '#B9A9E4');
      ctx.globalAlpha = .55 + .45 * (z + 1) / 2; ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
    }
    function frame(t) {
      const cx = N / 2, cy = N / 2 + Math.sin(t * 1.3) * N * .015, tilt = .38, rot = -.35, ro = N * .41;
      ctx.clearRect(0, 0, N, N);
      const g = ctx.createRadialGradient(cx, cy, R * .6, cx, cy, N * .5);
      g.addColorStop(0, 'rgba(201,184,245,' + (.32 + bright * .4) + ')'); g.addColorStop(1, 'rgba(201,184,245,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, N, N);
      const ms = [];
      for (let i = 0; i < 3; i++) {
        const a = t * .9 + i * 2.094, x = Math.cos(a) * ro, z = Math.sin(a), y = z * ro * tilt;
        ms.push([cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot), N * (.03 + .012 * z), z]);
      }
      const ring = front => {
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot);
        ctx.strokeStyle = 'rgba(162,148,216,.35)'; ctx.lineWidth = N * .006;
        ctx.beginPath(); ctx.ellipse(0, 0, ro, ro * tilt, 0, front ? 0 : Math.PI, front ? Math.PI : 2 * Math.PI); ctx.stroke();
        ctx.restore();
      };
      ring(false); ms.forEach(m => { if (m[3] < 0) moonlet(...m); });
      sphere(t); ctx.drawImage(off, cx - R, cy - R);
      ring(true); ms.forEach(m => { if (m[3] >= 0) moonlet(...m); });
    }

    let tt = 0, last = null;
    const tick = now => {
      if (run !== my) return;
      const dt = last === null ? 0 : (now - last) / 1000; last = now;
      tt += reduce ? 0 : dt * speed;
      frame(tt);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // 질문 도착: 구슬이 환하게 밝아진 뒤 resolve
  function finish() {
    const my = run;
    clearInterval(lineTimer);
    return new Promise(resolve => {
      const t0 = performance.now();
      const step = now => {
        if (run !== my) return resolve();
        const u = Math.min(1, (now - t0) / 700);
        bright = Math.sin(Math.PI * Math.min(1, u * 1.4)) * .9 + u * .2;
        speed = 1 + 3 * Math.sin(Math.PI * u);
        if (u < 1) requestAnimationFrame(step); else setTimeout(resolve, 200);
      };
      requestAnimationFrame(step);
    });
  }

  function stop() { run++; clearInterval(lineTimer); }

  return { start, finish, stop };
})();
