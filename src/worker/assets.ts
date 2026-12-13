// /app.js — the only first-party script. No innerHTML anywhere: everything is written with textContent.
export const APP_JS = `(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };

  /* ---- live activity feed: server-rendered first, refreshed here ---- */
  function renderTurns(d) {
    var ol = $('turns'); if (!ol || !d || !Array.isArray(d.turns)) return;
    ol.textContent = '';
    if (!d.turns.length) {
      var e = document.createElement('li'); e.className = 'empty';
      e.textContent = 'No live conversations yet. This list only ever shows real activity.'; ol.appendChild(e);
    }
    d.turns.forEach(function (t) {
      var li = document.createElement('li'); li.className = t.side === 'parent' ? 'p' : 's';
      var who = document.createElement('strong'); who.textContent = t.side === 'parent' ? 'Parent: ' : 'Service: ';
      li.appendChild(who); li.appendChild(document.createTextNode(t.text));
      var tm = document.createElement('time'); tm.dateTime = t.at; tm.textContent = ' ' + new Date(t.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      li.appendChild(tm); ol.appendChild(li);
    });
    var st = $('turns-stats');
    if (st && d.stats && d.stats.replies > 0) st.textContent = 'Median reply time across the last ' + d.stats.replies + ' replies: ' + (d.stats.median_reply_ms / 1000).toFixed(1) + ' s.';
  }
  function refresh() {
    fetch('/api/turns', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(renderTurns).catch(function () {});
  }
  if ($('turns')) { setInterval(refresh, 10000); }

  /* ---- web test of the real readiness core ---- */
  var log = $('wt-log'), form = $('wt-form'); if (!log || !form) return;
  var state = null, busy = false;
  function bubble(text, me) {
    var b = document.createElement('div'); b.className = 'b ' + (me ? 'me' : 'them'); b.textContent = text; log.appendChild(b);
    b.scrollIntoView({ block: 'nearest' });
  }
  function status(t) { $('wt-status').textContent = t || ''; }
  function setBusy(v) { busy = v; $('wt-send').disabled = v; $('wt-photo').disabled = v; }
  var ERR = { daily_limit: 'The daily limit for the web test has been reached. Texting has no such limit.', busy: 'Busy right now. Try again in a few seconds.', timeout: 'That took too long. Please try again.', too_large: 'That photo is too large.', bad_image: 'That file could not be read as a photo.', disabled: 'The web test is switched off right now.', unavailable: 'The reader is unavailable right now.', forbidden_origin: 'Please use this page directly.' };
  function post(payload) {
    setBusy(true); status('Working…');
    payload.state = state;
    return fetch('/api/brain', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) {
        if (!x.ok) { bubble(ERR[x.j && x.j.error] || 'Something went wrong. Please try again.', false); return; }
        state = x.j.state;
        x.j.replies.forEach(function (r) { bubble(r.text, false); });
        status('Replied in ' + (x.j.ms / 1000).toFixed(1) + ' s' + (x.j.lookup && x.j.lookup !== 'none' ? ' (included an online check)' : '') + '.');
      })
      .catch(function () { bubble('Could not reach the server. Please try again.', false); })
      .then(function () { setBusy(false); if (status && !$('wt-status').textContent) status(''); });
  }
  form.addEventListener('submit', function (ev) {
    ev.preventDefault(); if (busy) return;
    var t = $('wt-text').value.trim(); if (!t) return;
    $('wt-text').value = ''; bubble(t, true); post({ text: t });
  });
  document.querySelectorAll('[data-cmd]').forEach(function (b) {
    b.addEventListener('click', function () { if (busy) return; var c = b.getAttribute('data-cmd'); bubble(c, true); post({ text: c }); });
  });
  function shrink(file) {
    return new Promise(function (res, rej) {
      var img = new Image(), url = URL.createObjectURL(file);
      img.onload = function () {
        var k = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        c.toBlob(function (b) { var fr = new FileReader(); fr.onload = function () { res(String(fr.result).split(',')[1]); }; fr.onerror = rej; fr.readAsDataURL(b); }, 'image/jpeg', 0.85);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('decode')); };
      img.src = url;
    });
  }
  $('wt-photo').addEventListener('change', function () {
    var f = this.files && this.files[0]; this.value = ''; if (!f || busy) return;
    bubble('[photo of a gift box]', true); setBusy(true); status('Preparing the photo…');
    shrink(f).then(function (b64) { setBusy(false); return post({ image: { mime: 'image/jpeg', b64: b64 } }); })
      .catch(function () { setBusy(false); bubble('That file could not be read as a photo. Try a JPEG or PNG.', false); status(''); });
  });
  $('wt-reset').addEventListener('click', function () { state = null; log.textContent = ''; status('Started over. Nothing was stored.'); });
})();
`;
