/* =========================================================
   AMSA About page
   1. Stats count up when the page loads
   2. Growing tree: plays on load, Replay restarts it
   3. Roots: five roots grow down the page as you scroll;
      the main root passes every section label (a bud appears there)
      and every timeline circle (a flower blooms there)
   4. Campus gallery
   The header, its phone menu and the footer come from scripts/components.js.
   ========================================================= */
(function () {
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var SVG_NS = 'http://www.w3.org/2000/svg';

  /* ---------- 1. Count-up stats ---------- */
  var counters = document.querySelectorAll('[data-count]');
  if (!reduceMotion && counters.length) {
    var start = null;
    var tick = function (now) {
      if (start === null) start = now;
      var t = Math.min(1, (now - start) / 1600);
      var eased = 1 - Math.pow(1 - t, 3);            // fast at first, slowing at the end
      counters.forEach(function (el) { el.textContent = Math.round(Number(el.getAttribute('data-count')) * eased); });
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /* ---------- 2. Growing tree replay ----------
     The CSS animations run while the "go" class is on #ab-grow.
     Taking it off and putting it back restarts them all. */
  var grow = document.getElementById('ab-grow');
  var replay = document.getElementById('ab-replay');
  if (grow && replay) {
    replay.addEventListener('click', function () {
      grow.classList.remove('go');
      void grow.getBoundingClientRect();           // makes the browser notice the class was removed
      grow.classList.add('go');
    });
  }

  /* ---------- 3. Roots ---------- */
  var page = document.getElementById('ab-page');
  var svg = document.getElementById('ab-roots');
  var startMark = document.querySelector('[data-rootstart]');
  var mainPath = null, mainLen = 0, samples = [];
  var otherRoots = [];   // { el, endY }
  var twigs = [];        // { el, y }
  var nodes = [];        // { dot, twig, len }  buds at section labels
  var blooms = [];       // { el, len }         flowers on the timeline
  var startY = 0;

  function make(tag, attrs) {
    var el = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    return el;
  }
  function f(v) { return v.toFixed(1); }

  // Turns a list of points into one smooth curving path.
  function smooth(list) {
    var d = 'M' + f(list[0].x) + ' ' + f(list[0].y);
    for (var i = 1; i < list.length; i++) {
      var a = list[i - 1], b = list[i], dy = b.y - a.y;
      d += ' C' + f(a.x) + ' ' + f(a.y + dy * 0.45) + ' ' + f(b.x) + ' ' + f(b.y - dy * 0.45) + ' ' + f(b.x) + ' ' + f(b.y);
    }
    return d;
  }

  // Works out where everything sits on the page and draws the roots through it.
  function build() {
    if (!page || !svg || !startMark) return;
    var r = page.getBoundingClientRect();
    var W = r.width, H = r.height;
    var sb = startMark.getBoundingClientRect();
    var sx = sb.left - r.left, sy = sb.top - r.top;
    startY = sy;
    svg.setAttribute('viewBox', '0 0 ' + Math.round(W) + ' ' + Math.round(H));
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    otherRoots = []; twigs = []; nodes = []; blooms = [];

    var labelPts = Array.prototype.map.call(document.querySelectorAll('[data-rootnode]'), function (n) {
      var b = n.getBoundingClientRect();
      return { x: Math.max(10, Math.round(b.left - r.left - 22)), y: Math.round(b.top - r.top + 8), kind: 'node' };
    });
    var bloomEls = Array.prototype.slice.call(document.querySelectorAll('[data-bloom]'));
    var bloomPts = bloomEls.map(function (n) {
      var b = n.getBoundingClientRect();
      return { x: Math.round(b.left - r.left + b.width / 2), y: Math.round(b.top - r.top + b.height / 2), kind: 'bloom', el: n };
    });
    var bottom = H - 40;

    // Small repeatable "random" numbers, so the roots look natural but are the same on every visit.
    var seed = 11;
    function rnd() { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; }

    // Roots 1-4: their own lanes across the page, wandering down with gentle bends.
    var lanes = [
      { x: 0.30, end: 0.86, w: 2.4, op: 0.5, col: '#006B6B' },
      { x: 0.52, end: 1.00, w: 2.8, op: 0.6, col: '#006B6B' },
      { x: 0.74, end: 0.72, w: 2.2, op: 0.45, col: '#0B1B3F' },
      { x: 0.93, end: 0.94, w: 2.6, op: 0.55, col: '#006B6B' }
    ];
    lanes.forEach(function (ln, li) {
      var endY = sy + (bottom - sy) * ln.end;
      var list = [{ x: sx, y: sy }, { x: sx + (W * ln.x - sx) * 0.7, y: sy + 140 + li * 30 }];
      var step = W < 700 ? 300 : 380, y = list[1].y, side = li % 2 ? 1 : -1;
      while (y + step < endY) {
        y += step * (0.8 + rnd() * 0.4);
        side = -side;
        var amp = (W < 700 ? 18 : 46) * (0.6 + rnd() * 0.8);
        list.push({ x: Math.min(W - 8, Math.max(8, W * ln.x + side * amp)), y: y });
      }
      list.push({ x: Math.min(W - 8, Math.max(8, W * ln.x + side * 10)), y: endY });
      var p = make('path', { d: smooth(list), fill: 'none', stroke: ln.col, 'stroke-width': ln.w, 'stroke-linecap': 'round', pathLength: 1 });
      p.style.cssText = 'opacity:0;stroke-dasharray:1;stroke-dashoffset:1;transition:stroke-dashoffset .25s linear,opacity .3s';
      p.dataset.op = ln.op;
      svg.appendChild(p);
      otherRoots.push({ el: p, endY: endY });
      // Side rootlets: a short curl off every bend.
      list.slice(2, -1).forEach(function (pt, k) {
        var dir = (k + li) % 2 ? 1 : -1, len = 30 + rnd() * 40;
        var t = make('path', { d: 'M' + f(pt.x) + ' ' + f(pt.y) + ' q' + f(dir * len * 0.5) + ' ' + f(len * 0.2) + ' ' + f(dir * len) + ' ' + f(len * 0.9), fill: 'none', stroke: ln.col, 'stroke-width': 1.8, 'stroke-linecap': 'round', pathLength: 1 });
        t.style.cssText = 'opacity:0;stroke-dasharray:1;stroke-dashoffset:1;transition:stroke-dashoffset .8s ease-out,opacity .3s';
        svg.appendChild(t);
        twigs.push({ el: t, y: pt.y });
      });
    });

    // Root 0 (the main root): through every section label and every timeline circle, in order down the page.
    var stops = labelPts.concat(bloomPts).sort(function (a, b) { return a.y - b.y; });
    var lastX = labelPts.length ? labelPts[labelPts.length - 1].x : sx;
    var mainList = [{ x: sx, y: sy }].concat(stops, [{ x: lastX + 14, y: bottom }]);
    mainPath = make('path', { d: smooth(mainList), fill: 'none', stroke: '#006B6B', 'stroke-width': 3, 'stroke-linecap': 'round' });
    svg.appendChild(mainPath);
    mainLen = mainPath.getTotalLength();
    mainPath.style.cssText = 'opacity:0;stroke-dasharray:' + mainLen + ' ' + mainLen + ';stroke-dashoffset:' + mainLen + ';transition:stroke-dashoffset .25s linear,opacity .3s';

    // Walk along the main root once and note how far along it each point is,
    // so a bud or flower appears at the exact moment the visible root reaches it.
    samples = [];
    for (var l = 0; l <= mainLen; l += 6) { var pt = mainPath.getPointAtLength(l); samples.push({ l: l, x: pt.x, y: pt.y }); }
    function lengthAt(p) {
      var best = 0, bd = Infinity;
      samples.forEach(function (s) { var d = (s.x - p.x) * (s.x - p.x) + (s.y - p.y) * (s.y - p.y); if (d < bd) { bd = d; best = s.l; } });
      return best;
    }
    labelPts.forEach(function (n) {
      var twig = make('path', { d: 'M' + n.x + ' ' + n.y + 'c18 6 34 18 44 38M' + n.x + ' ' + n.y + 'c2 16 -2 30 -8 44', fill: 'none', stroke: '#006B6B', 'stroke-width': 2, 'stroke-linecap': 'round', pathLength: 1 });
      twig.style.cssText = 'opacity:0;stroke-dasharray:1;stroke-dashoffset:1;transition:stroke-dashoffset .8s ease-out,opacity .3s';
      var dot = make('circle', { cx: n.x, cy: n.y, r: 6, fill: '#006B6B', stroke: '#F4F3F0', 'stroke-width': 3 });
      dot.style.cssText = 'opacity:0;transition:opacity .5s';
      svg.appendChild(twig); svg.appendChild(dot);
      nodes.push({ dot: dot, twig: twig, len: lengthAt(n) });
    });
    bloomPts.forEach(function (b) { blooms.push({ el: b.el, len: lengthAt(b) }); });

    update();
  }

  // The roots' tip follows a point 85% of the way down the screen.
  function update() {
    if (!mainPath) return;
    var r = page.getBoundingClientRect();
    var tip = window.innerHeight * 0.85 - r.top;
    if (reduceMotion) tip = Infinity;               // no growing: show everything

    // Main root: draw everything up to the first point that is still below the tip.
    var drawn = samples.length ? samples[samples.length - 1].l : 0;
    for (var i = 0; i < samples.length; i++) { if (samples[i].y > tip) { drawn = samples[i].l; break; } }
    mainPath.style.strokeDashoffset = Math.max(0, mainLen - drawn);
    mainPath.style.opacity = drawn > 2 ? 0.7 : 0;

    otherRoots.forEach(function (rt) {
      var prog = Math.max(0, Math.min(1, (tip - startY) / Math.max(1, rt.endY - startY)));
      rt.el.style.strokeDashoffset = 1 - prog;
      rt.el.style.opacity = prog > 0.002 ? rt.el.dataset.op : 0;
    });
    twigs.forEach(function (t) { var on = tip >= t.y; t.el.style.strokeDashoffset = on ? 0 : 1; t.el.style.opacity = on ? 0.5 : 0; });
    nodes.forEach(function (n) { var on = drawn >= n.len; n.dot.style.opacity = on ? 1 : 0; n.twig.style.strokeDashoffset = on ? 0 : 1; n.twig.style.opacity = on ? 0.6 : 0; });
    blooms.forEach(function (b) { b.el.classList.toggle('open', drawn >= b.len); });
  }

  var ticking = false;
  function onScroll() { if (!ticking) { ticking = true; requestAnimationFrame(function () { ticking = false; update(); }); } }
  window.addEventListener('scroll', onScroll, { passive: true });

  // Rebuild when the layout changes size (screen rotated, fonts or photos finished loading).
  var rebuildTimer = null;
  function scheduleBuild() { clearTimeout(rebuildTimer); rebuildTimer = setTimeout(build, 120); }
  window.addEventListener('resize', scheduleBuild);
  window.addEventListener('load', scheduleBuild);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(scheduleBuild);
  if (window.ResizeObserver && page) new ResizeObserver(scheduleBuild).observe(page);
  build();

  /* ---------- 4. Campus gallery ---------- */
  var feat = document.getElementById('ab-feat');
  var count = document.getElementById('ab-count');
  var thumbs = Array.prototype.slice.call(document.querySelectorAll('.ab-thumb'));
  var current = 0;
  function show(i) {
    current = (i + thumbs.length) % thumbs.length;
    var t = thumbs[current];
    feat.classList.add('ab-swap');                  // quick fade while the new photo loads
    setTimeout(function () {
      feat.src = t.getAttribute('data-src');
      feat.alt = t.getAttribute('data-alt');
      feat.classList.remove('ab-swap');
    }, 150);
    thumbs.forEach(function (b, k) { b.classList.toggle('ab-on', k === current); b.setAttribute('aria-pressed', k === current ? 'true' : 'false'); });
    count.textContent = (current + 1) + ' / ' + thumbs.length;
  }
  if (feat && thumbs.length) {
    thumbs.forEach(function (b, k) { b.addEventListener('click', function () { show(k); }); });
    document.getElementById('ab-prev').addEventListener('click', function () { show(current - 1); });
    document.getElementById('ab-next').addEventListener('click', function () { show(current + 1); });
  }
})();
