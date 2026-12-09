/* =========================================================
   AMSA scroll hero
   Scrolling through the hero section steps through two short
   animations, drawn frame by frame on a canvas:
     Act 1 (0% to 42% of the scroll):  flow frames, 0 s to 2.8 s (the liquid spikes)
     Blend (40% to 50%):                gemini frames fade in over it
     Act 2 (45% to 92%):                gemini frames, 3.0 s to the end (chevrons form, colour fills in)
     Hold  (92% to 100%):               finished logo stays on screen
   The frames are stills taken from the two hero videos
   (tools/build-hero-frames.sh): images/hero/frames/flow-NNN.webp and
   gem-NNN.webp, where NNN is the frame number in the video (24 a second).

   Why stills and not <video> (BUG-28, BUG-29): seeking a video takes
   50-600 ms, so on Android the animation stuttered; iPhones never fetched
   the end of the video (the finished logo); and 6 MB of video competed
   with the page for bandwidth. A decoded still draws in about 1 ms.

   The header and phone menu above it are the shared site header
   (scripts/components.js).
   ========================================================= */
(function () {
  var hero = document.getElementById('amsa-hero');
  if (!hero) return;

  var canvas = document.getElementById('amsa-canvas');
  var ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
  var hlA = document.getElementById('amsa-hl-a');
  var hlB = document.getElementById('amsa-hl-b');
  var mkA = document.getElementById('amsa-mk-a');
  var mkB = document.getElementById('amsa-mk-b');
  var stats = document.getElementById('amsa-stats');
  var hint = document.getElementById('amsa-hint');
  var bar = document.getElementById('amsa-progress');

  var FPS = 24;
  var FLOW_END = 2.8;    // second of the flow animation where we hand over to gemini
  var GEM_START = 3.0;   // second of the gemini animation where the black chevrons start forming
  var GEM_END = 9.95;    // last moment of the gemini animation we show
  // The frames that exist (keep in step with tools/build-hero-frames.sh).
  var FLOW = { name: 'flow-', first: 0, last: 73, imgs: {} };
  var GEM = { name: 'gem-', first: 72, last: 239, imgs: {} };
  var base = canvas ? canvas.getAttribute('data-frames') || '' : '';

  function clamp(x) { return Math.max(0, Math.min(1, x)); }
  function pad(n) { return ('00' + n).slice(-3); }
  function frameAt(seq, seconds) {
    return Math.max(seq.first, Math.min(seq.last, Math.round(seconds * FPS)));
  }
  // The frame to draw for frame n: n itself once loaded, else the nearest
  // loaded one, so a fast scroll never shows a blank or a wrong-act picture.
  function nearestLoaded(seq, n) {
    for (var d = 0; d <= seq.last - seq.first; d++) {
      if (seq.imgs[n - d]) return n - d;
      if (seq.imgs[n + d]) return n + d;
    }
    return -1;
  }

  // How far through the hero section the visitor has scrolled, from 0 to 1.
  function progress() {
    var rect = hero.getBoundingClientRect();
    var scrollable = rect.height - window.innerHeight;
    return scrollable > 0 ? clamp(-rect.top / scrollable) : 0;
  }

  var drawn = '';
  function draw(p, blend) {
    if (!ctx) return;
    var flowT = p <= 0.42 ? (p / 0.42) * FLOW_END : FLOW_END + clamp((p - 0.42) / 0.08) * 0.25;
    var gemT = GEM_START + clamp((p - 0.45) / 0.47) * (GEM_END - GEM_START);
    var f = blend < 1 ? nearestLoaded(FLOW, frameAt(FLOW, flowT)) : -1;
    var g = blend > 0 ? nearestLoaded(GEM, frameAt(GEM, gemT)) : -1;
    var key = f + '|' + g + '|' + blend.toFixed(2);
    if (key === drawn) return;   // nothing changed: don't redraw
    drawn = key;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (f >= 0) {
      ctx.globalAlpha = 1;
      ctx.drawImage(FLOW.imgs[f], 0, 0, canvas.width, canvas.height);
    }
    if (g >= 0) {
      ctx.globalAlpha = f >= 0 ? blend : 1;
      ctx.drawImage(GEM.imgs[g], 0, 0, canvas.width, canvas.height);
    }
    ctx.globalAlpha = 1;
  }

  var ticking = false;
  function render() {
    ticking = false;
    var p = progress();
    var blend = clamp((p - 0.40) / 0.10);   // 0 = only flow, 1 = only gemini
    var end = clamp((p - 0.85) / 0.08);     // stats fade in near the end

    draw(p, blend);
    hlA.style.opacity = 1 - blend;
    hlA.style.transform = 'translateY(' + (-blend * 20) + 'px)';
    hlB.style.opacity = blend;
    hlB.style.transform = 'translateY(' + ((1 - blend) * 20) + 'px)';
    // Screen readers should hear whichever headline is showing.
    hlA.setAttribute('aria-hidden', blend >= 0.5 ? 'true' : 'false');
    hlB.setAttribute('aria-hidden', blend >= 0.5 ? 'false' : 'true');

    if (mkA) { mkA.style.opacity = blend < 0.5 ? 1 : 0.4; mkB.style.opacity = blend < 0.5 ? 0.4 : 1; }
    stats.style.opacity = end;
    hint.style.opacity = p < 0.04 ? 1 : 0;
    bar.style.transform = 'scaleX(' + p + ')';
  }

  // Only redraw once per screen refresh, however fast scroll events arrive.
  function onScroll() {
    if (!ticking) { ticking = true; requestAnimationFrame(render); }
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  render();

  if (!ctx) return;

  // Load one frame, decoded before it is used so drawing never stalls.
  function loadFrame(seq, n) {
    var file = seq.name + pad(n) + '.webp';
    var img = new Image();
    img.decoding = 'async';
    img.src = base + file;
    var ready = img.decode ? img.decode() : new Promise(function (resolve, reject) {
      img.onload = resolve; img.onerror = reject;
    });
    return ready.then(function () {
      seq.imgs[n] = img;
      onScroll();
    }, function () {
      console.warn('[hero] could not load frame ' + file + '; showing the nearest frame instead');
    });
  }

  // The first frame straight away; the rest only once the page itself has
  // loaded, so they don't slow down its text, fonts and styles. Order: every
  // 8th frame first (so the whole scroll works early, a little steppy), then
  // the frames in between.
  loadFrame(FLOW, FLOW.first);
  var coarse = [], fine = [];
  [FLOW, GEM].forEach(function (seq) {
    for (var n = seq.first; n <= seq.last; n++) {
      if (seq === FLOW && n === FLOW.first) continue;   // already loading
      var isCoarse = (n - seq.first) % 8 === 0 || n === seq.last;
      (isCoarse ? coarse : fine).push([seq, n]);
    }
  });
  var queue = coarse.concat(fine);
  var started = false;
  function startLoading() {
    if (started) return;
    started = true;
    var PARALLEL = 6;
    function next() {
      var job = queue.shift();
      if (job) loadFrame(job[0], job[1]).then(next);
    }
    for (var i = 0; i < PARALLEL; i++) next();
  }
  if (document.readyState === 'complete') startLoading();
  else window.addEventListener('load', startLoading, { once: true });
  // Don't wait for the page if the visitor is already scrolling, or if one
  // slow file holds up the page's load event.
  window.addEventListener('scroll', startLoading, { passive: true, once: true });
  setTimeout(startLoading, 8000);
})();
