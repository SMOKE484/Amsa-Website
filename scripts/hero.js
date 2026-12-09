/* =========================================================
   AMSA scroll hero (version 4A)
   Scrolling through the hero section moves two videos
   forward frame by frame:
     Act 1 (0% to 42% of the scroll):  Flow video, 0s to 2.8s (the liquid spikes)
     Blend (40% to 50%):                Gemini video fades in over it
     Act 2 (45% to 92%):                Gemini video, 3.0s to the end (chevrons form, colour fills in)
     Hold  (92% to 100%):               finished logo stays on screen
   The header and phone menu above it are the shared site header
   (scripts/components.js).
   ========================================================= */
(function () {
  var hero = document.getElementById('amsa-hero');
  if (!hero) return;

  var flow = document.getElementById('amsa-flow');
  var gem = document.getElementById('amsa-gem');
  var hlA = document.getElementById('amsa-hl-a');
  var hlB = document.getElementById('amsa-hl-b');
  var mkA = document.getElementById('amsa-mk-a');
  var mkB = document.getElementById('amsa-mk-b');
  var stats = document.getElementById('amsa-stats');
  var hint = document.getElementById('amsa-hint');
  var bar = document.getElementById('amsa-progress');

  var GEM_START = 3.0;   // second in the Gemini video where the black chevrons start forming
  var FLOW_END = 2.8;    // second in the Flow video where we hand over to Gemini

  function clamp(x) { return Math.max(0, Math.min(1, x)); }

  // Start the Gemini video at the moment where it takes over.
  function setGemStart() { gem.currentTime = GEM_START; }
  if (gem.readyState >= 1) setGemStart(); else gem.addEventListener('loadedmetadata', setGemStart, { once: true });

  // How far through the hero section the visitor has scrolled, from 0 to 1.
  function progress() {
    var rect = hero.getBoundingClientRect();
    var scrollable = rect.height - window.innerHeight;
    return scrollable > 0 ? clamp(-rect.top / scrollable) : 0;
  }

  var ticking = false;
  function render() {
    ticking = false;
    var p = progress();
    var blend = clamp((p - 0.40) / 0.10);   // 0 = only Flow, 1 = only Gemini
    var end = clamp((p - 0.85) / 0.08);     // stats fade in near the end

    // Move each video to the moment that matches the scroll position.
    if (flow.duration) {
      flow.currentTime = p <= 0.42 ? (p / 0.42) * FLOW_END : FLOW_END + clamp((p - 0.42) / 0.08) * 0.25;
    }
    if (gem.duration) {
      gem.currentTime = GEM_START + clamp((p - 0.45) / 0.47) * (gem.duration - GEM_START - 0.05);
    }

    gem.style.opacity = blend;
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
  flow.addEventListener('loadedmetadata', onScroll);
  gem.addEventListener('loadedmetadata', onScroll);
  render();

  // Phones (iOS Safari especially) only show video frames once the video has
  // played. Playing and pausing it once makes scrubbing work; render() then
  // moves it back to the frame that matches the scroll position.
  var primed = false;
  function primeVideo(v) {
    v.muted = true;
    var pr = v.play();
    if (pr && pr.then) {
      pr.then(function () { v.pause(); onScroll(); }).catch(function () {
        // e.g. iPhone Low Power Mode refuses to play; the hero still shows the
        // frames the browser has, so this is only worth a note.
        console.warn('[hero] could not prime ' + v.id + ' for scrubbing');
      });
    }
  }
  function prime() {
    if (primed) return;
    primed = true;
    [flow, gem].forEach(primeVideo);
  }
  window.addEventListener('touchstart', prime, { passive: true, once: true });
  window.addEventListener('pointerdown', prime, { once: true });

  // Scrubbing needs every frame on the device. Streamed, a video only has the
  // piece around each seek, and iPhones (every iPhone browser uses Safari's
  // engine) fetch very little ahead, so a scroll outran the download and the
  // end of the animation (the finished logo) never showed (BUG-28). Download
  // each video in full once and play it from memory. Until then, and if the
  // download fails, it keeps streaming the file as before.
  function loadFully(v) {
    var src = v.getAttribute('src');
    if (!window.fetch || !window.URL || !URL.createObjectURL) return;
    fetch(src).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.blob();
    }).then(function (blob) {
      v.src = URL.createObjectURL(blob);   // loadedmetadata -> onScroll puts it back on the right frame
      if (primed) primeVideo(v);           // the new source needs priming again on iPhone
    }).catch(function (err) {
      console.warn('[hero] could not download ' + src + ' in full, streaming it instead: ' + err.message);
    });
  }
  loadFully(flow);
  loadFully(gem);

})();
