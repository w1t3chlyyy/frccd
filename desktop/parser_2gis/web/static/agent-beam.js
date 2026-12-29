// Canvas adaptation of Handoff Beam by @isaiahbjork for the desktop composer.
(function () {
  const canvas = document.getElementById('agentBeam');
  const input = document.getElementById('aiPrompt');
  const ctx = canvas.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let energy = 0, amount = 0, velocity = 0, last = 0, frame = 0;

  function draw(now) {
    frame = 0;
    const width = canvas.clientWidth;
    if (!width || document.hidden) return;
    const dt = Math.min(.032, (now - last) / 1000);
    last = now;
    energy *= Math.exp(-4 * dt);
    velocity += ((energy - amount) * 180 - velocity * 22) * dt;
    amount += velocity * dt;
    const level = reduced.matches ? 0 : amount;
    const span = width * (.19 + .64 * level);
    const start = (width - span) / 2;
    ctx.clearRect(0, 0, width, 38);
    const paint = ctx.createLinearGradient(start, 0, start + span, 0);
    paint.addColorStop(0, 'transparent');
    paint.addColorStop(.28, '#f65b12');
    paint.addColorStop(.5, level > .3 ? '#ffe2b5' : '#ff8b45');
    paint.addColorStop(.72, '#ff641c');
    paint.addColorStop(1, 'transparent');
    ctx.strokeStyle = paint;
    ctx.beginPath();
    for (let i = 0; i <= 96; i++) {
      const t = i / 96;
      const wave = Math.sin(t * 23 - now * .012) + .46 * Math.sin(t * 36 + now * .018);
      ctx.lineTo(start + span * t, 19 + wave * 5 * level * Math.sin(Math.PI * t) ** 2);
    }
    for (const [size, opacity] of [[12,.06],[5,.17],[1.65,.96]]) {
      ctx.lineWidth = size;
      ctx.globalAlpha = opacity;
      ctx.stroke();
    }
    if (!reduced.matches && (energy > .001 || amount > .001)) frame = requestAnimationFrame(draw);
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  new ResizeObserver(() => {
    const scale = Math.min(devicePixelRatio, 2);
    canvas.width = Math.round(canvas.clientWidth * scale);
    canvas.height = 38 * scale;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    schedule();
  }).observe(canvas);
  input.addEventListener('input', () => {
    energy = Math.min(1, energy + .65);
    schedule();
  });
  document.addEventListener('visibilitychange', schedule);
})();
