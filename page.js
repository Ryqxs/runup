// RunUp's page: works out the device before the game starts, fetches the art made for it, and hands over on the first tap.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var front = $('front'), bar = $('bar'), word = $('word'), canvas = $('game');
  var q = new URLSearchParams(location.search), local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  var say = function (t) { if (word.textContent !== t) word.textContent = t; };
  var trouble = function (t) { front.className = 'trouble'; say(t); };

  // ---- the device
  var ua = navigator.userAgent, points = navigator.maxTouchPoints || 0;
  var phone = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && points > 1);   // iPads say they are Macs
  if (q.get('device')) phone = q.get('device') === 'phone';
  var host = window.RunUpHost = { phone: phone, touch: phone || points > 0, started: false, ready: ready, art: '' };

  // ---- sound: browsers keep it off until the first tap, and it should stop when the page is hidden
  var contexts = [];
  ['AudioContext', 'webkitAudioContext'].forEach(function (n) {
    var Real = window[n];
    if (!Real) return;
    window[n] = new Proxy(Real, { construct: function (T, a) { var c = new T(...a); contexts.push(c); return c; } });
  });
  function wake() { contexts.forEach(function (c) { if (c.state !== 'running' && c.state !== 'closed') c.resume().catch(function () {}); }); }
  ['pointerdown', 'pointerup', 'touchend', 'keydown'].forEach(function (e) { window.addEventListener(e, function () { if (host.started) wake(); }, true); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) contexts.forEach(function (c) { if (c.state === 'running') c.suspend().catch(function () {}); });
    else if (host.started) wake();
  });
  ['contextmenu', 'gesturestart', 'dblclick', 'selectstart'].forEach(function (e) { document.addEventListener(e, function (x) { x.preventDefault(); }); });

  // ---- the tap to play
  var up = false;
  function ready() { up = true; bar.style.width = '100%'; front.className = 'ready'; say(host.phone ? 'Tap to play' : 'Click to play'); }
  function play() {
    if (!up || host.started) return;
    host.started = true;
    wake();
    var d = document.documentElement;
    if (/Android/i.test(ua) && d.requestFullscreen) d.requestFullscreen({ navigationUI: 'hide' }).catch(function () {});
    front.classList.add('gone');
    setTimeout(function () { front.remove(); }, 400);
    canvas.focus();
  }
  front.addEventListener('click', play);
  window.addEventListener('keydown', function (e) { if (up && !host.started && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); play(); } });

  // ---- the download
  var gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return trouble('RunUp needs WebGL 2. Update this browser, or turn on hardware acceleration in its settings.');
  if (!window.DecompressionStream) return trouble('This browser is too old for RunUp. Update it and open this page again.');
  var astc = !!gl.getExtension('WEBGL_compressed_texture_astc'), bc = !!gl.getExtension('EXT_texture_compression_bptc');
  host.art = q.get('art') || (astc && (phone || !bc) ? 'phone' : 'pc');
  var lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();

  var total = 1, got = 0, STORE = 'runup-files';
  function progress() { var p = Math.min(1, got / total); bar.style.width = (p * 90) + '%'; say(p < 1 ? 'Loading ' + Math.floor(p * 100) + '%' : 'Starting'); }

  async function part(name, store) {
    var hit = store && await store.match(name);
    if (hit) { var b = await hit.blob(); got += b.size; progress(); return b; }
    for (var go = 0; ; go++) {
      var mine = 0;
      try {
        var r = await fetch(name);
        if (!r.ok) throw new Error(r.status + ' ' + name);
        var reader = r.body.getReader(), bits = [];
        for (;;) { var s = await reader.read(); if (s.done) break; bits.push(s.value); mine += s.value.length; got += s.value.length; progress(); }
        var blob = new Blob(bits);
        if (store) store.put(name, new Response(blob)).catch(function () {});   // a full or private browser simply downloads again next time
        return blob;
      } catch (e) {
        got -= mine;
        if (go >= 3) throw e;
        await new Promise(function (f) { setTimeout(f, 800 * (go + 1)); });
      }
    }
  }

  async function file(f, type, store) {
    var parts = [], next = 0;
    async function worker() { while (next < f.parts.length) { var i = next++; parts[i] = await part(f.parts[i], store); } }
    await Promise.all([worker(), worker(), worker()]);
    var stream = new Blob(parts).stream().pipeThrough(new DecompressionStream('gzip'));
    return URL.createObjectURL(await new Response(stream, { headers: { 'Content-Type': type } }).blob());
  }

  async function start() {
    var list = await (await fetch('files.json', { cache: 'no-cache' })).json();
    var set = list[host.art];
    if (!set) throw new Error('no ' + host.art + ' files');
    total = set.bytes;
    var store = null;
    try { store = await caches.open(STORE); } catch (e) { }
    if (store) {   // files from older versions go
      var keep = new Set([].concat(set.data.parts, set.wasm.parts, set.framework.parts).map(function (n) { return new URL(n, location.href).href; }));
      (await store.keys()).forEach(function (r) { if (!keep.has(r.url)) store.delete(r); });
    }
    var urls = await Promise.all([file(set.data, 'application/octet-stream', store), file(set.wasm, 'application/wasm', store), file(set.framework, 'text/javascript', store)]);
    say('Starting');
    await new Promise(function (ok, bad) { var s = document.createElement('script'); s.src = set.loader; s.onload = ok; s.onerror = function () { bad(new Error('loader')); }; document.body.appendChild(s); });
    var config = {
      dataUrl: urls[0], codeUrl: urls[1], frameworkUrl: urls[2], streamingAssetsUrl: 'StreamingAssets',
      companyName: 'RunUp', productName: 'RunUp', productVersion: list.version,
      matchWebGLToCanvasSize: true, devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2),
      arguments: local && q.get('args') ? q.get('args').split(' ') : [],
      showBanner: function (m, t) { console[t === 'error' ? 'error' : 'warn'](m); }
    };
    window.game = await createUnityInstance(canvas, config, function (p) { bar.style.width = (90 + p * 10) + '%'; });
    urls.forEach(function (u) { URL.revokeObjectURL(u); });
  }

  canvas.addEventListener('webglcontextlost', function () { document.body.appendChild(front); up = false; trouble('The browser stopped the game to free memory. Reload the page to play again.'); });
  start().catch(function (e) { console.error(e); trouble(navigator.onLine === false ? 'You are offline. Connect and reload the page.' : 'RunUp could not load. Reload the page to try again.'); });
})();
