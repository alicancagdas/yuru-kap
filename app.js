// Screen, map and GPS. The rules live in core.js.
import { Land, Tracker, metres, pack, unpack, level, newId } from './core.js';
import { TEXT } from './text.js';

const $ = id => document.getElementById(id), KEY = 'yurukap.v1', FALLBACK = [28.9742, 41.0256];
const store = {
  get() { try { return localStorage.getItem(KEY); } catch { return null; } },
  set(v) { try { localStorage.setItem(KEY, v); return true; } catch { return false; } },
};
const raw = store.get(), saved = unpack(raw) || {};
let lang = saved.lang || (navigator.language || 'tr').slice(0, 2);
if (!TEXT[lang]) lang = 'en';
const id = saved.id || newId(); // no account: this browser is the player
const t = (k, v) => TEXT[lang][k].replace('%s', v);
const num = (n, d = 0) => n.toLocaleString(lang, { maximumFractionDigits: d, minimumFractionDigits: d });
const m2 = a => a < 1e6 ? num(Math.round(a)) + ' m²' : num(a / 1e6, 2) + ' km²';

let real = new Tracker(Land.load(saved.runs || [])), game = real; // game is the walk on screen: real or trial
let mode = 'intro', pos = saved.pos || null, follow = true, watch = null, lock = null;
let began = 0, spent = 0, gained = 0, status = '', dirty = false, demoT = 0, route = [];

const map = new maplibregl.Map({ container: 'map', style: 'https://tiles.openfreemap.org/styles/liberty', center: pos || FALLBACK, zoom: 16.4, pitch: 45, attributionControl: { compact: true } });
const icon = document.createElement('div');
icon.className = 'me';
icon.innerHTML = '<i></i><svg viewBox="0 0 46 46"><circle cx="23" cy="23" r="17" fill="#ffd447" stroke="#fff" stroke-width="5"/><circle cx="17.5" cy="21" r="2.6" fill="#22304a"/><circle cx="28.5" cy="21" r="2.6" fill="#22304a"/><path d="M17 28q6 5 12 0" fill="none" stroke="#22304a" stroke-width="2.6" stroke-linecap="round"/></svg>';
const marker = new maplibregl.Marker({ element: icon });

const shape = (type, coordinates) => ({ type: 'Feature', properties: {}, geometry: { type, coordinates } });
let ready = false, mapSeen = false;
map.on('load', () => {
  const paint = (id, prop, v) => map.getLayer(id) && map.setPaintProperty(id, prop, v);
  paint('background', 'background-color', '#eef3e6'); paint('water', 'fill-color', '#86d0f5');
  paint('park', 'fill-color', '#b4e39c'); paint('landcover_grass', 'fill-color', '#b4e39c'); paint('landcover_wood', 'fill-color', '#97d488');
  paint('building-3d', 'fill-extrusion-color', '#f6ead8');
  const under = map.getLayer('building-3d') ? 'building-3d' : undefined;
  map.addSource('land', { type: 'geojson', data: shape('MultiPolygon', []) });
  map.addSource('trail', { type: 'geojson', data: shape('LineString', []) });
  map.addLayer({ id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': '#ff4d5e', 'fill-opacity': .48 } }, under);
  map.addLayer({ id: 'edge2', type: 'line', source: 'land', paint: { 'line-color': '#fff', 'line-width': 8 } }, under);
  map.addLayer({ id: 'edge', type: 'line', source: 'land', paint: { 'line-color': '#e0273d', 'line-width': 4 } }, under);
  map.addLayer({ id: 'trail', type: 'line', source: 'trail', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffd447', 'line-width': 6 } }, under);
  ready = true; draw();
});
map.on('data', () => { mapSeen = true; });
setTimeout(() => { if (!mapSeen) say('nomap'); }, 9000);
map.on('dragstart', () => { follow = false; });
map.on('click', e => { if (mode === 'demo') { route = [[e.lngLat.lng, e.lngLat.lat]]; follow = true; } });

function draw() {
  if (!ready) return;
  map.getSource('land').setData(shape('MultiPolygon', game.land.rings().map(r => [r])));
  map.getSource('trail').setData(shape('LineString', game.path.slice(-60).map(p => p.p)));
}
function place(p) {
  pos = p; marker.setLngLat(p).addTo(map);
  if (follow) map.easeTo({ center: p, duration: mode === 'demo' ? 160 : 700, easing: x => x });
}
function say(k) { status = k; $('msg').innerHTML = ''; if (k) { const p = document.createElement('p'); p.textContent = t(k); $('msg').append(p); } }

function hud() {
  const a = game.land.area, l = level(a), s = mode === 'demo' ? demoT : spent + (mode === 'walk' ? (Date.now() - began) / 1000 : 0);
  $('area').textContent = m2(a); $('who').textContent = t('player', id.slice(0, 4).toUpperCase()); $('lvlN').textContent = t('level', l.n); $('lvlNext').textContent = t('next', m2(l.next));
  $('bar').firstChild.style.width = l.part * 100 + '%';
  $('sDist').textContent = game.dist < 1000 ? num(game.dist) + ' m' : num(game.dist / 1000, 2) + ' km';
  $('sTime').textContent = Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  $('sGain').textContent = '+' + m2(gained);
  $('go').textContent = t(mode === 'walk' ? 'stop' : mode === 'demo' ? 'leave' : real.path.length ? 'resume' : 'begin');
  $('go').classList.toggle('on', mode === 'walk' || mode === 'demo');
}
function words() {
  document.documentElement.lang = lang; document.title = t('name'); $('lang').value = lang;
  for (const e of document.querySelectorAll('[data-t]')) e.textContent = t(e.dataset.t);
  $('gear').ariaLabel = t('menu'); $('find').ariaLabel = t('center');
  if (status) say(status);
  hud();
}
function save() {
  dirty = false;
  if (!store.set(pack({ id, lang, pos: mode === 'demo' ? saved.pos : pos, runs: real.land.save() }))) say('full');
}

/** Moves a fix onto the nearest mapped street or path when one is very close. */
function snap(p) {
  if (!ready) return p;
  let best = 10, hit = p;
  const kx = Math.cos(p[1] * Math.PI / 180);
  for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' })) {
    if (/rail|transit|ferry|motorway/.test(f.properties.class) || !/LineString/.test(f.geometry.type)) continue;
    const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const l of lines) for (let i = 1; i < l.length; i++) {
      const ax = (l[i - 1][0] - p[0]) * kx, ay = l[i - 1][1] - p[1], dx = (l[i][0] - l[i - 1][0]) * kx, dy = l[i][1] - l[i - 1][1];
      const u = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      const q = [p[0] + (ax + u * dx) / kx, p[1] + ay + u * dy], d = metres(p, q);
      if (d < best) { best = d; hit = q; }
    }
  }
  return hit;
}

function step(p, acc, time) {
  const r = game.fix({ lng: p[0], lat: p[1], acc, t: time });
  if (r.status !== 'weak') place(p);
  if (mode === 'walk') say(r.status === 'weak' || r.status === 'fast' ? r.status : '');
  if (r.gained > 0) {
    gained += r.gained; draw();
    if (game === real) dirty = true;
    if (r.filled > 300) {
      const e = $('pop'); e.textContent = '+' + m2(r.filled); e.classList.remove('go'); void e.offsetWidth; e.classList.add('go');
      navigator.vibrate?.([60, 40, 120]);
    }
  }
  hud();
}

async function awake() { try { lock = await navigator.wakeLock?.request('screen'); } catch { lock = null; } } // refused on low battery: the walk goes on
function walk() {
  if (!navigator.geolocation) { show('idle'); return say('none'); }
  $('perm').hidden = true;
  if (game !== real) leave();
  real.last = null; // a pause never joins two places
  began = Date.now(); follow = true; show('walk'); say('wait'); awake();
  watch = navigator.geolocation.watchPosition(
    g => step(g.coords.accuracy <= 35 ? snap([g.coords.longitude, g.coords.latitude]) : [g.coords.longitude, g.coords.latitude], g.coords.accuracy, g.timestamp / 1000),
    e => { if (e.code === 1 || (e.code === 2 && !real.last)) { stop(); askLocation(); } else say('weak'); },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}
/** The browser asks only once. After a refusal this sheet shows how to turn location back on. */
function askLocation() {
  const ua = navigator.userAgent, app = /Instagram|FBAN|FBAV|musical_ly|TikTok|Line\//i.test(ua), android = /Android/i.test(ua);
  $('permHow').textContent = t(app ? 'howApp' : android ? 'howAndroid' : /iPhone|iPad/i.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1) ? 'howIos' : 'howDesk').replace(/ (?=\d\. )/g, '\n');
  $('permChrome').hidden = !(app && android);
  $('permChrome').href = `intent://${location.host}${location.pathname}#Intent;scheme=https;package=com.android.chrome;end`;
  $('permAsk').innerHTML = '';
  if ('HTMLGeolocationElement' in window && !app) { // newer Chrome: its own button can undo a refusal
    const g = document.createElement('geolocation'); g.setAttribute('accuracymode', 'precise');
    g.addEventListener('location', () => { if (g.position && mode !== 'walk') walk(); });
    $('permAsk').append(g);
  }
  $('perm').hidden = false; $('permRetry').focus();
}
navigator.permissions?.query({ name: 'geolocation' }).then(p => { p.onchange = () => { if (p.state === 'granted' && !$('perm').hidden) walk(); }; }, () => {}); // older Safari cannot tell; the button still works

function stop() {
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = null; if (mode === 'walk') spent += (Date.now() - began) / 1000;
  lock?.release(); lock = null; show('idle'); say(''); save();
}
function demo() {
  if (mode === 'walk') stop();
  const [x, y] = pos || FALLBACK, k = 1 / 111195, kx = k / Math.cos(y * Math.PI / 180), at = (e, n) => [x + e * kx, y + n * k];
  game = new Tracker(); gained = 0; spent = 0; follow = true; demoT = 0; show('demo'); draw(); say('demo');
  step([x, y], 5, 0);
  route = [at(110, 0), at(110, 85), at(0, 85), at(0, 0)];
}
function leave() { game = real; gained = 0; route = []; show('idle'); say(''); draw(); }
setInterval(() => { // the trial walker
  if (mode !== 'demo' || !route.length || !$('menu').hidden) return;
  const d = metres(pos, route[0]), k = Math.min(1, 7 / d);
  const p = d < .5 ? route[0] : [pos[0] + (route[0][0] - pos[0]) * k, pos[1] + (route[0][1] - pos[1]) * k];
  if (k === 1) route.shift();
  step(p, 5, demoT += 5);
}, 160);

function show(m) { mode = m; $('intro').hidden = m !== 'intro'; $('top').hidden = $('bottom').hidden = m === 'intro'; hud(); }

$('start').onclick = walk;
$('go').onclick = () => mode === 'walk' ? stop() : mode === 'demo' ? leave() : walk();
$('find').onclick = () => { follow = true; if (pos) map.easeTo({ center: pos, zoom: 16.8 }); };
let armed = 0;
const menu = open => { $('menu').hidden = !open; armed = 0; $('wipe').textContent = t('wipe'); if (open) $('back').focus(); };
$('permRetry').onclick = walk; $('permClose').onclick = () => { $('perm').hidden = true; };
$('gear').onclick = () => menu(true); $('back').onclick = () => menu(false);
$('menu').onclick = e => { if (e.target === $('menu')) menu(false); };
addEventListener('keydown', e => { if (e.key === 'Escape' && mode !== 'intro') menu($('menu').hidden); });
$('toDemo').onclick = () => { menu(false); demo(); };
$('wipe').onclick = () => {
  if (Date.now() - armed > 4000) { armed = Date.now(); $('wipe').textContent = t('sure'); return; }
  const walking = mode === 'walk'; if (walking) stop();
  real = new Tracker(); if (mode !== 'demo') { game = real; gained = 0; spent = 0; draw(); }
  save(); menu(false); hud();
};
$('lang').onchange = e => { lang = e.target.value; words(); save(); };
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (dirty) save(); } else if (mode === 'walk') awake(); });
addEventListener('pagehide', () => { if (dirty) save(); });
setInterval(() => { if (mode === 'walk') hud(); }, 1000);
setInterval(() => { if (dirty) save(); }, 5000);

words();
if (!saved.id) save();
if (raw && !saved.runs) say('broken');
if (pos) marker.setLngLat(pos).addTo(map);
