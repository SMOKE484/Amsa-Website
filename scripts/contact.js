/* =========================================================
   AMSA Contact page (pages/contact.html)
   1. The paper plane's flight path (off the right edge, back in from the left)
   2. The message form: checks each field, then sends
   The header and its phone menu are the shared ones (scripts/components.js).
   ========================================================= */
(function () {
  /* ---------- 1. Paper plane flight path ----------
     The plane sits in a layer as wide as the page. This builds a motion path from the envelope
     (measured on the page) that flies off the right edge, jumps to just past the left edge,
     loops, and dives back into the envelope. It is rebuilt whenever the screen size changes. */
  var page = document.getElementById('ct-page');
  var art = document.getElementById('ct-art');
  var plane = document.getElementById('ct-plane');

  function buildFlight() {
    if (!page || !art || !plane) return;
    var r = page.getBoundingClientRect(), a = art.getBoundingClientRect();
    var k = a.width / 600, W = r.width;               // the drawing is 600 units wide
    var sx = a.left - r.left + 145 * k, sy = a.top - r.top + 200 * k, ey = a.top - r.top + 262 * k;
    var lx = W < 700 ? W * 0.5 : W * 0.42, ly = sy - 40 * k;   // where the loop-de-loop happens
    var n = Math.round;
    var d = 'M' + n(sx) + ' ' + n(sy)
      + ' C' + n(sx + 50) + ' ' + n(sy - 160) + ' ' + n(sx + 210) + ' ' + n(sy - 170) + ' ' + n(sx + 260) + ' ' + n(sy - 70)
      + ' S' + n(W + 20) + ' ' + n(sy - 220) + ' ' + n(W + 140) + ' ' + n(sy - 230)          // off the right edge
      + ' M-140 ' + n(sy - 60)                                                              // back in from the left
      + ' C' + n(W * 0.12) + ' ' + n(sy - 110) + ' ' + n(lx - 160) + ' ' + n(ly + 60) + ' ' + n(lx) + ' ' + n(ly)
      + ' C' + n(lx + 110) + ' ' + n(ly - 50) + ' ' + n(lx + 70) + ' ' + n(ly - 200) + ' ' + n(lx - 10) + ' ' + n(ly - 180)
      + ' C' + n(lx - 90) + ' ' + n(ly - 160) + ' ' + n(lx - 70) + ' ' + n(ly - 20) + ' ' + n(lx + 40) + ' ' + n(ly + 10)
      + ' C' + n(lx + 140) + ' ' + n(ly + 40) + ' ' + n(sx - 30) + ' ' + n(ey - 120) + ' ' + n(sx) + ' ' + n(ey);   // into the envelope
    plane.style.offsetPath = "path('" + d + "')";
    plane.classList.add('fly');
  }
  var t = null;
  function scheduleFlight() { clearTimeout(t); t = setTimeout(buildFlight, 120); }
  window.addEventListener('resize', scheduleFlight);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(scheduleFlight);
  buildFlight();

  /* ---------- 2. Message form ----------
     data-endpoint on the form: a form service's address (e.g. Formspree). Empty: the visitor's
     email app opens with the message filled in, addressed to data-mailto. */
  var form = document.getElementById('ct-form');
  if (!form) return;
  var done = document.getElementById('ct-done');
  var doneText = document.getElementById('ct-done-text');
  var doneHelp = document.getElementById('ct-done-help');
  var doneMail = document.getElementById('ct-done-mail');
  var submit = document.getElementById('ct-submit');
  var sendError = document.getElementById('ct-send-error');
  var SUBMIT_LABEL = submit.innerHTML;
  var sending = false;

  // Opens the visitor's email app. A window property so the tests can stand in for it.
  window.amsaContactOpenMail = function (url) { window.location.href = url; };

  var rules = {
    name: function (v) { return v ? '' : 'Please enter your name.'; },
    email: function (v) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? '' : 'Please enter a valid email address.'; },
    subject: function (v) { return v ? '' : 'Please choose a topic.'; },
    message: function (v) { return v.length >= 10 ? '' : 'Please write a short message (at least 10 characters).'; }
  };
  function value(name) { return (form.elements[name].value || '').trim(); }
  function showError(name, msg) {
    var el = document.getElementById('err-' + name);
    el.textContent = msg;
    el.hidden = !msg;
    form.elements[name].setAttribute('aria-invalid', msg ? 'true' : 'false');
  }
  // Check a field again as soon as the visitor changes it, once it has been marked wrong.
  Object.keys(rules).forEach(function (name) {
    ['input', 'change'].forEach(function (type) {
      form.elements[name].addEventListener(type, function () {
        if (form.elements[name].getAttribute('aria-invalid') === 'true') showError(name, rules[name](value(name)));
      });
    });
  });

  function showDone(text, mailUrl) {
    doneText.textContent = text;
    doneHelp.hidden = !mailUrl;
    if (mailUrl) doneMail.href = mailUrl;
    form.hidden = true;
    done.hidden = false;
    done.setAttribute('tabindex', '-1');   // move focus to the thank-you message so screen readers announce it
    done.focus();
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (sending) return;                   // a double tap while a message is on its way
    sendError.hidden = true;
    var firstBad = null;
    Object.keys(rules).forEach(function (name) {
      var msg = rules[name](value(name));
      showError(name, msg);
      if (msg && !firstBad) firstBad = form.elements[name];
    });
    if (firstBad) { firstBad.focus(); return; }

    var first = value('name').split(' ')[0];
    var endpoint = form.getAttribute('data-endpoint');
    if (!endpoint) {
      // No form service set up: the message is only drafted in the visitor's email app, so say so.
      var body = value('message') + '\n\n' + value('name') + '\n' + value('email');
      var url = 'mailto:' + form.getAttribute('data-mailto')
        + '?subject=' + encodeURIComponent('[Website] ' + value('subject'))
        + '&body=' + encodeURIComponent(body);
      window.amsaContactOpenMail(url);
      showDone('Thank you, ' + first + '. Your email app should now be open with your message ready: press Send there, and we\'ll reply within 24 hours.', url);
      return;
    }
    // A form service is set up: post the message to it.
    sending = true;
    submit.disabled = true;
    submit.textContent = 'SENDING...';
    fetch(endpoint, { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('Send failed: HTTP ' + res.status);
        showDone('Thank you, ' + first + '. We\'ll reply to ' + value('email') + ' within 24 hours.', null);
      })
      .catch(function (err) {
        console.warn('[contact] message not sent', err && err.message);
        sendError.hidden = false;
      })
      .then(function () { sending = false; submit.disabled = false; submit.innerHTML = SUBMIT_LABEL; });
  });

  document.getElementById('ct-again').addEventListener('click', function () {
    form.reset();
    Object.keys(rules).forEach(function (name) { showError(name, ''); });
    done.hidden = true;
    form.hidden = false;
    form.elements.name.focus();
  });
})();
