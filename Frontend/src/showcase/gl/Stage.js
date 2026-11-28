import * as THREE from 'three';
import { state, bus, storyAt } from '../lib/store.js';
import { TRUSS, buildMembers, groupCenterX } from './truss.js';
import { buildTerrainGeometry, buildFleetMeshes } from './terrain.js';
import { CHAPTERS, createSample, sampleStory } from './choreography.js';
import {
  memberVert,
  memberFrag,
  terrainVert,
  terrainFrag,
  fleetVert,
  fleetFrag,
  beamVert,
  beamFrag,
  sealVert,
  sealFrag,
  postVert,
  postFrag,
} from './shaders.js';

const BG = 0x0b0b0a;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const damp = (a, b, l, dt) => a + (b - a) * (1 - Math.exp(-l * dt));
const f2 = (v) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2).padStart(5, '0');

export function createStage(canvas) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
  } catch (err) {
    console.warn('[TRUSS] WebGL başlatılamadı, statik arka plana geçiliyor.', err);
    document.documentElement.classList.add('no-webgl');
    return null;
  }

  const coarse = matchMedia('(pointer: coarse)').matches;
  const lowTier = coarse || Math.min(innerWidth, innerHeight) < 700;
  let dpr = Math.min(window.devicePixelRatio || 1, lowTier ? 1.5 : 1.75);
  renderer.setPixelRatio(1);
  renderer.setClearColor(BG, 1);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 420);

  const U = {
    uTime: { value: 0 },
    uAssemble: { value: 0 },
    uSplit: { value: 0 },
    uSplitDist: { value: TRUSS.SPLIT },
    uHalfLen: { value: TRUSS.LEN / 2 },
    uTint: { value: 0 },
    uStress: { value: 0 },
    uFlow: { value: 0 },
    uScan: { value: 0 },
    uScanX: { value: -40 },
    uRing: { value: 0 },
    uRingX: { value: 40 },
    uLoad: { value: 0 },
    uLoadX: { value: 0 },
    uDefect: { value: 0 },
    uDefectX: { value: 0 },
    uSeal: { value: 0 },
    uSealGroup: { value: -1 },
    uAnomaly: { value: 0 },
    uAnomalyX: { value: -4.5 },
    uBeams: { value: 0 },
    uRadar: { value: 0.6 },
    uMap: { value: 0 },
    uFogColor: { value: new THREE.Color(BG) },
    uFogDensity: { value: 0.0105 },
    uLightDir: { value: new THREE.Vector3(0.6, 0.45, 0.4).normalize() },
  };

  /* ---- Kafes: tek instanced draw call ---- */
  const members = buildMembers();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const tgeo = new THREE.InstancedBufferGeometry();
  tgeo.index = box.index;
  tgeo.setAttribute('position', box.attributes.position);
  tgeo.setAttribute('normal', box.attributes.normal);
  const n = members.length;
  const aA = new Float32Array(n * 3);
  const aB = new Float32Array(n * 3);
  const aInfo = new Float32Array(n * 4);
  const aExp = new Float32Array(n * 3);
  members.forEach((m, i) => {
    aA.set(m.a, i * 3);
    aB.set(m.b, i * 3);
    aExp.set(m.exp, i * 3);
    aInfo.set([m.kind, m.group, m.thick, m.r], i * 4);
  });
  tgeo.setAttribute('aA', new THREE.InstancedBufferAttribute(aA, 3));
  tgeo.setAttribute('aB', new THREE.InstancedBufferAttribute(aB, 3));
  tgeo.setAttribute('aInfo', new THREE.InstancedBufferAttribute(aInfo, 4));
  tgeo.setAttribute('aExp', new THREE.InstancedBufferAttribute(aExp, 3));
  tgeo.instanceCount = n;
  const trussMat = new THREE.ShaderMaterial({ uniforms: U, vertexShader: memberVert, fragmentShader: memberFrag });
  const truss = new THREE.Mesh(tgeo, trussMat);
  truss.frustumCulled = false;
  scene.add(truss);

  /* ---- Arazi ---- */
  const terrainGeo = buildTerrainGeometry(340, lowTier ? 150 : 220);
  const terrainMat = new THREE.ShaderMaterial({
    uniforms: U,
    vertexShader: terrainVert,
    fragmentShader: terrainFrag,
  });
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  scene.add(terrain);

  /* ---- Filo + uplink ışınları ---- */
  const fleetMat = new THREE.ShaderMaterial({ uniforms: U, vertexShader: fleetVert, fragmentShader: fleetFrag });
  const { mesh: fleet, beamGeometry } = buildFleetMeshes(fleetMat);
  scene.add(fleet);
  const beamMat = new THREE.ShaderMaterial({
    uniforms: U,
    vertexShader: beamVert,
    fragmentShader: beamFrag,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const beams = new THREE.LineSegments(beamGeometry, beamMat);
  beams.frustumCulled = false;
  scene.add(beams);

  /* ---- Kiracı mühür düzlemleri ---- */
  const sealGeo = new THREE.PlaneGeometry(4.4, 4.0);
  const sealMat = new THREE.ShaderMaterial({
    uniforms: U,
    vertexShader: sealVert,
    fragmentShader: sealFrag,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const seals = [0, 1, 2].map(() => {
    const m = new THREE.Mesh(sealGeo, sealMat);
    m.rotation.y = Math.PI / 2;
    m.position.set(0, TRUSS.Y + 1.1, 0);
    scene.add(m);
    return m;
  });

  /* ---- Son işlem hattı ---- */
  const rt = new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType,
    samples: lowTier ? 0 : 4,
    depthBuffer: true,
  });
  rt.depthTexture = new THREE.DepthTexture(2, 2);
  rt.depthTexture.type = THREE.UnsignedIntType;
  const postU = {
    tColor: { value: rt.texture },
    tDepth: { value: rt.depthTexture },
    uRes: { value: new THREE.Vector2(1, 1) },
    uNear: { value: camera.near },
    uFar: { value: camera.far },
    uFocus: { value: 20 },
    uAperture: { value: 1 },
    uMaxR: { value: 10 },
    uGlowR: { value: 16 },
    uTime: U.uTime,
    uDim: { value: 0 },
    uGrain: { value: lowTier ? 0.035 : 0.05 },
    uIntro: { value: 0 },
  };
  const postMat = new THREE.ShaderMaterial({
    uniforms: postU,
    vertexShader: postVert,
    fragmentShader: postFrag,
    depthTest: false,
    depthWrite: false,
  });
  const postScene = new THREE.Scene();
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat);
  quad.frustumCulled = false;
  postScene.add(quad);

  /* ---- Boyut ---- */
  let W = 1;
  let H = 1;
  function resize() {
    W = canvas.clientWidth || innerWidth;
    H = canvas.clientHeight || innerHeight;
    const pw = Math.max(2, Math.floor(W * dpr));
    const ph = Math.max(2, Math.floor(H * dpr));
    renderer.setSize(pw, ph, false);
    rt.setSize(pw, ph);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    postU.uRes.value.set(pw, ph);
    postU.uMaxR.value = 9 * dpr;
    postU.uGlowR.value = 15 * dpr;
  }
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);

  /* ---- Girdi fiziği ---- */
  const interactiveSel =
    'a,button,input,textarea,select,label,summary,[data-interactive],.term,.ck,.fig';
  const onMove = (e) => {
    state.mouse.x = (e.clientX / innerWidth) * 2 - 1;
    state.mouse.y = (e.clientY / innerHeight) * 2 - 1;
    state.mouse.px = e.clientX;
    state.mouse.py = e.clientY;
    state.mouse.active = true;
  };
  const onDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target instanceof Element && e.target.closest(interactiveSel)) return;
    state.pointerDown = true;
  };
  const onUp = () => {
    state.pointerDown = false;
  };
  const onLeave = () => {
    state.mouse.active = false;
  };
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerdown', onDown, { passive: true });
  window.addEventListener('pointerup', onUp, { passive: true });
  window.addEventListener('pointercancel', onUp, { passive: true });
  document.documentElement.addEventListener('pointerleave', onLeave);

  let seal = 0;
  let defect = 0;
  let anomaly = 0;
  let ringT = -1;
  const offs = [
    bus.on('seal', ({ group }) => {
      seal = 1;
      U.uSealGroup.value = group;
    }),
    bus.on('defect', (d) => {
      defect = 1;
      U.uDefectX.value = d?.x ?? -10 + Math.random() * 20;
    }),
    bus.on('anomaly', () => {
      anomaly = 1;
    }),
    bus.on('sign', () => {
      ringT = 0;
    }),
  ];

  let raf = 0;
  const onLost = (e) => {
    e.preventDefault();
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    document.documentElement.classList.add('no-webgl');
  };
  canvas.addEventListener('webglcontextlost', onLost);

  /* ---- Döngü ---- */
  const K = createSample();
  const cam = { pos: new THREE.Vector3(), tgt: new THREE.Vector3(), fov: 40 };
  const P = {};
  const fwd = new THREE.Vector3();
  const right = new THREE.Vector3();
  const upv = new THREE.Vector3();
  const WORLD_UP = new THREE.Vector3(0, 1, 0);
  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const hit = new THREE.Vector3();
  const ndc = new THREE.Vector2();
  const proj = new THREE.Vector3();
  const ms = { x: 0, y: 0 };
  let load = 0;
  let loadV = 0;
  let loadX = 0;
  let velS = 0;
  let intro = 0;
  let first = true;
  let last = performance.now();
  let fpsAcc = 0;
  let fpsFrames = 0;
  let lowStreak = 0;
  let hudAcc = 1;
  let chapter = -1;
  let time = 0;

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const raw = Math.max(0.0001, (now - last) / 1000);
    last = now;
    const dt = Math.min(raw, 0.05);
    time += dt;
    U.uTime.value = time;

    fpsAcc += raw;
    fpsFrames++;
    if (fpsAcc >= 0.5) {
      state.fps = Math.round(fpsFrames / fpsAcc);
      fpsAcc = 0;
      fpsFrames = 0;
      if (state.fps < 46 && dpr > 1) {
        if (++lowStreak >= 4) {
          dpr = Math.max(1, dpr - 0.25);
          resize();
          lowStreak = 0;
        }
      } else lowStreak = 0;
    }

    intro = Math.min(1, intro + dt / (state.reducedMotion ? 0.6 : 3.6));
    const y = state.lenis ? state.lenis.scroll : window.scrollY;
    state.scroll = y;
    const s = state.route === 'login' ? 6 : storyAt(y);
    state.story = s;
    sampleStory(s, K);

    const lam = first ? 1000 : 5;
    for (const key of ['split', 'tint', 'stress', 'flow', 'scan', 'ring', 'dim', 'beams', 'radar', 'map', 'aperture', 'parallax']) {
      P[key] = first ? K[key] : damp(P[key], K[key], lam, dt);
    }
    if (first) {
      cam.pos.copy(K.pos);
      cam.tgt.copy(K.tgt);
      cam.fov = K.fov;
    } else {
      cam.pos.x = damp(cam.pos.x, K.pos.x, 6, dt);
      cam.pos.y = damp(cam.pos.y, K.pos.y, 6, dt);
      cam.pos.z = damp(cam.pos.z, K.pos.z, 6, dt);
      cam.tgt.x = damp(cam.tgt.x, K.tgt.x, 6, dt);
      cam.tgt.y = damp(cam.tgt.y, K.tgt.y, 6, dt);
      cam.tgt.z = damp(cam.tgt.z, K.tgt.z, 6, dt);
      cam.fov = damp(cam.fov, K.fov, 6, dt);
    }
    first = false;

    // İmleç paralaksı (sönümlü yay)
    ms.x = damp(ms.x, state.mouse.x, 3, dt);
    ms.y = damp(ms.y, state.mouse.y, 3, dt);
    fwd.subVectors(cam.tgt, cam.pos).normalize();
    right.crossVectors(fwd, WORLD_UP).normalize();
    upv.crossVectors(right, fwd);
    camera.position
      .copy(cam.pos)
      .addScaledVector(right, ms.x * 1.4 * P.parallax)
      .addScaledVector(upv, -ms.y * 0.9 * P.parallax);
    camera.position.y += Math.sin(time * 0.4) * 0.06 * P.parallax;
    velS = damp(velS, state.velocity || 0, 6, dt);
    camera.fov = cam.fov + clamp(velS * 0.05, -4, 4);
    camera.updateProjectionMatrix();
    camera.lookAt(cam.tgt);
    camera.updateMatrixWorld();

    // Kafes yük fiziği: kaydırma hızı + basılı tutma = tekil yük; sönümlü harmonik salınım
    const press = state.pointerDown ? 1 : 0;
    const target = press + clamp(Math.abs(velS) * 0.02, 0, 0.45);
    loadV += (70 * (target - load) - 6.5 * loadV) * dt;
    load += loadV * dt;
    let lx = Math.sin(time * 0.15) * 18;
    if (state.mouse.active) {
      ndc.set(state.mouse.x, -state.mouse.y);
      ray.setFromCamera(ndc, camera);
      if (ray.ray.intersectPlane(plane, hit)) lx = clamp(hit.x, -TRUSS.LEN / 2, TRUSS.LEN / 2);
    }
    loadX = damp(loadX, lx, 5, dt);

    seal = Math.max(0, seal - dt * 0.55);
    defect = Math.max(0, defect - dt * 0.16);
    anomaly = Math.max(0, anomaly - dt * 0.45);
    if (ringT >= 0) {
      ringT += dt;
      U.uRingX.value = TRUSS.LEN / 2 + 1 - ringT * 42;
      if (ringT > 1.7) ringT = -1;
    } else {
      U.uRingX.value = TRUSS.LEN / 2 + 1 - ((time * 13) % 74);
    }

    const ie = 1 - Math.pow(1 - intro, 3);
    U.uAssemble.value = ie;
    U.uSplit.value = P.split;
    U.uTint.value = P.tint;
    U.uStress.value = P.stress;
    U.uFlow.value = P.flow * ie;
    U.uScan.value = P.scan;
    U.uScanX.value = -36 + ((time * 10) % 72);
    U.uRing.value = Math.max(P.ring, ringT >= 0 ? 1 : 0);
    U.uBeams.value = P.beams * ie;
    U.uRadar.value = P.radar;
    U.uMap.value = P.map;
    U.uLoad.value = load * 0.55;
    U.uLoadX.value = loadX;
    U.uSeal.value = seal;
    U.uDefect.value = defect;
    U.uAnomaly.value = anomaly;
    const la = 0.9 + s * 0.42;
    U.uLightDir.value.set(Math.cos(la) * 0.8, 0.4 + 0.12 * Math.sin(s * 1.3), Math.sin(la) * 0.8).normalize();

    seals.forEach((m, i) => {
      m.position.x = TRUSS.X0 + (i + 1) * TRUSS.GROUP_BAYS * TRUSS.BAY + (i - 1) * TRUSS.SPLIT * P.split;
      m.visible = P.split > 0.01 || seal > 0.01;
    });

    postU.uFocus.value = camera.position.distanceTo(cam.tgt);
    postU.uAperture.value = P.aperture;
    postU.uDim.value = P.dim + (state.route === 'login' ? 0.3 : 0);
    postU.uIntro.value = Math.min(1, intro * 2.2);

    renderer.setRenderTarget(rt);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCam);

    /* ---- HUD (React dışı, doğrudan DOM) ---- */
    const h = state.hud;
    const ci = clamp(Math.floor(s + 0.4), 0, CHAPTERS.length - 1);
    if (ci !== chapter) {
      chapter = ci;
      state.chapter = ci;
      bus.emit('chapter', ci);
    }
    if (h) {
      const pct = clamp(y / state.scrollMax, 0, 1);
      if (h.marker) h.marker.style.transform = `translate3d(0, ${(pct * 100).toFixed(3)}cqh, 0)`;
      if (h.rx && h.ry) {
        h.rx.style.transform = `translate3d(0, ${state.mouse.py}px, 0)`;
        h.ry.style.transform = `translate3d(${state.mouse.px}px, 0, 0)`;
        h.rl.style.transform = `translate3d(${state.mouse.px + 14}px, ${state.mouse.py + 14}px, 0)`;
        const crossOn = state.mouse.active ? 1 : 0;
        h.rx.style.opacity = crossOn;
        h.ry.style.opacity = crossOn;
        h.rl.style.opacity = crossOn * clamp(1 - s * 1.6, 0, 1);
      }
      hudAcc += dt;
      if (hudAcc > 0.08) {
        hudAcc = 0;
        const p = camera.position;
        if (h.cam) h.cam.textContent = `X ${f2(p.x)}  Y ${f2(p.y)}  Z ${f2(p.z)}`;
        if (h.optics)
          h.optics.textContent = `FOV ${camera.fov.toFixed(1)}°  ODAK ${postU.uFocus.value.toFixed(1)} m  f/${(2.8 / Math.max(0.15, P.aperture)).toFixed(1)}`;
        if (h.fps) h.fps.textContent = String(state.fps).padStart(3, '0');
        if (h.scroll) h.scroll.textContent = `${String(Math.round(y)).padStart(5, '0')} px  ${(pct * 100).toFixed(1).padStart(5, '0')} %`;
        if (h.story) h.story.textContent = s.toFixed(3);
        if (h.load) {
          const kn = Math.max(0, load) * 180;
          const mm = (U.uLoad.value * 1000) / 40;
          h.load.textContent = `x ${f2(loadX)} m · P ${kn.toFixed(0).padStart(3, '0')} kN · δ ${mm.toFixed(1)} mm`;
        }
      }
      // Sahneye bağlı etiketler
      if (h.anchors) {
        for (const a of h.anchors) {
          let vis = 0;
          if (a.dataset.anchor.startsWith('org')) {
            const g = Number(a.dataset.anchor.slice(3));
            proj.set(groupCenterX(g) + (g - 1.5) * TRUSS.SPLIT * P.split, TRUSS.Y + TRUSS.H + 1.4, 0);
            vis = clamp((P.tint - 0.55) * 2.5, 0, 1);
          } else if (a.dataset.anchor === 'tco') {
            proj.set(U.uAnomalyX.value, TRUSS.Y + TRUSS.H + 0.8, 0);
            vis = clamp((P.stress - 0.6) * 2.5, 0, 1);
          } else if (a.dataset.anchor === 'scan') {
            proj.set(U.uScanX.value, TRUSS.Y + TRUSS.H + 1.0, 0);
            vis = clamp((P.scan - 0.6) * 2.5, 0, 1) * (Math.abs(U.uScanX.value) < TRUSS.LEN / 2 ? 1 : 0);
          }
          proj.project(camera);
          if (proj.z > 1 || proj.z < -1) vis = 0;
          const sx = (proj.x * 0.5 + 0.5) * W;
          const sy = (-proj.y * 0.5 + 0.5) * H;
          a.style.opacity = vis.toFixed(3);
          a.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;
        }
      }
    }
  }
  raf = requestAnimationFrame(frame);

  const destroy = () => {
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    ro.disconnect();
    offs.forEach((o) => o());
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    document.documentElement.removeEventListener('pointerleave', onLeave);
    canvas.removeEventListener('webglcontextlost', onLost);
    [tgeo, box, terrainGeo, fleet.geometry, beamGeometry, sealGeo, quad.geometry].forEach((g) => g.dispose());
    [trussMat, terrainMat, fleetMat, beamMat, sealMat, postMat].forEach((m) => m.dispose());
    fleet.dispose();
    rt?.depthTexture?.dispose();
    rt.dispose();
    renderer.dispose();
  };

  return {
    dispose: destroy,
    destroy,
  };
}
