import * as THREE from 'three';
import { setupShop } from './shop.js';
import { TOOL_COUNT, CATS, itemAt, getItem, pageTools, PAGE_SIZE } from './tools.js';
import { loadLook, saveLook, loadName, saveName, sanitizeName, drawCharacter, defaultLook, fillCreator, clampLook } from './character.js';
import { connectPark, deviceId, fetchRoster, fetchStats, postVisit } from './net.js';
import { inviteLink, roomFromUrl, roomName, rosterOk } from './social.js';
import { mountToolShop } from './toolshop.js';
import { mountRewards } from './rewards.js';
import {
  ensureOps, accrueTickets, accrueVisitorCoins, grantXp, addStat, XP_PLACE, XP_VISITOR, parkRating, recordScore,
  noteGiftCredit, applyOwner, enterReferral, encodePark, decodePark, parkUrl, codeFromUrl,
  likePark,   countSession, countPurchase as countPurchaseStat, eventState, dayKey, weekKey, noteWeekly,
} from './liveops.js';
import {
  applyI18n, canRemind as remindReady, markReminded, billionaireChoice, weeklyTheme, SHARE_TAG, CACHE_VERSION,
} from './platform.js';
import { clonePieces, autoTidy, movePieces, rotatePieces, pickupPieces, insideBox, snapAxis, orientedFp, starterSpeakers } from './tidy.js';

// ---------- settings (same as the Roblox Config) ----------
const CFG = { plotSize: 96, grid: 4, maxPieces: 150, startCoins: 100, coinsPerTick: 5, visitorBonus: 3, tickSeconds: 10 };
const PLOT = { x: 0, z: 124 };
const C = { Pink: 0xff8cc8, HotPink: 0xff3caa, Purple: 0x9646dc, Lilac: 0xd7b4f5, Cream: 0xfff0e6, White: 0xffffff, Black: 0x281932, Coffee: 0x784b32 };
const TRACKS = [
  { name: 'Coffee Break', file: 'tracks/coffee-break.mp3' },
  { name: 'Sweet Juices Cotton Candy', file: 'tracks/sweet-juices-cotton-candy.mp3' },
  { name: 'Drip Drip Drip (Country)', file: 'tracks/drip-drip-drip-country.mp3' },
  { name: "I'm Weak", file: 'tracks/im-weak.mp3' },
  { name: 'Knee Deep Mashup', file: 'tracks/knee-deep-mashup.mp3' },
];
const OUTFITS = [
  { name: 'Pink Latte', top: 0xff8cc8, bottom: 0x9646dc, extra: 'Bow' },
  { name: 'Purple Mocha', top: 0x9646dc, bottom: 0xff3caa, extra: 'Headphones' },
  { name: 'Cotton Candy', top: 0xffc8e6, bottom: 0xbea0ff, extra: 'Crown' },
  { name: 'Barista', top: 0xfff0e6, bottom: 0x784b32, extra: 'Cup' },
];
const SAVE_KEY = 'coffeebreakParkBuilder_v1';

// ---------- state ----------
let loaded = null;
try { loaded = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch (e) {}
let state = { coins: CFG.startCoins, unlocked: {}, pieces: [], track: 0, outfit: 0, musicOn: true };
if (loaded && typeof loaded === 'object') state = Object.assign(state, loaded);
if (!Array.isArray(state.pieces)) state.pieces = [];
if (!state.unlocked || typeof state.unlocked !== 'object') state.unlocked = {};
if (!loaded || typeof loaded.musicOn !== 'boolean') state.musicOn = Number(loaded && loaded.track) !== -1;
if (!Number.isInteger(state.track) || state.track < 0 || state.track >= TRACKS.length) state.track = 0;
ensureOps(state);
accrueTickets(state.ops, state.pieces, getItem, Date.now());
const idleCoins = accrueVisitorCoins(state.ops, state.pieces, getItem, Date.now());
if (idleCoins) state.coins += idleCoins;
function save() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) {} }
const isUnlocked = id => { const it = getItem(id); return !!it && (it.cost <= 0 || !!state.unlocked[id]); };
let visiting = false;
let deferredInstall = null;
let motionOn = true;

// ---------- renderer ----------
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
if (isTouch) document.body.classList.add('touch');
const renderer = new THREE.WebGLRenderer({ antialias: !isTouch, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = !isTouch;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xffc8e6);
scene.fog = new THREE.Fog(0xffc8e6, 140, 320);
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.5, 600);
scene.add(new THREE.HemisphereLight(0xffffff, 0xb080d0, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 1.4);
sun.position.set(60, 120, 40);
sun.castShadow = !isTouch;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -120, right: 120, top: 120, bottom: -120, far: 400 });
scene.add(sun);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

const loader = new THREE.TextureLoader();
const tex = url => { const t = loader.load(url); t.colorSpace = THREE.SRGBColorSpace; return t; };
const logoTex = tex('assets/logo.png');
const girlTex = [1, 2, 3, 4, 5].map(i => tex(`assets/girl-${i}.png`));
const matCache = {};
function mat(color, neon) {
  const k = color + (neon ? 'n' : '');
  if (!matCache[k]) matCache[k] = new THREE.MeshStandardMaterial({ color, roughness: 0.55, emissive: neon ? color : 0, emissiveIntensity: neon ? 0.8 : 0 });
  return matCache[k];
}
function textTex(text, bg) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, 512, 128);
  g.fillStyle = '#fff'; g.font = 'bold 64px Trebuchet MS, Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 68, 490);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const geoBox = new THREE.BoxGeometry(1, 1, 1);
function box(parent, sx, sy, sz, x, y, z, color, neon) {
  const m = new THREE.Mesh(geoBox, typeof color === 'object' ? color : mat(color, neon));
  m.scale.set(sx, sy, sz); m.position.set(x, y, z); m.castShadow = m.receiveShadow = !isTouch;
  parent.add(m); return m;
}
function cyl(parent, r, h, x, y, z, color, neon, seg = 20) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), mat(color, neon));
  m.position.set(x, y, z); m.castShadow = !isTouch; parent.add(m); return m;
}
function ball(parent, r, x, y, z, color, neon) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshStandardMaterial({ color, emissive: neon ? color : 0, emissiveIntensity: 0.9 }));
  m.position.set(x, y, z); parent.add(m); return m;
}
function between(parent, a, b, w, h, color, neon) {
  const len = Math.max(0.05, a.distanceTo(b));
  const m = box(parent, w, h, len, 0, 0, 0, color, neon);
  m.position.copy(a).add(b).multiplyScalar(0.5); m.lookAt(b.clone().add(parent.position.clone().multiplyScalar(0))); m.lookAt(b);
  return m;
}
function picPanel(parent, w, h, x, y, z, texture) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: texture, transparent: true }));
  m.position.set(x, y, z); m.rotation.y = Math.PI; parent.add(m); return m; // faces -Z (front)
}

// ---------- animated things registry ----------
const anim = { pulse: [], cycle: [], tiles: [], spins: [], coasters: [], uprights: [] };
function unregister(group) {
  for (const k in anim) anim[k] = anim[k].filter(o => { let p = o.obj || o; while (p) { if (p === group) return false; p = p.parent; } return true; });
}

// ---------- piece builders (front faces -Z) ----------
const coasterPoint = t => { const a = t * Math.PI * 2; return new THREE.Vector3(Math.cos(a) * 15, 5 + Math.sin(a * 2) * 3, Math.sin(a) * 8); };
function rails(g, a, b) {
  const dir = b.clone().sub(a).normalize();
  const r = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize().multiplyScalar(1.5);
  between(g, a.clone().add(r), b.clone().add(r), 0.4, 0.4, C.HotPink, true);
  between(g, a.clone().sub(r), b.clone().sub(r), 0.4, 0.4, C.HotPink, true);
}
const B = {
  Speaker(g) {
    box(g, 4, 7, 4, 0, 3.5, 0, C.Black);
    const cone = cyl(g, 1.5, 0.4, 0, 4.6, -2.05, C.HotPink, true); cone.rotation.x = Math.PI / 2;
    const tw = cyl(g, 0.6, 0.4, 0, 1.8, -2.05, C.Purple, true); tw.rotation.x = Math.PI / 2;
    box(g, 4.2, 0.4, 4.2, 0, 7.2, 0, C.Pink);
    anim.pulse.push(cone, tw);
  },
  Lights(g) {
    box(g, 0.6, 10, 0.6, 0, 5, 0, C.White);
    anim.cycle.push(ball(g, 1, 0, 10.8, 0, C.HotPink, true));
  },
  Stage(g) {
    box(g, 16, 2, 10, 0, 1, 0, C.Purple);
    box(g, 16, 0.4, 0.4, 0, 2, -5, C.HotPink, true);
    box(g, 16, 10, 1, 0, 7, 4.5, C.Lilac);
    picPanel(g, 9, 9, 0, 7, 3.95, logoTex);
    for (const x of [-7.5, 7.5]) { box(g, 1, 12, 1, x, 6, 4, C.Black); anim.cycle.push(ball(g, 0.8, x, 12.5, 3.5, C.Pink, true)); }
    box(g, 4, 1, 2, 0, 0.5, -6, C.Pink);
  },
  LogoSign(g) {
    box(g, 0.5, 4, 0.5, -3.5, 2, 0, C.White); box(g, 0.5, 4, 0.5, 3.5, 2, 0, C.White);
    box(g, 8, 4, 0.4, 0, 5.5, 0, C.Pink);
    picPanel(g, 4, 4, 0, 5.5, -0.22, logoTex);
  },
  Poster(g, v) {
    box(g, 0.5, 3, 0.5, 0, 1.5, 0.3, C.White);
    box(g, 5, 7, 0.4, 0, 6.5, 0, C.Lilac);
    picPanel(g, 4.6, 6.6, 0, 6.5, -0.22, girlTex[((v || 1) - 1) % 5]);
  },
  DanceFloor(g) {
    box(g, 12.4, 0.3, 12.4, 0, 0.15, 0, C.Black);
    let n = 0;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      const t = box(g, 2.8, 0.3, 2.8, (i - 1.5) * 3, 0.4, (j - 1.5) * 3, new THREE.MeshStandardMaterial({ color: C.Pink, emissive: C.Pink, emissiveIntensity: 0.7 }));
      t.userData.n = n++; anim.tiles.push(t);
    }
  },
  TrackStraight(g) {
    rails(g, new THREE.Vector3(0, 2, -6), new THREE.Vector3(0, 2, 6));
    for (let z = -5; z <= 5; z += 2) box(g, 3.6, 0.3, 0.6, 0, 1.7, z, C.Purple);
    for (const z of [-4, 4]) box(g, 0.6, 1.6, 0.6, 0, 0.8, z, C.White);
  },
  TrackRamp(g) {
    const a = new THREE.Vector3(0, 2, -6), b = new THREE.Vector3(0, 7, 6);
    rails(g, a, b);
    for (let k = 0; k < 6; k++) {
      const p = a.clone().lerp(b, (k + 0.5) / 6);
      const t = box(g, 3.6, 0.3, 0.6, p.x, p.y - 0.3, p.z, C.Purple); t.lookAt(b.x, b.y - 0.3, b.z);
      if (k % 2) box(g, 0.6, p.y - 0.3, 0.6, p.x, (p.y - 0.3) / 2, p.z, C.White);
    }
  },
  FoodStall(g) {
    box(g, 10, 3.5, 3, 0, 1.75, -1.5, C.Cream);
    for (const x of [-4.7, 4.7]) for (const z of [-2.7, 2.7]) box(g, 0.5, 7, 0.5, x, 3.5, z, C.White);
    for (let k = 0; k < 5; k++) box(g, 2, 0.4, 7, -4 + k * 2, 7.2, 0, k % 2 ? C.White : C.HotPink);
    box(g, 8, 1.6, 0.3, 0, 8.3, -3.2, C.Purple);
    picPanel(g, 8, 1.6, 0, 8.3, -3.36, textTex('COFFEEBREAK CAFE', '#9646dc'));
    cyl(g, 0.5, 1, -2, 4, -1.5, C.White); cyl(g, 0.45, 0.1, -2, 4.52, -1.5, C.Coffee);
    box(g, 1.4, 0.9, 1.4, 2, 3.95, -1.5, C.Pink);
  },
  ListeningEar(g) {
    box(g, 8, 0.8, 8, 0, 0.4, 0, C.Lilac);
    box(g, 6.4, 5, 4.4, 0, 3.3, 0.6, C.Pink);
    for (const x of [-3.5, 3.5]) for (const z of [-3.5, 3.5]) box(g, 0.45, 7.2, 0.45, x, 3.6, z, C.White);
    box(g, 8.2, 0.45, 8.2, 0, 7.3, 0, C.HotPink);
    box(g, 7.2, 1.5, 0.3, 0, 8.3, -3.9, C.Purple);
    picPanel(g, 7.2, 1.5, 0, 8.3, -4.06, textTex('THE LISTENING EAR', '#9646dc'));
    picPanel(g, 2.4, 2.4, 0, 5.4, -1.65, logoTex);
    const ear = new THREE.Group(); ear.position.set(0, 4.1, -2.2); g.add(ear);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.38, 12, 24), mat(C.HotPink, true));
    ring.rotation.y = 0.2; ear.add(ring);
    ball(ear, 0.55, 0.2, 0, 0.1, C.Pink, true);
    anim.pulse.push(ring);
    anim.cycle.push(ball(g, 0.45, -3.5, 7.7, -3.5, C.Pink, true));
    anim.cycle.push(ball(g, 0.45, 3.5, 7.7, -3.5, C.HotPink, true));
  },
  Slide(g) {
    box(g, 6, 0.5, 5, 0, 8, 5, C.Purple);
    for (const x of [-2.7, 2.7]) for (const z of [2.8, 7.2]) box(g, 0.5, 8, 0.5, x, 4, z, C.White);
    for (let y = 1; y <= 7; y++) box(g, 3, 0.3, 0.3, 0, y, 7.6, C.Pink);
    const top = new THREE.Vector3(0, 8, 2.5), bot = new THREE.Vector3(0, 0.6, -7.5);
    between(g, top, bot, 4, 0.4, C.HotPink);
    for (const s of [2, -2]) between(g, top.clone().add(new THREE.Vector3(s, 0.6, 0)), bot.clone().add(new THREE.Vector3(s, 0.6, 0)), 0.3, 1, C.Pink);
  },
  Swing(g) {
    for (const x of [-5, 5]) {
      between(g, new THREE.Vector3(x, 0, -2.5), new THREE.Vector3(x, 9, 0), 0.5, 0.5, C.Purple);
      between(g, new THREE.Vector3(x, 0, 2.5), new THREE.Vector3(x, 9, 0), 0.5, 0.5, C.Purple);
    }
    box(g, 10.6, 0.6, 0.6, 0, 9, 0, C.Pink);
    const piv = new THREE.Group(); piv.position.set(0, 9, 0); g.add(piv);
    for (const x of [-2.6, 2.6]) {
      box(piv, 0.15, 6.5, 0.15, x - 1, -3.25, 0, C.White); box(piv, 0.15, 6.5, 0.15, x + 1, -3.25, 0, C.White);
      box(piv, 2.6, 0.4, 1.4, x, -6.6, 0, C.HotPink);
    }
    anim.spins.push({ obj: piv, axis: 'x', speed: 1.6, mode: 'swing', amp: 0.6 });
  },
  Carousel(g) {
    cyl(g, 8, 1, 0, 0.5, 0, C.Purple, false, 32);
    const piv = new THREE.Group(); g.add(piv);
    box(piv, 1.2, 10, 1.2, 0, 6, 0, C.Pink);
    cyl(piv, 7, 0.4, 0, 1.2, 0, C.Lilac, false, 32);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(8, 3, 32), mat(C.HotPink)); roof.position.y = 12.5; piv.add(roof);
    anim.cycle.push(ball(piv, 1.25, 0, 14.4, 0, C.Pink, true));
    for (let k = 0; k < 6; k++) {
      const a = k / 6 * Math.PI * 2, x = Math.cos(a) * 5, z = Math.sin(a) * 5;
      cyl(piv, 0.15, 10, x, 6.4, z, C.White);
      const h = new THREE.Group(); h.position.set(x, 4, z); h.rotation.y = -a; piv.add(h);
      const col = k % 2 ? C.Pink : C.White;
      box(h, 1.2, 1.4, 3, 0, 0, 0, col); box(h, 1, 1.6, 1, 0, 1, -1.6, col);
      for (const lx of [-0.4, 0.4]) for (const lz of [-1.1, 1.1]) box(h, 0.25, 1.4, 0.25, lx, -1.2, lz, col);
      anim.spins.push({ obj: h, axis: 'bob', speed: 2, phase: k, base: 4 });
    }
    anim.spins.push({ obj: piv, axis: 'y', speed: 0.6, mode: 'spin' });
  },
  FerrisWheel(g) {
    const hubY = 14.5, R = 11;
    for (const z of [-2, 2]) {
      between(g, new THREE.Vector3(-6, 0, z * 1.5), new THREE.Vector3(0, hubY, z * 0.7), 0.8, 0.8, C.White);
      between(g, new THREE.Vector3(6, 0, z * 1.5), new THREE.Vector3(0, hubY, z * 0.7), 0.8, 0.8, C.White);
    }
    const piv = new THREE.Group(); piv.position.y = hubY; g.add(piv);
    const hub = cyl(piv, 1.2, 3, 0, 0, 0, C.HotPink, true); hub.rotation.x = Math.PI / 2;
    const N = 16, pts = [];
    for (let k = 0; k < N; k++) { const a = k / N * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * R, Math.sin(a) * R, 0)); }
    for (let k = 0; k < N; k++) {
      between(piv, pts[k], pts[(k + 1) % N], 0.6, 0.6, C.Pink, true);
      if (k % 2 === 0) {
        between(piv, new THREE.Vector3(), pts[k], 0.3, 0.3, C.White);
        const cabG = new THREE.Group(); cabG.position.copy(pts[k]); piv.add(cabG);
        box(cabG, 2.4, 2.4, 2.4, 0, -1.6, 0, k % 4 ? C.HotPink : C.Purple);
        box(cabG, 0.2, 1.4, 0.2, 0, -0.2, 0, C.White);
        anim.uprights.push({ obj: cabG, pivot: piv });
      }
    }
    anim.spins.push({ obj: piv, axis: 'z', speed: 0.25, mode: 'spin' });
  },
  CoasterLoop(g) {
    const N = 40;
    for (let k = 0; k < N; k++) {
      const a = coasterPoint(k / N), b = coasterPoint((k + 1) / N);
      rails(g, a, b);
      if (k % 2 === 0) { const t = box(g, 3.6, 0.3, 0.6, a.x, a.y - 0.3, a.z, C.Purple); t.lookAt(b.x, b.y - 0.3, b.z); }
      if (k % 4 === 0) box(g, 0.6, a.y - 0.3, 0.6, a.x, (a.y - 0.3) / 2, a.z, C.White);
    }
    for (let k = 0; k < 3; k++) {
      const cart = new THREE.Group(); g.add(cart);
      box(cart, 3, 1.6, 3.6, 0, 0, 0, k % 2 ? C.Purple : C.HotPink);
      box(cart, 2.4, 0.3, 0.3, 0, 1, -1.7, C.White);
      anim.coasters.push({ obj: cart, offset: -k * 0.035, speed: 0.07 });
    }
    box(g, 6, 2, 4, 15, 1, -4, C.Lilac);
  },
  Path(g) { box(g, 8, 0.2, 8, 0, 0.1, 0, C.Lilac); },
  Tree(g) { box(g, 1.4, 6, 1.4, 0, 3, 0, C.Coffee); ball(g, 3.2, 0, 8, 0, 0x4aa86a); ball(g, 2.2, 1.4, 7.2, 0.6, 0x68c07e); },
  Bush(g) { ball(g, 2, 0, 1.6, 0, 0x4aa86a); ball(g, 1.4, 1.3, 0.4, 0.4, 0x68c07e); },
  Flower(g) { box(g, 0.25, 2, 0.25, 0, 1, 0, 0x4aa86a); ball(g, 0.7, 0, 2.3, 0, C.HotPink, true); },
  Planter(g) { box(g, 3, 1.2, 3, 0, 0.6, 0, C.Coffee); ball(g, 1.2, 0, 2, 0, 0x4aa86a); },
  Fence(g) { for (const x of [-3.5, -1.2, 1.2, 3.5]) box(g, 0.3, 2.4, 0.3, x, 1.2, 0, C.White); box(g, 8, 0.25, 0.25, 0, 1.6, 0, C.Pink); box(g, 8, 0.25, 0.25, 0, 0.8, 0, C.Pink); },
  Gate(g) { B.Fence(g); box(g, 0.3, 3, 0.3, -1.6, 1.5, 0, C.White); box(g, 0.3, 3, 0.3, 1.6, 1.5, 0, C.White); box(g, 3.4, 0.3, 0.3, 0, 3, 0, C.HotPink); },
  Pond(g) { cyl(g, 6, 0.3, 0, 0.15, 0, 0x5bb0d4, false, 24); cyl(g, 4.5, 0.2, 0, 0.28, 0, 0x7ec8ff, true, 24); },
  Fountain(g) { cyl(g, 4, 0.6, 0, 0.3, 0, C.Lilac, false, 24); cyl(g, 0.6, 3, 0, 2, 0, C.White); ball(g, 0.8, 0, 3.8, 0, 0x7ec8ff, true); cyl(g, 2, 0.3, 0, 1.2, 0, 0x7ec8ff, true, 16); },
  Hill(g) { const m = new THREE.Mesh(new THREE.ConeGeometry(7, 4, 8), mat(0xb8e6a8)); m.position.y = 2; g.add(m); },
  Platform(g) { box(g, 12, 1.2, 8, 0, 0.6, 0, C.Cream); box(g, 12.4, 0.2, 8.4, 0, 1.25, 0, C.Pink); },
  Arch(g) { box(g, 1, 8, 1, -5, 4, 0, C.Purple); box(g, 1, 8, 1, 5, 4, 0, C.Purple); box(g, 12, 1.2, 1.2, 0, 8.4, 0, C.HotPink); },
  Rock(g) { box(g, 4, 2.2, 3.2, 0, 1.1, 0, 0x9a8a9a); box(g, 2.4, 1.6, 2, 1.2, 1.8, 0.4, 0x7a6a7a); },
  Bench(g) { box(g, 6, 0.3, 1.6, 0, 1.2, 0, C.Coffee); box(g, 6, 1.4, 0.3, 0, 2, 0.7, C.Coffee); box(g, 0.3, 1.2, 1.6, -2.6, 0.6, 0, C.White); box(g, 0.3, 1.2, 1.6, 2.6, 0.6, 0, C.White); },
  Balloon(g) { ball(g, 1.1, -0.8, 4.2, 0, C.HotPink, true); ball(g, 1.1, 0.8, 4.4, 0, C.Purple, true); ball(g, 1, 0, 5.2, 0.4, C.Pink, true); box(g, 0.08, 3, 0.08, 0, 2, 0, C.White); },
  Flag(g) { box(g, 0.25, 8, 0.25, 0, 4, 0, C.White); box(g, 3.2, 2, 0.1, 1.7, 6.5, 0, C.HotPink); },
  Statue(g) { cyl(g, 1.6, 0.6, 0, 0.3, 0, C.Lilac); box(g, 1.4, 2.4, 0.8, 0, 1.8, 0, C.Cream); box(g, 1.1, 1.1, 1.1, 0, 3.6, 0, C.Cream); },
};
const STRUCTURE = new Set([C.White, C.Black, 0x281932, C.Coffee]);
function tintGroup(g, item) {
  if (!item || !item.tint) return;
  const hex = item.colorHex, style = item.variant;
  g.traverse(o => {
    if (!o.isMesh || !o.material || !o.material.color) return;
    const prev = o.material.color.getHex();
    const m = o.material.clone();
    if (!STRUCTURE.has(prev)) {
      const target = new THREE.Color(hex);
      if (style === 'Pastel') m.color.copy(target).lerp(new THREE.Color(0xffffff), 0.35);
      else if (style === 'Neon' || style === 'Glow') { m.color.copy(target); m.emissive = target.clone(); m.emissiveIntensity = style === 'Glow' ? 0.85 : 0.5; }
      else if (style === 'Striped') { const odd = Math.abs(Math.round((o.position.x + o.position.z) * 2)) % 2; m.color.copy(odd ? target : target.clone().lerp(new THREE.Color(0xffffff), 0.4)); }
      else m.color.lerp(target, 0.8);
    }
    o.material = m;
  });
  if (item.scale && item.scale !== 1) g.scale.setScalar(item.scale);
}
function buildPiece(id, variant) {
  const item = getItem(id);
  const visual = (item && item.visual) || id;
  const g = new THREE.Group();
  if (B[visual]) B[visual](g, variant);
  if (item) tintGroup(g, item);
  g.userData.id = id; return g;
}

// ---------- world: ground, plaza, plot ----------
const ground = new THREE.Mesh(new THREE.PlaneGeometry(800, 800), new THREE.MeshStandardMaterial({ color: 0xb8e6a8 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
const plaza = new THREE.Mesh(new THREE.CircleGeometry(40, 64), new THREE.MeshStandardMaterial({ color: C.Pink }));
plaza.rotation.x = -Math.PI / 2; plaza.position.y = 0.05; plaza.receiveShadow = true; scene.add(plaza);
const ring = new THREE.Mesh(new THREE.RingGeometry(40, 43, 64), new THREE.MeshStandardMaterial({ color: C.Purple }));
ring.rotation.x = -Math.PI / 2; ring.position.y = 0.06; scene.add(ring);
for (let i = 0; i < 16; i++) { // checker tiles
  const a = i / 16 * Math.PI * 2;
  const t = new THREE.Mesh(new THREE.CircleGeometry(4, 24), new THREE.MeshStandardMaterial({ color: i % 2 ? C.Lilac : C.HotPink }));
  t.rotation.x = -Math.PI / 2; t.position.set(Math.cos(a) * 30, 0.08, Math.sin(a) * 30); scene.add(t);
}
// logo cube
const logoCube = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), new THREE.MeshStandardMaterial({ map: logoTex, color: 0xffffff }));
logoCube.position.set(0, 11, 0); logoCube.castShadow = true; scene.add(logoCube);
cyl(scene, 6, 4, 0, 2, 0, C.Purple, false, 32);
box(scene, 1, 4, 1, 0, 5, 0, C.White);
// 5 character posters
for (let i = 0; i < 5; i++) {
  const a = i / 5 * Math.PI * 2 + 0.94, g = buildPiece('Poster', i + 1);
  g.scale.setScalar(1.6); g.position.set(Math.cos(a) * 34, 0, Math.sin(a) * 34);
  g.rotation.y = Math.atan2(Math.cos(a), Math.sin(a)); // face centre
  scene.add(g);
}
// 10 party lights. Speakers are normal pieces, seeded below.
for (let i = 0; i < 10; i++) {
  const a = i / 10 * Math.PI * 2;
  const l = buildPiece('Lights'); l.position.set(Math.cos(a) * 22, 0, Math.sin(a) * 22); scene.add(l);
}
const sign = new THREE.Mesh(new THREE.PlaneGeometry(24, 6), new THREE.MeshBasicMaterial({ map: textTex('COFFEEBREAK PARK', '#ff3caa') }));
sign.position.set(0, 24, 0); scene.add(sign);
// path and plot
const path = new THREE.Mesh(new THREE.PlaneGeometry(10, PLOT.z - 48 - 40), new THREE.MeshStandardMaterial({ color: C.Lilac }));
path.rotation.x = -Math.PI / 2; path.position.set(0, 0.04, (40 + PLOT.z - 48) / 2); scene.add(path);
const plotMesh = new THREE.Mesh(new THREE.PlaneGeometry(CFG.plotSize, CFG.plotSize), new THREE.MeshStandardMaterial({ color: 0xffe0f0 }));
plotMesh.rotation.x = -Math.PI / 2; plotMesh.position.set(PLOT.x, 0.05, PLOT.z); plotMesh.receiveShadow = true; scene.add(plotMesh);
const gridHelper = new THREE.GridHelper(CFG.plotSize, CFG.plotSize / CFG.grid, C.HotPink, C.Lilac);
gridHelper.position.set(PLOT.x, 0.07, PLOT.z); gridHelper.visible = false; scene.add(gridHelper);
const h = CFG.plotSize / 2;
const insidePlot = p => Math.abs(p.x - PLOT.x) < h && Math.abs(p.z - PLOT.z) < h;
for (const [x, z, w, d] of [[0, -h, CFG.plotSize, 1], [0, h, CFG.plotSize, 1], [-h, 0, 1, CFG.plotSize], [h, 0, 1, CFG.plotSize]]) {
  if (z === -h) { box(scene, (w - 12) / 2, 1, d, PLOT.x - w / 4 - 3, 0.5, PLOT.z + z, C.Purple); box(scene, (w - 12) / 2, 1, d, PLOT.x + w / 4 + 3, 0.5, PLOT.z + z, C.Purple); }
  else box(scene, w, 1, d, PLOT.x + x, 0.5, PLOT.z + z, C.Purple);
}
const plotSign = new THREE.Mesh(new THREE.PlaneGeometry(16, 4), new THREE.MeshBasicMaterial({ map: textTex('MY PARK', '#9646dc') }));
plotSign.position.set(PLOT.x, 16, PLOT.z - h); plotSign.rotation.y = Math.PI; scene.add(plotSign);
box(scene, 0.6, 14, 0.6, PLOT.x - 7.5, 7, PLOT.z - h, C.White); box(scene, 0.6, 14, 0.6, PLOT.x + 7.5, 7, PLOT.z - h, C.White);
// decorative clouds and trees
for (let i = 0; i < 30; i++) {
  const a = Math.random() * Math.PI * 2, r = 200 + Math.random() * 60;
  const t = new THREE.Group(); t.position.set(Math.cos(a) * r, 0, Math.sin(a) * r); scene.add(t);
  box(t, 2, 8, 2, 0, 4, 0, C.Coffee); box(t, 8, 8, 8, 0, 11, 0, i % 2 ? 0xffb0d8 : 0xd7b4f5);
}

// ---------- placed pieces ----------
const placed = []; // {data, group}
const PARK_HALF = 160;
if (!state.speakersReady) {
  starterSpeakers(PLOT.x, PLOT.z).forEach((p) => state.pieces.push(p));
  state.speakersReady = true;
  save();
}
function footprint(id, r) { const f = (getItem(id) || { fp: [4, 4] }).fp; return r % 2 ? [f[1], f[0]] : [f[0], f[1]]; }
function addPlaced(d) {
  const g = buildPiece(d.id, d.v);
  g.position.set(PLOT.x + d.x, 0, PLOT.z + d.z); g.rotation.y = -d.r * Math.PI / 2;
  scene.add(g); placed.push({ data: d, group: g });
}
state.pieces.filter(d => getItem(d.id)).forEach(addPlaced);

// ---------- avatar ----------
function makeAvatar(top, bottom, extra, skin = 0xffd9b8) {
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  const parts = {};
  parts.torso = box(body, 2, 2, 1, 0, 3, 0, top);
  parts.head = box(body, 1.25, 1.25, 1.25, 0, 4.65, 0, skin);
  const face = new THREE.Group(); face.position.set(0, 4.75, -0.63); body.add(face);
  box(face, 0.2, 0.25, 0.02, -0.28, 0, 0, 0x222222); box(face, 0.2, 0.25, 0.02, 0.28, 0, 0, 0x222222);
  box(face, 0.5, 0.08, 0.02, 0, -0.35, 0, C.HotPink);
  box(body, 1.35, 0.35, 1.35, 0, 5.35, 0.05, C.Coffee); // hair
  const mkLimb = (x, y, color) => { const p = new THREE.Group(); p.position.set(x, y, 0); body.add(p); box(p, 1, 2, 1, 0, -1, 0, color); return p; };
  parts.la = mkLimb(-1.5, 4, top); parts.ra = mkLimb(1.5, 4, top);
  parts.ll = mkLimb(-0.5, 2, bottom); parts.rl = mkLimb(0.5, 2, bottom);
  parts.extra = new THREE.Group(); body.add(parts.extra);
  root.userData = { parts, body };
  setExtra(root, extra);
  return root;
}
function setExtra(av, extra) {
  const e = av.userData.parts.extra; while (e.children.length) e.remove(e.children[0]);
  if (extra === 'Bow') { box(e, 0.7, 0.6, 0.3, -0.45, 5.6, 0, C.HotPink); box(e, 0.7, 0.6, 0.3, 0.45, 5.6, 0, C.HotPink); box(e, 0.3, 0.3, 0.35, 0, 5.6, 0, C.Pink); }
  if (extra === 'Headphones') { box(e, 0.3, 0.8, 0.8, -0.75, 4.65, 0, C.HotPink); box(e, 0.3, 0.8, 0.8, 0.75, 4.65, 0, C.HotPink); box(e, 1.8, 0.2, 0.3, 0, 5.6, 0, C.Black); }
  if (extra === 'Crown') { box(e, 1.2, 0.35, 1.2, 0, 5.7, 0, 0xffd34d); for (const x of [-0.45, 0, 0.45]) box(e, 0.25, 0.4, 0.25, x, 6.05, -0.5, 0xffd34d); }
  if (extra === 'Cup') { const c = cyl(e, 0.3, 0.6, 1.5, 1.8, -0.4, C.White); c.parent.remove(c); av.userData.parts.ra.add(c); c.position.set(0, -2.1, -0.3); e.userData.cup = c; }
}
function setOutfit(av, o) {
  const p = av.userData.parts;
  for (const k of ['torso', 'la', 'ra']) { const m = k === 'torso' ? p[k] : p[k].children[0]; m.material = mat(o.top); }
  for (const k of ['ll', 'rl']) p[k].children[0].material = mat(o.bottom);
  // remove old cup if any
  p.ra.children.slice(1).forEach(c => p.ra.remove(c));
  setExtra(av, o.extra);
}

function makeCharNode(look, name) {
  const canvas = document.createElement('canvas');
  canvas.width = 320; canvas.height = 640;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sm = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: true, alphaTest: 0.12 });
  const sprite = new THREE.Sprite(sm);
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: textTex(name || 'Player', '#9646dc'), transparent: true, depthTest: true }));
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.8, 16), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.03;
  const root = new THREE.Group();
  root.add(sprite); root.add(tag); root.add(shadow);
  function applyScale(l) {
    const hm = [0.88, 1, 1.1][(l && l.h) || 1];
    sprite.scale.set(3.2, 6.4 * hm, 1);
    sprite.position.y = 3.2 * hm;
    tag.scale.set(4, 1, 1);
    tag.position.y = 6.5 * hm;
  }
  applyScale(look);
  let curLook = look, curAnim = 'idle';
  function redraw(anim, time, speed, flip) {
    curAnim = anim || 'idle';
    drawCharacter(ctx, curLook, curAnim, time, speed, flip);
    tex.needsUpdate = true;
  }
  redraw('idle', 0, 0, false);
  root.userData.char = {
    redraw,
    setLook(l) { curLook = clampLook(l); applyScale(curLook); redraw(curAnim, 0, 0, false); },
    setName(n) {
      const old = tag.material.map;
      tag.material.map = textTex(n || 'Player', '#9646dc');
      tag.material.needsUpdate = true;
      if (old && old !== tag.material.map) old.dispose();
    },
    _last: -1, _anim: 'idle',
  };
  return root;
}
function shouldFlip(obj) {
  const fx = -Math.sin(obj.rotation.y), fz = -Math.cos(obj.rotation.y);
  return fx * Math.cos(camYaw) - fz * Math.sin(camYaw) < 0;
}
function tickChar(root, speed, time, airborne) {
  const u = root.userData.char;
  if (!u) return;
  const anim = airborne ? 'jump' : (speed > 1 ? 'walk' : 'idle');
  const flip = shouldFlip(root);
  if (u._anim === anim && u._flip === flip && anim !== 'walk') {
    if (time - (u._last || 0) < 0.45) return;
  } else if (time - (u._last || 0) < 0.09 && u._anim === anim && u._flip === flip) return;
  u._last = time; u._anim = anim; u._flip = flip;
  u.redraw(anim, time, speed, flip);
}

let playerLook = loadLook();
let playerName = loadName() || 'Player';
const player = makeCharNode(playerLook, playerName);
player.position.set(0, 0, 46); player.rotation.y = 0;
scene.add(player);

const peers = new Map();
function upsertPeer(m) {
  if (!m || !m.id || (net && m.id === net.id)) return;
  let p = peers.get(m.id);
  if (!p) {
    const root = makeCharNode(m.look || defaultLook(), m.name || 'Player');
    scene.add(root);
    p = { root, tx: m.x || 0, ty: m.y || 0, tz: m.z || 0, tr: m.r || 0, a: m.a || 'idle' };
    peers.set(m.id, p);
    root.position.set(p.tx, p.ty, p.tz);
    root.rotation.y = p.tr;
  } else {
    if (m.look) p.root.userData.char.setLook(m.look);
    if (m.name) p.root.userData.char.setName(m.name);
  }
  if (m.x != null) { p.tx = m.x; p.ty = m.y || 0; p.tz = m.z; p.tr = m.r || 0; p.a = m.a || p.a; }
}
function disposeRoot(root) {
  root.traverse(obj => {
    if (obj.geometry && obj.geometry !== geoBox) obj.geometry.dispose();
    const mats = obj.material ? (Array.isArray(obj.material) ? obj.material : [obj.material]) : [];
    mats.forEach(m => { if (m.map) m.map.dispose(); m.dispose(); });
  });
}
function removePeer(id) {
  const p = peers.get(id);
  if (!p) return;
  scene.remove(p.root);
  disposeRoot(p.root);
  peers.delete(id);
}
function clearPeers() {
  for (const id of [...peers.keys()]) removePeer(id);
}
function stepPeers(dt, time) {
  for (const p of peers.values()) {
    p.root.position.x += (p.tx - p.root.position.x) * Math.min(1, dt * 12);
    p.root.position.y += (p.ty - p.root.position.y) * Math.min(1, dt * 12);
    p.root.position.z += (p.tz - p.root.position.z) * Math.min(1, dt * 12);
    p.root.rotation.y = p.tr;
    tickChar(p.root, p.a === 'walk' ? 8 : 0, time, p.a === 'jump');
  }
}

// ---------- audio ----------
let audio = null, analyser = null, actx = null, level = 0, fdata = null;
function trackIndex(i) {
  i = i | 0;
  if (i < 0 || i >= TRACKS.length) return 0;
  return i;
}
function ensureAudio() {
  if (audio) return;
  audio = new Audio();
  audio.loop = true;
  audio.preload = 'auto';
  audio.playsInline = true;
  audio.setAttribute('playsinline', '');
  audio.id = 'park-audio';
  audio.style.display = 'none';
  document.body.appendChild(audio);
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    actx = new Ctx();
    const src = actx.createMediaElementSource(audio);
    analyser = actx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    analyser.connect(actx.destination);
    fdata = new Uint8Array(analyser.frequencyBinCount);
  } catch (e) {
    actx = null;
    analyser = null;
    fdata = null;
  }
}
function paintMusicToggle() {
  const on = state.musicOn !== false;
  const label = on ? 'Music: on' : 'Music: off';
  for (const id of ['bMusicToggle', 'bMusicPanelToggle']) {
    const btn = $(id);
    if (!btn) continue;
    btn.textContent = label;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}
function playTrack(i) {
  i = trackIndex(i);
  state.track = i;
  state.musicOn = true;
  if (window.__sunoPlayer && typeof window.__sunoPlayer.pauseForGame === 'function') window.__sunoPlayer.pauseForGame();
  save();
  paintMusicToggle();
  try {
    ensureAudio();
    if (actx && actx.state === 'suspended') actx.resume();
    const url = new URL(TRACKS[i].file, window.location.href).href;
    const same = audio.src === url;
    if (!same) audio.src = url;
    const show = () => {
      const now = $('now');
      if (!now) return;
      now.style.display = '';
      now.textContent = 'Playing ' + TRACKS[i].name;
    };
    if (same && !audio.paused) { show(); return; }
    const pending = audio.play();
    if (pending && pending.then) pending.then(show).catch(() => {});
    else show();
  } catch (e) {}
}
function playUrl(url, name) {
  state.musicOn = true;
  save();
  paintMusicToggle();
  try {
    ensureAudio();
    if (actx && actx.state === 'suspended') actx.resume();
    audio.src = new URL(url, window.location.href).href;
    const show = () => {
      const now = $('now');
      if (!now) return;
      now.style.display = '';
      now.textContent = 'Playing ' + name;
    };
    const pending = audio.play();
    if (pending && pending.then) pending.then(show).catch(() => {});
    else show();
  } catch (e) {}
}
function stopMusic() {
  state.musicOn = false;
  if (audio) audio.pause();
  const now = $('now');
  if (now) now.style.display = 'none';
  save();
  paintMusicToggle();
}
function toggleMusic() {
  if (state.musicOn === false) playTrack(trackIndex(state.track));
  else stopMusic();
}
function onMusicGesture(e) {
  if (state.musicOn === false) return;
  const t = e && e.target;
  if (t && t.closest && t.closest('[data-music-toggle], #music')) return;
  if (audio && audio.src && !audio.paused) {
    if (actx && actx.state === 'suspended') actx.resume();
    return;
  }
  playTrack(trackIndex(state.track));
}

// ---------- UI ----------
const $ = id => document.getElementById(id);
let toastT;
function toast(s) { const m = $('msg'); m.textContent = s; m.style.opacity = 1; clearTimeout(toastT); toastT = setTimeout(() => m.style.opacity = 0, 2200); }
function updateCoins() {
  $('coins').textContent = state.coins + ' coins';
  const tickets = $('tickets');
  if (tickets) tickets.textContent = (state.ops.tickets || 0) + ' tickets';
  const vip = $('vipFlag');
  if (vip) vip.hidden = !state.ops.vip;
}
function paintBanner() {
  const el = $('eventBanner');
  if (!el) return;
  const status = eventState(new Date());
  if (status.phase === 'after') { el.hidden = true; return; }
  el.hidden = false;
  el.textContent = status.phase === 'before'
    ? 'Christmas 2026 starts in ' + status.days + ' days'
    : 'Christmas 2026 is on. ' + status.days + ' days left.';
}
function applyMotion() {
  motionOn = !state.ops.reduceMotion && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.body.classList.toggle('reduce-motion', !motionOn);
}
function openMoney(coins) {
  const panel = $('money');
  if (!panel) return;
  closePanels();
  panel.classList.add('show');
  const trigger = $('bMoney');
  if (trigger) trigger.setAttribute('aria-expanded', 'true');
  if (coins) {
    const pack = panel.querySelector('.pack[data-coins="' + coins + '"]');
    if (pack) pack.click();
  }
}
updateCoins();

function openListeningEar() {
  const panel = $('listeningEar');
  if (!panel) return;
  closePanels();
  panel.classList.add('show');
}
function closePanels() {
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('show'));
  for (const id of ['bMoney', 'bMoneyFoot']) {
    const b = $(id);
    if (b) b.setAttribute('aria-expanded', 'false');
  }
}
let buildMode = false, selected = null, ghost = null, rot = 0, variant = 1;
let tidyMode = 'off', selection = [], removeIndex = -1;
const undoStack = [], redoStack = [];
let moveDrag = null, boxDrag = null;
const ghostPos = new THREE.Vector3(PLOT.x, 0, PLOT.z);
let toolsCat = 'all', toolsQuery = '', toolsPage = 0;
function renderPieces() {
  const el = $('pieces');
  el.innerHTML = '';
  const h = document.createElement('h3'); h.textContent = 'Build'; el.appendChild(h);
  const tabs = document.createElement('div'); tabs.className = 'tabs';
  CATS.filter(c => c.id !== 'packs').forEach(c => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tab' + (toolsCat === c.id ? ' sel' : ''); b.textContent = c.name;
    b.onclick = () => { toolsCat = c.id; toolsPage = 0; renderPieces(); };
    tabs.appendChild(b);
  });
  el.appendChild(tabs);
  const search = document.createElement('input');
  search.type = 'search'; search.id = 'toolSearch'; search.placeholder = 'Search tools'; search.value = toolsQuery;
  search.setAttribute('aria-label', 'Search tools');
  search.autocomplete = 'off';
  search.addEventListener('input', () => { toolsQuery = search.value; toolsPage = 0; renderPiecesPage(); });
  el.appendChild(search);
  const meta = document.createElement('p'); meta.className = 'tools-meta'; meta.id = 'toolsMeta'; el.appendChild(meta);
  const grid = document.createElement('div'); grid.className = 'tools-grid'; grid.id = 'toolsGrid'; el.appendChild(grid);
  const pager = document.createElement('div'); pager.className = 'tools-page'; pager.id = 'toolsPage'; el.appendChild(pager);
  renderPiecesPage();
}
function buyOrSelect(p) {
  if (p.count) return toast('Theme packs are in the Tool Shop');
  if (!isUnlocked(p.id)) {
    if (p.cat === 'event' && eventState(new Date()).phase !== 'live') {
      return toast('Christmas tools open from 1 to 31 December 2026.');
    }
    if (state.coins < p.cost) {
      countPurchaseStat(state.ops);
      openMoney();
      return toast('You need more coins. The PayID panel is open.');
    }
    state.coins -= p.cost;
    unlock(p.id);
    state.ops.analytics.toolsBought += 1;
    addStat(state.ops, 'buy', 1);
    updateCoins();
    save();
    toast(p.name + ' unlocked');
  }
  selectPiece(p.id); closePanels();
}
function renderPiecesPage() {
  const grid = $('toolsGrid'), meta = $('toolsMeta'), pager = $('toolsPage');
  if (!grid) return;
  const { total, items } = pageTools(toolsCat, toolsQuery, toolsPage, PAGE_SIZE, {});
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (toolsPage >= pages) { toolsPage = pages - 1; return renderPiecesPage(); }
  meta.textContent = total.toLocaleString() + ' tools. Page ' + (toolsPage + 1) + ' of ' + pages;
  grid.innerHTML = '';
  items.forEach(p => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'piece' + (selected === p.id ? ' sel' : '');
    const status = isUnlocked(p.id) ? (p.cost ? 'Unlocked' : 'Free') : (p.cost + ' coins');
    b.innerHTML = p.name + '<small>' + status + '</small>';
    b.onclick = () => buyOrSelect(p);
    grid.appendChild(b);
  });
  pager.innerHTML = '';
  const prev = document.createElement('button'); prev.type = 'button'; prev.className = 'alt'; prev.textContent = 'Previous';
  prev.disabled = toolsPage <= 0; prev.onclick = () => { toolsPage -= 1; renderPiecesPage(); };
  const next = document.createElement('button'); next.type = 'button'; next.textContent = 'Next';
  next.disabled = toolsPage >= pages - 1; next.onclick = () => { toolsPage += 1; renderPiecesPage(); };
  pager.appendChild(prev); pager.appendChild(next);
}
function setMode() {
  const it = selected && getItem(selected);
  const label = tidyMode === 'move' ? 'Moving' : tidyMode === 'box' ? 'Box select' : tidyMode === 'remove' ? 'Removing' : (buildMode ? (it ? 'Building ' + it.name : 'Build mode') : 'Exploring');
  $('mode').textContent = label;
  gridHelper.visible = buildMode || tidyMode !== 'off';
}
function selectPiece(id) {
  selected = id; if (id === 'Poster') variant = variant % 5 + 1;
  if (ghost) { unregister(ghost); scene.remove(ghost); }
  ghost = buildPiece(id, variant);
  ghost.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.55; } });
  scene.add(ghost);
  if (!insidePlot(ghostPos)) ghostPos.set(PLOT.x, 0, PLOT.z);
  buildMode = true; setMode();
  if (!insidePlot(player.position)) goPark();
  placeGhostInFront();
}
function snapGhost() {
  if (!ghost) return;
  const [w, d] = footprint(selected, rot), g = CFG.grid;
  let x = Math.round((ghostPos.x - PLOT.x - (w / 2) % g) / g) * g + (w / 2) % g;
  let z = Math.round((ghostPos.z - PLOT.z - (d / 2) % g) / g) * g + (d / 2) % g;
  x = Math.max(-h + w / 2, Math.min(h - w / 2, x)); z = Math.max(-h + d / 2, Math.min(h - d / 2, z));
  ghost.userData.lx = x; ghost.userData.lz = z;
  ghost.position.set(PLOT.x + x, 0, PLOT.z + z); ghost.rotation.y = -rot * Math.PI / 2;
  const ok = !overlaps(selected, x, z, rot);
  ghost.traverse(o => { if (o.isMesh) o.material.emissive && o.material.emissive.setHex(ok ? o.material.color.getHex() & 0 : 0xff0000); });
}
function overlaps(id, x, z, r, ignore) {
  const [w, d] = footprint(id, r);
  return placed.some(p => { if (p === ignore) return false; const [w2, d2] = footprint(p.data.id, p.data.r); return Math.abs(p.data.x - x) * 2 < w + w2 - 0.01 && Math.abs(p.data.z - z) * 2 < d + d2 - 0.01; });
}
function placeGhostInFront() {
  const f = new THREE.Vector3(-Math.sin(player.rotation.y), 0, -Math.cos(player.rotation.y));
  ghostPos.copy(player.position).addScaledVector(f, 14); snapGhost();
}
function fpOf(id) { return (getItem(id) || { fp: [4, 4] }).fp; }
function pieceIndexAt(lx, lz) {
  for (let i = state.pieces.length - 1; i >= 0; i--) {
    const p = state.pieces[i];
    const [w, d] = orientedFp(fpOf(p.id), p.r);
    const reachW = Math.max(w, 6), reachD = Math.max(d, 6);
    if (Math.abs(p.x - lx) * 2 < reachW && Math.abs(p.z - lz) * 2 < reachD) return i;
  }
  return -1;
}
function remember() {
  undoStack.push(clonePieces(state.pieces));
  if (undoStack.length > 40) undoStack.shift();
  redoStack.length = 0;
}
function rebuild(next) {
  clearRendered();
  state.pieces = clonePieces(next);
  state.pieces.filter(d => getItem(d.id)).forEach(addPlaced);
  selection = selection.filter(i => i < state.pieces.length);
  highlight();
  save();
}
function commitPieces(next, message) {
  remember();
  rebuild(next);
  if (message) toast(message);
}
function highlight() {
  placed.forEach((p, i) => {
    const on = selection.includes(i);
    p.group.traverse(o => {
      if (!o.isMesh || !o.material || !o.material.emissive) return;
      if (o.userData.baseEmissive == null) o.userData.baseEmissive = o.material.emissive.getHex();
      o.material.emissive.setHex(on ? 0xffd24a : o.userData.baseEmissive);
    });
  });
}
function place() {
  if (visiting) return toast('Return to your park to build');
  if (!buildMode || !selected) return toast('Press Build and pick a piece first');
  if (!isUnlocked(selected)) return toast('Buy this tool in the Tool Shop');
  const x = ghost.userData.lx, z = ghost.userData.lz;
  if (placed.length >= CFG.maxPieces) return toast('Your park is full');
  if (overlaps(selected, x, z, rot)) return toast('Something is already there');
  remember();
  const d = { id: selected, x, z, r: rot, v: variant };
  state.pieces.push(d); addPlaced(d);
  const item = getItem(selected);
  grantXp(state.ops, XP_PLACE);
  addStat(state.ops, 'place', 1);
  if (item && item.cat === 'event') addStat(state.ops, 'xmas', 1);
  noteWeekly(state.ops, weekKey(new Date()), weeklyTheme(weekKey(new Date())), item);
  state.ops.rating = parkRating(state.pieces, getItem);
  save(); toast((item || { name: 'Item' }).name + ' placed');
  if (selected === 'Poster') selectPiece('Poster');
}
function hidePieceRemove() {
  removeIndex = -1;
  const button = $('pieceRemove');
  if (button) button.hidden = true;
}
function showPieceRemove(index) {
  const button = $('pieceRemove');
  const piece = state.pieces[index];
  if (!button || !piece) return;
  removeIndex = index;
  const point = new THREE.Vector3(PLOT.x + piece.x, 3, PLOT.z + piece.z);
  point.project(camera);
  const x = (point.x * 0.5 + 0.5) * innerWidth + 18;
  const y = (-point.y * 0.5 + 0.5) * innerHeight - 28;
  button.hidden = false;
  button.style.left = Math.max(8, Math.min(innerWidth - 150, x)) + 'px';
  button.style.top = Math.max(64, Math.min(innerHeight - 160, y)) + 'px';
}
function pickupAt(indexes) {
  if (visiting) return toast('Return to your park to build');
  hidePieceRemove();
  const list = indexes.filter(i => i >= 0 && i < state.pieces.length);
  if (!list.length) return toast('Tap a piece to pick it up');
  const name = (getItem(state.pieces[list[0]].id) || { name: 'Item' }).name;
  const next = pickupPieces(state.pieces, list);
  selection = [];
  commitPieces(next, list.length > 1 ? name + ' and ' + (list.length - 1) + ' more picked up' : name + ' picked up. It stays in your list.');
}
function del() {
  if (selection.length) return pickupAt(selection.slice());
  const ref = buildMode && ghost ? ghost.position : player.position;
  let best = -1, bd = 16;
  placed.forEach((p, i) => { const dd = p.group.position.distanceTo(ref); if (dd < bd) { bd = dd; best = i; } });
  if (best < 0) return toast('Stand next to a piece in your park to pick it up');
  pickupAt([best]);
}
function applyLayout(next, message) {
  if (!next) return toast('That spot is taken');
  commitPieces(next, message);
}
function moveSelection(dx, dz) {
  if (!selection.length) return toast('Tap a piece to move');
  applyLayout(movePieces(state.pieces, selection, dx, dz, fpOf, CFG.grid, PARK_HALF), 'Moved');
}
function rotateSelection() {
  if (!selection.length) { rot = (rot + 1) % 4; snapGhost(); return; }
  applyLayout(rotatePieces(state.pieces, selection, fpOf, CFG.grid, PARK_HALF), 'Rotated');
}
function undoLayout() {
  if (!undoStack.length) return toast('Nothing to undo');
  redoStack.push(clonePieces(state.pieces));
  const prev = undoStack.pop();
  selection = [];
  rebuild(prev);
  toast('Undone');
}
function redoLayout() {
  if (!redoStack.length) return toast('Nothing to redo');
  undoStack.push(clonePieces(state.pieces));
  const next = redoStack.pop();
  selection = [];
  rebuild(next);
  toast('Redone');
}
function runAutoTidy() {
  if (!state.pieces.length) return toast('The park is already empty');
  applyLayout(autoTidy(state.pieces, fpOf, CFG.grid, PARK_HALF), 'Park tidied');
}
function askClear() {
  const el = $('tidyConfirm');
  if (!el) return;
  el.classList.add('show');
}
function clearPark() {
  const el = $('tidyConfirm');
  if (el) el.classList.remove('show');
  if (!state.pieces.length) return toast('The park is already empty');
  selection = [];
  commitPieces([], 'Park cleared. Bought tools stay in your list.');
}
function groundPoint(clientX, clientY) {
  ray.setFromCamera(new THREE.Vector2(clientX / innerWidth * 2 - 1, -clientY / innerHeight * 2 + 1), camera);
  const hit = ray.intersectObjects([plotMesh, ground], false)[0];
  return hit ? hit.point : null;
}
function selectIndex(index, add) {
  if (index < 0) return;
  if (add && selection.includes(index)) selection = selection.filter(i => i !== index);
  else if (add) selection = selection.concat(index);
  else selection = [index];
  highlight();
}
function setTidy(mode) {
  tidyMode = tidyMode === mode ? 'off' : mode;
  if (tidyMode !== 'off') {
    buildMode = false;
    if (ghost) { unregister(ghost); scene.remove(ghost); ghost = null; }
  }
  setMode();
  const note = tidyMode === 'move' ? 'Tap a piece, then tap a new spot' : tidyMode === 'box' ? 'Drag a box around the pieces to move' : tidyMode === 'remove' ? 'Tap each piece to remove it' : 'Build mode';
  toast(note);
  const toggle = $('bRemoveMode');
  if (toggle) {
    const on = tidyMode === 'remove';
    toggle.classList.toggle('sel', on);
    toggle.setAttribute('aria-pressed', on ? 'true' : 'false');
    toggle.textContent = on ? 'Removing' : 'Remove mode';
  }
}
function goPark() { player.position.set(PLOT.x, 0, PLOT.z - h + 6); player.rotation.y = Math.PI; camYaw = Math.PI; vel.set(0, 0, 0); }
function done() { buildMode = false; selected = null; if (ghost) { unregister(ghost); scene.remove(ghost); ghost = null; } closePanels(); setMode(); }
function toggle(id, fill) { const el = $(id), was = el.classList.contains('show'); closePanels(); if (!was) { fill(); el.classList.add('show'); } }
$('bBuild').onclick = () => { tidyMode = 'off'; buildMode = true; setMode(); toggle('pieces', renderPieces); };
$('bRotate').onclick = () => rotateSelection();
$('bPlace').onclick = place;
$('bDelete').onclick = del;
if ($('bClearBuilds')) $('bClearBuilds').onclick = () => askClear();
if ($('bRemoveMode')) $('bRemoveMode').onclick = () => setTidy('remove');
if ($('pieceRemove')) $('pieceRemove').onclick = (ev) => { ev.stopPropagation(); if (removeIndex >= 0) pickupAt([removeIndex]); };
function renderTidy() {
  const el = $('tidy');
  el.innerHTML = '';
  const h = document.createElement('h3'); h.textContent = 'Tidy park'; el.appendChild(h);
  const note = document.createElement('p');
  note.className = 'note';
  note.textContent = 'Move, rotate, or pick up pieces. Bought tools stay in your list.';
  el.appendChild(note);
  const row = document.createElement('div');
  row.className = 'tools-grid';
  const add = (label, className, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    if (className) b.className = className;
    b.textContent = label;
    b.onclick = fn;
    row.appendChild(b);
  };
  add(tidyMode === 'move' ? 'Moving' : 'Move', tidyMode === 'move' ? 'sel' : '', () => { setTidy('move'); renderTidy(); });
  add('Rotate', 'alt', () => rotateSelection());
  add('Pick up', 'alt', () => del());
  add(tidyMode === 'box' ? 'Boxing' : 'Box select', tidyMode === 'box' ? 'sel' : '', () => { setTidy('box'); renderTidy(); });
  add('Undo', '', () => undoLayout());
  add('Redo', 'alt', () => redoLayout());
  add('Auto-tidy', '', () => runAutoTidy());
  add('Clear builds', 'alt', () => askClear());
  el.appendChild(row);
}
if ($('bTidy')) $('bTidy').onclick = () => toggle('tidy', renderTidy);
if ($('clearYes')) $('clearYes').onclick = () => clearPark();
if ($('clearNo')) $('clearNo').onclick = () => { const el = $('tidyConfirm'); if (el) el.classList.remove('show'); };
$('bMusic').onclick = () => toggle('music', () => {
  const el = $('music'); el.innerHTML = '<h3>Coffeebreak music</h3>';
  TRACKS.forEach((t, i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t.name; b.onclick = () => { playTrack(i); closePanels(); }; el.appendChild(b); });
  fetch('tracks/billionaire.mp3', { method: 'HEAD' }).then((res) => {
    const choice = billionaireChoice(!!(res && res.ok));
    if (choice.file) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Billionaire';
      b.onclick = () => { playUrl(choice.file, 'Billionaire'); closePanels(); };
      el.appendChild(b);
    } else {
      const a = document.createElement('a');
      a.href = choice.href;
      a.target = '_blank';
      a.rel = 'noopener';
      a.className = 'money-link';
      a.textContent = 'Billionaire on Apple Music';
      el.appendChild(a);
    }
  }).catch(() => {});
  const s = document.createElement('button');
  s.type = 'button'; s.className = 'alt'; s.id = 'bMusicPanelToggle'; s.dataset.musicToggle = '1';
  s.onclick = () => { toggleMusic(); };
  el.appendChild(s);
  paintMusicToggle();
});
$('bMusicToggle').onclick = () => toggleMusic();
paintMusicToggle();
addEventListener('pointerdown', onMusicGesture, true);
addEventListener('touchend', onMusicGesture, true);
$('bOutfit').onclick = () => toggle('look', () => {
  const el = $('look'); el.innerHTML = '<h3>Your look</h3>';
  const box = document.createElement('div'); box.id = 'lookEditor'; el.appendChild(box);
  const ed = fillCreator(box, { look: playerLook, onChange({ look }) { playerLook = look; saveLook(look); player.userData.char.setLook(look); if (net) net.updateLook(look, playerName); } });
});
$('bPark').onclick = () => { closePanels(); goPark(); toast('Welcome to your park'); };
function syncOwned() { state.ops.stats.owned = Object.keys(state.unlocked).length; }
function addCoins(n) { state.coins += n; updateCoins(); save(); }
function spendCoins(n) { state.coins = Math.max(0, state.coins - n); updateCoins(); save(); }
function unlock(id) { state.unlocked[id] = true; syncOwned(); }
function clearRendered() {
  for (const p of placed) { unregister(p.group); scene.remove(p.group); }
  placed.length = 0;
}
function beginVisit(pieces) {
  visiting = true;
  clearRendered();
  (pieces || []).forEach(addPlaced);
  goPark();
}
function endVisit() {
  if (!visiting) return;
  visiting = false;
  clearRendered();
  state.pieces.filter(d => getItem(d.id)).forEach(addPlaced);
  toast('Back in your park');
}
function currentParkUrl() {
  const code = encodePark(state.pieces);
  return { code, url: parkUrl(location.href, code) };
}
async function copyText(value) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(value);
    else throw new Error('copy');
    toast('Copied');
  } catch (e) {
    toast(value.slice(0, 80));
  }
}
function sharePark() {
  const pack = currentParkUrl();
  addStat(state.ops, 'share', 1);
  save();
  const text = 'Visit my Coffeebreak park ' + pack.url + ' ' + SHARE_TAG;
  if (navigator.share) {
    navigator.share({ title: 'Coffeebreak Park Builder', text, url: pack.url }).catch(() => copyText(pack.url));
    return;
  }
  copyText(pack.url);
}
function copyPark() { copyText(currentParkUrl().url); }
function submitGallery() {
  const pack = currentParkUrl();
  copyText('Park code for the Coffeebreak gallery: ' + pack.code);
}
function visitCode(code) {
  const pieces = decodePark(code, getItem);
  if (!pieces.length) return toast('That park code could not be read');
  beginVisit(pieces);
  addStat(state.ops, 'visit', 1);
  state.ops.visitCode = code;
  save();
  closePanels();
  toast('Visiting a shared park');
}
function likeVisit() {
  if (!state.ops.visitCode) return toast('Open a shared park first');
  likePark(state.ops, state.ops.visitCode);
  save();
  toast('Liked on this device');
}
async function shareBlob(blob, name) {
  const text = 'My Coffeebreak park ' + SHARE_TAG;
  const file = new File([blob], name, { type: blob.type || 'image/png' });
  const payload = { text, files: [file] };
  if (navigator.canShare && navigator.canShare(payload)) {
    try { await navigator.share(payload); return; } catch (e) {}
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  toast('Saved ' + name + '. Post it with ' + SHARE_TAG);
}
function shareShot() {
  const canvas = renderer.domElement;
  if (!canvas.toBlob) return toast('Screenshot is not available here');
  canvas.toBlob((blob) => { if (blob) shareBlob(blob, 'coffeebreak-park.png'); }, 'image/png');
}
function recordClip() {
  const canvas = renderer.domElement;
  if (!canvas.captureStream || typeof MediaRecorder === 'undefined') return shareShot();
  let recorder;
  try {
    const stream = canvas.captureStream(24);
    recorder = new MediaRecorder(stream);
  } catch (e) { return shareShot(); }
  const chunks = [];
  recorder.ondataavailable = (event) => { if (event.data && event.data.size) chunks.push(event.data); };
  recorder.onstop = () => {
    const blob = new Blob(chunks, { type: recorder.mimeType || 'video/webm' });
    shareBlob(blob, 'coffeebreak-park.webm');
  };
  recorder.start();
  toast('Recording 8 seconds');
  setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, 8000);
}
function enableReminders() {
  if (typeof Notification === 'undefined') return toast('This browser has no notification support');
  Notification.requestPermission().then((permission) => {
    if (permission !== 'granted') return toast('Notifications stay off');
    state.ops.notifyDaily = true;
    save();
    toast('Daily reward reminders are on');
  });
}
function maybeRemind() {
  if (typeof Notification === 'undefined') return;
  const today = dayKey(new Date());
  if (!remindReady(state.ops, today, Notification.permission)) return;
  try {
    new Notification('Coffeebreak Park Builder', { body: 'Daily rewards are ready. Coins have no cash value.' });
    markReminded(state.ops, today);
    save();
  } catch (e) {}
}
function installApp() {
  if (deferredInstall) {
    deferredInstall.prompt();
    deferredInstall.userChoice.then(() => { deferredInstall = null; });
    return;
  }
  toast('Use the browser menu to install this app');
}
function applyLang() {
  document.documentElement.lang = state.ops.lang || 'en';
  applyI18n(document, state.ops.lang || 'en');
}
const liveCtx = {
  $, state, save, toast, toggle, closePanels, isUnlocked, selectPiece, getItem,
  openMoney, addCoins, spendCoins, unlock, sharePark, copyPark, submitGallery, visitCode,
  likeVisit, endVisit, recordClip, shareShot, enableReminders, installApp, applyMotion,
  visiting: () => visiting,
  eventLive: () => eventState(new Date()).phase === 'live',
  loadVisitorTally: () => refreshTally(),
  countPurchase: () => countPurchaseStat(state.ops),
  countTools: (n) => { state.ops.analytics.toolsBought += n || 1; },
  addStat: (stat, n) => addStat(state.ops, stat, n),
  refresh: () => { syncOwned(); updateCoins(); save(); },
  applyI18n: applyLang,
};
mountToolShop(liveCtx);
mountRewards(liveCtx);
setupShop({
  state, save, updateCoins, toast, toggle, $,
  onOwner() {
    const result = applyOwner(state.ops);
    if (result.coins) state.coins += result.coins;
    updateCoins();
    save();
    toast('Supporter badge on. Stats are open.');
  },
  onReferral(code) {
    const result = enterReferral(state.ops, code);
    if (!result.ok && result.reason === 'self') return toast('That is your own code');
    if (!result.ok && result.reason === 'used') return toast('A referral code is already entered');
    if (!result.ok) return toast('That referral code is not valid');
    state.coins += result.coins;
    updateCoins();
    save();
    toast('You earned ' + result.coins + ' coins. Your friend earns ' + result.friend + ' coins. Earned, not bought.');
  },
  onGift(result) {
    if (result.coins > 0) state.ops.vip = true;
    const starter = noteGiftCredit(state.ops, result.coins);
    if (starter.starter) starter.tools.forEach(unlock);
    updateCoins();
    save();
    toast(starter.starter ? 'Starter tools unlocked. Supporter badge on.' : 'Supporter badge on.');
  },
});
$('bDone').onclick = done;
let net = null, selfAnim = 'idle', entered = false, joinedRoom = '', visitPosted = false;
let roster = [], chatLines = [], toldOffline = false;
const muted = new Set();
function netState() { return { x: player.position.x, y: player.position.y, z: player.position.z, r: player.rotation.y, a: selfAnim }; }
function chosenRoom() {
  const start = $('start');
  const onStart = !start || start.style.display !== 'none';
  const primary = onStart ? $('roomCode') : $('roomCodeGame');
  const secondary = onStart ? $('roomCodeGame') : $('roomCode');
  const raw = (primary && primary.value.trim()) || (secondary && secondary.value.trim()) || '';
  return roomName(raw);
}
function showPeople() {
  const el = $('people');
  if (!el) return;
  closePanels();
  el.classList.add('show');
}
function syncRoomFields(value) {
  if ($('roomCode')) $('roomCode').value = value;
  if ($('roomCodeGame')) $('roomCodeGame').value = value;
}
function showTally(stats) {
  const text = stats ? ('Visitors ever: ' + stats.total + '. Visitors today: ' + stats.today + '.') : 'Visitor tally is unavailable.';
  for (const id of ['startTally', 'visitTally', 'visitHud', 'ownerTally']) {
    const el = $(id);
    if (el) el.textContent = text;
  }
}
function refreshTally() {
  return fetchStats().then((stats) => { showTally(stats); return stats; }).catch(() => {
    const el = $('visitHud');
    if (!el || el.textContent.indexOf('Visitors ever') !== 0) showTally(null);
    return null;
  });
}
function recordVisit() {
  if (visitPosted) return refreshTally();
  return postVisit(deviceId()).then((stats) => { visitPosted = true; showTally(stats); return stats; }).catch(() => refreshTally());
}
function paintRoster(names) {
  if (rosterOk({ count: names.length, names })) roster = names.map((person) => ({ id: person.id, name: person.name }));
  const count = roster.length;
  const line = count ? ('People in the park now: ' + count) : 'People in the park now: 0';
  if ($('peopleNow')) $('peopleNow').textContent = line;
  if ($('peopleCount')) $('peopleCount').textContent = line;
  if ($('startPeople')) $('startPeople').textContent = line;
  for (const id of ['peopleList', 'startPeopleList']) {
    const list = $(id);
    if (!list) continue;
    list.innerHTML = '';
    if (!count) {
      const empty = document.createElement('li');
      empty.textContent = 'Nobody is in this park yet.';
      list.appendChild(empty);
      continue;
    }
    roster.forEach((person) => {
      const item = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = person.name + (net && person.id === net.id ? ' (you)' : '');
      item.appendChild(label);
      if (net && person.id !== net.id) {
        const mute = document.createElement('button');
        mute.type = 'button';
        mute.textContent = muted.has(person.id) ? 'Unmute' : 'Mute';
        mute.onclick = () => {
          if (muted.has(person.id)) muted.delete(person.id); else muted.add(person.id);
          paintRoster(roster);
          paintChat();
        };
        const report = document.createElement('button');
        report.type = 'button';
        report.textContent = 'Report';
        report.onclick = () => {
          if (net && net.report(person.id)) return;
          toast('Report could not be sent');
        };
        item.append(mute, report);
      }
      list.appendChild(item);
    });
  }
}
function paintChat() {
  const log = $('chatLog');
  if (!log) return;
  log.innerHTML = '';
  chatLines.forEach((line) => {
    if (muted.has(line.id) && (!net || line.id !== net.id)) return;
    const row = document.createElement('p');
    const who = document.createElement('b');
    who.textContent = line.name + ': ';
    const said = document.createElement('span');
    said.textContent = line.text;
    row.append(who, said);
    if (net && line.id !== net.id) {
      const mute = document.createElement('button');
      mute.type = 'button';
      mute.textContent = muted.has(line.id) ? 'Unmute' : 'Mute';
      mute.onclick = () => {
        if (muted.has(line.id)) muted.delete(line.id); else muted.add(line.id);
        paintChat();
        paintRoster(roster);
      };
      const report = document.createElement('button');
      report.type = 'button';
      report.textContent = 'Report';
      report.onclick = () => { if (!net || !net.report(line.id)) toast('Report could not be sent'); };
      row.append(mute, report);
    }
    log.appendChild(row);
  });
  log.scrollTop = log.scrollHeight;
}
function addChat(msg) {
  if (!msg || typeof msg.text !== 'string' || !msg.id) return;
  chatLines.push({ id: msg.id, name: msg.name || 'Player', text: msg.text });
  if (chatLines.length > 40) chatLines.shift();
  paintChat();
}
function showInvite() {
  const link = inviteLink(location.href, chosenRoom());
  if ($('inviteShow')) $('inviteShow').textContent = link;
  return link;
}
function copyInvite() {
  const link = showInvite();
  const done = () => toast('Invite link copied');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(link).then(done).catch(() => toast(link));
    return;
  }
  toast(link);
}
function pollRoster() {
  if (net) return;
  const room = chosenRoom();
  fetchRoster(room).then((data) => { if (!net) paintRoster(data.names); }).catch(() => {
    if (net) return;
    if ($('startPeople')) $('startPeople').textContent = 'People in the park now: unavailable';
    if ($('peopleNow')) $('peopleNow').textContent = 'People in the park now: unavailable';
  });
}
function enterWorld() {
  const typed = sanitizeName(($('playerName') && $('playerName').value) || '') || 'Player';
  playerName = typed; saveName(playerName); saveLook(playerLook);
  player.userData.char.setLook(playerLook); player.userData.char.setName(playerName);
  $('start').style.display = 'none';
  if (entered) return;
  entered = true;
  if (state.musicOn !== false) playTrack(state.track);
  countSession(state.ops);
  save();
  maybeRemind();
  const shared = codeFromUrl(location.href);
  if (shared) visitCode(shared);
}
function joinPark() {
  const room = chosenRoom();
  enterWorld();
  showInvite();
  if (net && joinedRoom === room) { toggle('people', () => {}); return; }
  if (net) { net.close(); net = null; }
  clearPeers();
  roster = [];
  joinedRoom = room;
  toldOffline = false;
  net = connectPark({
    name: playerName,
    look: playerLook,
    room,
    getState: netState,
    onHello(m) { (m.players || []).forEach(upsertPeer); },
    onReady() { recordVisit(); },
    onJoin: upsertPeer,
    onMove: upsertPeer,
    onLook: upsertPeer,
    onLeave(m) { removePeer(m.id); },
    onRoster: paintRoster,
    onClear: clearPeers,
    onChat: addChat,
    onReported() { toast('Report sent'); },
    onStatus(s) {
      if (s === 'full') toast('The park is full right now');
      if (s === 'offline' && !toldOffline) { toldOffline = true; toast('The park connection is offline'); }
      if (s === 'online') toldOffline = false;
    },
  });
  showPeople();
}
function sendChat() {
  const input = $('chatInput');
  const text = input ? input.value : '';
  if (!net) return toast('Join the park to chat');
  const sent = net.chat(text);
  if (!sent.ok && sent.reason === 'empty') return toast('Type a message first');
  if (!sent.ok) return toast('Chat could not be sent');
  if (input) input.value = '';
}
$('play').onclick = () => enterWorld();
if ($('joinPark')) $('joinPark').onclick = () => joinPark();
if ($('bJoin')) $('bJoin').onclick = () => joinPark();
if ($('joinRoom')) $('joinRoom').onclick = () => joinPark();
if ($('copyInvite')) $('copyInvite').onclick = () => copyInvite();
if ($('copyInviteGame')) $('copyInviteGame').onclick = () => copyInvite();
if ($('chatSend')) $('chatSend').onclick = () => sendChat();
if ($('closePeople')) $('closePeople').onclick = () => { const el = $('people'); if (el) el.classList.remove('show'); };
if ($('chatInput')) $('chatInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); sendChat(); }
});
function mirrorRoom(from, to) {
  if (!from || !to) return;
  from.addEventListener('input', () => { to.value = from.value; if (!net) pollRoster(); showInvite(); });
}
mirrorRoom($('roomCode'), $('roomCodeGame'));
mirrorRoom($('roomCodeGame'), $('roomCode'));


// ---------- input ----------
const keys = {};
function typingTarget(e) {
  const t = e.target;
  if (!t || !t.tagName) return false;
  return t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable;
}
addEventListener('keydown', e => {
  const typing = typingTarget(e);
  if (!typing) keys[e.code] = true;
  if (e.key === 'Escape') { closePanels(); const c = $('tidyConfirm'); if (c) c.classList.remove('show'); }
  if (typing) return;
  if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
    e.preventDefault();
    if (e.shiftKey) redoLayout(); else undoLayout();
  }
  if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) { e.preventDefault(); redoLayout(); }
  if (e.code === 'KeyR') rotateSelection();
  if (e.code === 'Enter') place();
  if (e.code === 'Delete' || e.code === 'Backspace') del();
  if (e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', e => keys[e.code] = false);
let camYaw = 0, camPitch = 0.45, camDist = 22;
const joy = { x: 0, y: 0, id: null };
let drag = null;
const ray = new THREE.Raycaster();
renderer.domElement.addEventListener('pointerdown', e => {
  const pt = (tidyMode === 'move' || tidyMode === 'box') ? groundPoint(e.clientX, e.clientY) : null;
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, pt };
  if (tidyMode === 'box' && pt) {
    boxDrag = { x0: pt.x - PLOT.x, z0: pt.z - PLOT.z, x1: pt.x - PLOT.x, z1: pt.z - PLOT.z };
    const box = $('selectBox');
    if (box) { box.hidden = false; box.style.left = e.clientX + 'px'; box.style.top = e.clientY + 'px'; box.style.width = '0px'; box.style.height = '0px'; }
    return;
  }
  if (tidyMode === 'move' && pt) {
    const idx = pieceIndexAt(pt.x - PLOT.x, pt.z - PLOT.z);
    if (idx >= 0) {
      if (!selection.includes(idx)) selection = [idx];
      highlight();
      moveDrag = { indexes: selection.slice(), start: selection.map(i => ({ x: state.pieces[i].x, z: state.pieces[i].z })), origin: pt, moved: false };
    }
  }
});
addEventListener('pointermove', e => {
  if (!drag || drag.id !== e.pointerId) return;
  if (boxDrag) {
    const pt = groundPoint(e.clientX, e.clientY);
    if (pt) { boxDrag.x1 = pt.x - PLOT.x; boxDrag.z1 = pt.z - PLOT.z; }
    const box = $('selectBox');
    if (box) {
      const left = Math.min(drag.sx, e.clientX), top = Math.min(drag.sy, e.clientY);
      box.style.left = left + 'px'; box.style.top = top + 'px';
      box.style.width = Math.abs(e.clientX - drag.sx) + 'px';
      box.style.height = Math.abs(e.clientY - drag.sy) + 'px';
    }
    return;
  }
  if (moveDrag) {
    const pt = groundPoint(e.clientX, e.clientY);
    if (!pt) return;
    const dx = pt.x - moveDrag.origin.x, dz = pt.z - moveDrag.origin.z;
    if (Math.hypot(dx, dz) > 0.35) moveDrag.moved = true;
    moveDrag.indexes.forEach((index, n) => {
      const group = placed[index] && placed[index].group;
      if (!group) return;
      group.position.x = PLOT.x + moveDrag.start[n].x + dx;
      group.position.z = PLOT.z + moveDrag.start[n].z + dz;
    });
    return;
  }
  camYaw -= (e.clientX - drag.x) * 0.006; camPitch = Math.max(0.05, Math.min(1.2, camPitch + (e.clientY - drag.y) * 0.004));
  drag.x = e.clientX; drag.y = e.clientY;
});
addEventListener('pointerup', e => {
  if (!drag || drag.id !== e.pointerId) return;
  const movedPx = Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy);
  if (boxDrag) {
    selection = [];
    state.pieces.forEach((p, i) => { if (insideBox(p, boxDrag)) selection.push(i); });
    highlight();
    const box = $('selectBox');
    if (box) box.hidden = true;
    toast(selection.length ? selection.length + ' pieces selected' : 'No pieces in that box');
    boxDrag = null; drag = null; return;
  }
  if (moveDrag) {
    const pt = groundPoint(e.clientX, e.clientY) || moveDrag.origin;
    const dx = pt.x - moveDrag.origin.x, dz = pt.z - moveDrag.origin.z;
    if (moveDrag.moved) {
      const next = movePieces(state.pieces, moveDrag.indexes, dx, dz, fpOf, CFG.grid, PARK_HALF);
      if (next) commitPieces(next, 'Moved');
      else { rebuild(state.pieces); toast('That spot is taken'); }
      hidePieceRemove();
    } else showPieceRemove(moveDrag.indexes[0]);
    moveDrag = null; drag = null; return;
  }
  if (movedPx < 12 && tidyMode === 'remove') {
    const pt = groundPoint(e.clientX, e.clientY);
    const idx = pt ? pieceIndexAt(pt.x - PLOT.x, pt.z - PLOT.z) : -1;
    if (idx >= 0) pickupAt([idx]);
    else hidePieceRemove();
    drag = null; return;
  }
  if (movedPx < 12) {
    const pt = groundPoint(e.clientX, e.clientY);
    const idx = pt ? pieceIndexAt(pt.x - PLOT.x, pt.z - PLOT.z) : -1;
    if (idx >= 0) {
      const pid = state.pieces[idx] && state.pieces[idx].id;
      if (pid === 'ListeningEar' && tidyMode === 'off' && !buildMode) {
        openListeningEar();
        drag = null; return;
      }
      selectIndex(idx, e.shiftKey);
      showPieceRemove(idx);
      drag = null; return;
    }
    hidePieceRemove();
  }
  if (movedPx < 12 && tidyMode === 'move') {
    const pt = groundPoint(e.clientX, e.clientY);
    if (pt) {
      const lx = pt.x - PLOT.x, lz = pt.z - PLOT.z;
      const idx = pieceIndexAt(lx, lz);
      if (idx >= 0) selectIndex(idx, e.shiftKey);
      else if (selection.length) {
        const anchor = state.pieces[selection[0]];
        moveSelection(lx - anchor.x, lz - anchor.z);
      }
    }
    drag = null; return;
  }
  if (movedPx < 12 && buildMode && ghost) {
    const pt = groundPoint(e.clientX, e.clientY);
    if (pt) { ghostPos.copy(pt); snapGhost(); place(); }
  }
  drag = null;
});
renderer.domElement.addEventListener('wheel', e => { camDist = Math.max(8, Math.min(60, camDist + e.deltaY * 0.03)); }, { passive: true });
const joyEl = $('joy'), knob = $('knob');
joyEl.addEventListener('pointerdown', e => { joy.id = e.pointerId; joyEl.setPointerCapture(e.pointerId); moveJoy(e); });
joyEl.addEventListener('pointermove', e => { if (joy.id === e.pointerId) moveJoy(e); });
const endJoy = e => { if (joy.id === e.pointerId) { joy.id = null; joy.x = joy.y = 0; knob.style.left = knob.style.top = '35px'; } };
joyEl.addEventListener('pointerup', endJoy); joyEl.addEventListener('pointercancel', endJoy);
function moveJoy(e) {
  const r = joyEl.getBoundingClientRect(); let dx = e.clientX - r.left - 60, dy = e.clientY - r.top - 60;
  const l = Math.hypot(dx, dy); if (l > 45) { dx *= 45 / l; dy *= 45 / l; }
  joy.x = dx / 45; joy.y = dy / 45; knob.style.left = 35 + dx + 'px'; knob.style.top = 35 + dy + 'px';
}
let jumpQueued = false;
$('jump').addEventListener('pointerdown', e => { e.preventDefault(); jumpQueued = true; });

// ---------- coins tick ----------
setInterval(() => {
  const visitors = [...peers.values()].filter(p => insidePlot(p.root.position)).length;
  const gain = CFG.coinsPerTick + visitors * CFG.visitorBonus;
  state.coins += gain;
  if (visitors) {
    addStat(state.ops, 'visitors', visitors);
    grantXp(state.ops, visitors * XP_VISITOR);
  }
  accrueTickets(state.ops, state.pieces, getItem, Date.now());
  const idle = accrueVisitorCoins(state.ops, state.pieces, getItem, Date.now());
  if (idle) state.coins += idle;
  recordScore(state.ops, parkRating(state.pieces, getItem), state.ops.stats.visitors || 0);
  updateCoins();
  save();
  toast(visitors ? '+' + gain + ' coins (' + visitors + ' players in your park)' : '+' + gain + ' coins');
}, CFG.tickSeconds * 1000);
document.addEventListener('park-purchase-start', () => { countPurchaseStat(state.ops); save(); });
addEventListener('beforeunload', save);

// ---------- loop ----------
const vel = new THREE.Vector3(); let onGround = true;
const clock = new THREE.Clock(); let T = 0, frames = 0;
const tmpQ = new THREE.Quaternion();
function frame() {
  frames += 1;
  const dt = Math.min(0.05, clock.getDelta()); T += dt;
  // music level
  if (analyser && audio && !audio.paused) { analyser.getByteFrequencyData(fdata); let s = 0; for (let i = 0; i < 24; i++) s += fdata[i]; level = level * 0.6 + (s / 24 / 255) * 0.4; }
  else level = level * 0.9 + (0.25 + 0.15 * Math.sin(T * 8)) * 0.1;
  // player movement
  let mx = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + joy.x;
  let mz = (keys.KeyS || keys.ArrowDown ? 1 : 0) - (keys.KeyW || keys.ArrowUp ? 1 : 0) + joy.y;
  const ml = Math.hypot(mx, mz); if (ml > 1) { mx /= ml; mz /= ml; }
  const sp = (keys.ShiftLeft ? 26 : 16);
  const fwd = new THREE.Vector3(-Math.sin(camYaw), 0, -Math.cos(camYaw)), right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  const move = fwd.multiplyScalar(-mz).add(right.multiplyScalar(mx));
  player.position.addScaledVector(move, sp * dt);
  if (move.lengthSq() > 0.01) { const target = Math.atan2(-move.x, -move.z); let d = target - player.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d)); player.rotation.y += d * Math.min(1, dt * 12); }
  if ((keys.Space || jumpQueued) && onGround) { vel.y = 18; onGround = false; }
  jumpQueued = false;
  vel.y -= 50 * dt; player.position.y += vel.y * dt;
  if (player.position.y <= 0) { player.position.y = 0; vel.y = 0; onGround = true; }
  player.position.x = Math.max(-280, Math.min(280, player.position.x)); player.position.z = Math.max(-280, Math.min(280, player.position.z));
  selfAnim = !onGround ? 'jump' : (ml * sp > 1 ? 'walk' : 'idle');
  tickChar(player, onGround ? ml * sp : 0, T, !onGround);
  // camera
  const target = player.position.clone().add(new THREE.Vector3(0, 4, 0));
  camera.position.set(target.x + Math.sin(camYaw) * Math.cos(camPitch) * camDist, target.y + Math.sin(camPitch) * camDist, target.z + Math.cos(camYaw) * Math.cos(camPitch) * camDist);
  camera.lookAt(target);
  // plaza
  sign.lookAt(camera.position.x, sign.position.y, camera.position.z);
  if (motionOn) {
    logoCube.rotation.y += dt * 0.5; logoCube.position.y = 11 + Math.sin(T * 1.5) * 0.6;
    const s = 1 + level * 0.6;
    for (const m of anim.pulse) m.scale.set(s, 1, s);
    const hue = (T * 0.15) % 1;
    anim.cycle.forEach((m, i) => { m.material.color.setHSL((hue + i * 0.07) % 1, 0.9, 0.6); m.material.emissive.copy(m.material.color); });
    for (const t of anim.tiles) { const on = (Math.floor(T * 4) + t.userData.n * 7) % 3 === 0; t.material.emissive.setHSL(on ? (hue + t.userData.n / 16) % 1 : 0.9, 0.9, on ? 0.55 : 0.2 + level * 0.3); }
    for (const sp2 of anim.spins) {
      if (sp2.axis === 'bob') { sp2.obj.position.y = sp2.base + Math.sin(T * sp2.speed + sp2.phase) * 0.8; continue; }
      if (sp2.mode === 'swing') sp2.obj.rotation[sp2.axis] = Math.sin(T * sp2.speed) * sp2.amp;
      else sp2.obj.rotation[sp2.axis] += sp2.speed * dt;
    }
    for (const u of anim.uprights) u.obj.rotation.z = -u.pivot.rotation.z;
    for (const c of anim.coasters) {
      const t = ((T * c.speed + c.offset) % 1 + 1) % 1;
      const a = coasterPoint(t), b = coasterPoint((t + 0.01) % 1);
      c.obj.position.set(a.x, a.y + 1.2, a.z); c.obj.lookAt(b.x, b.y + 1.2, b.z);
    }
  }
  stepPeers(dt, T);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
setMode();
paintBanner();
applyMotion();
applyLang();
if ($('bInstall')) $('bInstall').onclick = () => installApp();
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });
if ('serviceWorker' in navigator && CACHE_VERSION) navigator.serviceWorker.register('sw.js').catch(() => {});
if ($('creator')) {
  const ed = fillCreator($('creator'), { look: playerLook, onChange({ look }) { playerLook = look; saveLook(look); player.userData.char.setLook(look); } });
  if ($('playerName')) $('playerName').value = loadName();
}
const linkedRoom = roomFromUrl(location.href);
if (linkedRoom) syncRoomFields(linkedRoom);
showInvite();
refreshTally();
pollRoster();
setInterval(pollRoster, 4000);
setInterval(refreshTally, 8000);
frame();

window.__setGhost = (x, z) => { ghostPos.set(PLOT.x + x, 0, PLOT.z + z); snapGhost(); };
window.__game = { state, placed, place, selectPiece, goPark, getItem, itemAt, toolsCount: TOOL_COUNT, peers, player, playTrack, toggleMusic, stopMusic, updateCoins, openMoney, joinPark, get frames() { return frames; }, get roster() { return roster.slice(); }, get playerLook() { return playerLook; }, get playerName() { return playerName; }, get musicOn() { return state.musicOn !== false; }, get audio() { return audio; } };
window.__tidy = {
  moveSelection, rotateSelection, undoLayout, redoLayout, runAutoTidy, clearPark, pickupAt, setTidy, showPieceRemove,
  get selection() { return selection.slice(); },
  setSelection(list) { selection = list.slice(); highlight(); },
};
