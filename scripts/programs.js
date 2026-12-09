/* =========================================================
   AMSA Programs page
   1. Stats count up when the page loads
   2. The drawing animation loops every 18 seconds (and Replay restarts it)
   3. Grade filter for the programme cards
   The header, its phone menu and the footer come from scripts/components.js.
   ========================================================= */
(function () {
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- 1. Count-up stats ---------- */
  var counters = document.querySelectorAll('[data-count]');
  if (!reduceMotion && counters.length) {
    var start = null;
    var DURATION = 1600;
    function tick(now) {
      if (start === null) start = now;
      var t = Math.min(1, (now - start) / DURATION);
      var eased = 1 - Math.pow(1 - t, 3);          // fast at first, slowing down at the end
      counters.forEach(function (el) {
        el.textContent = Math.round(Number(el.getAttribute('data-count')) * eased);
      });
      if (t < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  /* ---------- 2. Drawing animation loop ----------
     The CSS animations run while the "go" class is on #pg-draw.
     Taking the class off and putting it back restarts every animation. */
  var draw = document.getElementById('pg-draw');
  var replay = document.getElementById('pg-replay');
  var timers = [];
  var CYCLE = 18000;     // one full run, in milliseconds
  var FADE_AT = 17000;   // when the finished logo starts fading out

  function clearTimers() { timers.forEach(clearTimeout); timers = []; }

  function startCycle() {
    clearTimers();
    draw.classList.remove('go');
    void draw.getBoundingClientRect();              // makes the browser notice the class was removed
    draw.classList.add('go');
    draw.classList.remove('fade');
    timers.push(setTimeout(function () { draw.classList.add('fade'); }, FADE_AT));
    timers.push(setTimeout(startCycle, CYCLE));
  }

  if (draw && !reduceMotion) {
    startCycle();
    replay && replay.addEventListener('click', startCycle);

    // Pause the loop while the tab is hidden, and start fresh when the visitor comes back.
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) clearTimers(); else startCycle();
    });
  }

  /* ---------- 3. Grade filter ---------- */
  var tabs = document.querySelectorAll('.pg-tab');
  var groups = document.querySelectorAll('.pg-group');
  tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      var filter = tab.getAttribute('data-filter');
      tabs.forEach(function (t) {
        var on = t === tab;
        t.classList.toggle('pg-on', on);
        t.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      groups.forEach(function (g) {
        g.hidden = !(filter === 'all' || g.getAttribute('data-group') === filter);
      });
    });
  });
})();
