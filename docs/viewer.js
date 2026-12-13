import {
  ACESFilmicToneMapping, Box3, Color, DirectionalLight, HemisphereLight, MathUtils,
  MeshBasicMaterial, PerspectiveCamera, Raycaster, Scene, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const canvas = document.querySelector('#model');
const status = document.querySelector('#status');
const play = document.querySelector('#play');
const progress = document.querySelector('#progress');
const reset = document.querySelector('#reset-view');
const selector = document.querySelector('#parts');
const isolate = document.querySelector('#isolate');
const title = document.querySelector('#part-title');
const description = document.querySelector('#part-description');

async function start() {
  const renderer = new WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.toneMapping = ACESFilmicToneMapping;
  const scene = new Scene();
  scene.background = new Color(0x1a2435);
  const camera = new PerspectiveCamera(36, 1, 0.001, 8);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.minDistance = 0.009;
  controls.maxDistance = 2;
  scene.add(new HemisphereLight(0xdceaff, 0x697287, 2.4));
  for (const [color, intensity, position] of [
    [0xffebd7, 3.4, [1, 2, 1]],
    [0xc0ddff, 2.4, [-1, 0.7, -1]],
  ]) {
    const light = new DirectionalLight(color, intensity);
    light.position.set(...position);
    scene.add(light);
  }

  const [gltf, motion] = await Promise.all([
    new GLTFLoader().loadAsync('./mi355x.glb'),
    fetch('./teardown.json').then(response => {
      if (!response.ok) throw new Error('Не удалось загрузить анимацию');
      return response.json();
    }),
  ]);
  const model = gltf.scene;
  scene.add(model);
  model.updateMatrixWorld(true);

  const entries = [];
  model.traverse(object => {
    if (object.userData.lod > 0) {
      object.visible = false;
    } else if (object.isMesh && object.userData.part_id) {
      entries.push({
        object, base: object.getWorldPosition(new Vector3()),
        track: motion.tracks[object.name], material: object.material,
      });
    }
  });
  if (!entries.length || !entries.some(entry => entry.track)) throw new Error('Модель не содержит деталей разбора');

  // Blender can parent moving pieces. Set each world position after its parent.
  const lookup = new Map(entries.map(entry => [entry.object, entry]));
  const parts = entries.toSorted((a, b) =>
    (a.object.userData.title || a.object.name).localeCompare(b.object.userData.title || b.object.name, 'ru', { numeric: true }));
  for (const {object} of parts) {
    const option = document.createElement('option');
    option.value = object.uuid;
    option.textContent = object.userData.title || object.name;
    selector.append(option);
  }
  const raycaster = new Raycaster();
  const pointer = new Vector2();
  const point = new Vector3();
  const accent = new MeshBasicMaterial({ color: 0x83d7ff, transparent: true, opacity: 0.82 });
  let selected, isolated = false, playing = false, direction = 1, value = 0, lastTime;
  const fit = new Box3();
  const fullDuration = (motion.frames - 1) / motion.fps;

  function applyPose(value) {
    const frame = value * (motion.frames - 1);
    const index = Math.floor(frame);
    const next = Math.min(index + 1, motion.frames - 1);
    const alpha = frame - index;
    for (const {object, base, track} of entries) {
      point.copy(base);
      if (track) {
        point.x += MathUtils.lerp(track[index * 3], track[next * 3], alpha);
        point.y += MathUtils.lerp(track[index * 3 + 1], track[next * 3 + 1], alpha);
        point.z += MathUtils.lerp(track[index * 3 + 2], track[next * 3 + 2], alpha);
      }
      object.position.copy(object.parent.worldToLocal(point));
      object.updateWorldMatrix(false, false);
    }
  }

  function bounds() {
    const box = new Box3();
    for (const {object} of entries) box.expandByObject(object);
    return box;
  }
  fit.copy(bounds());
  applyPose(1);
  fit.union(bounds());
  applyPose(0);

  function frameView(box) {
    const ending = box.getCenter(new Vector3());
    const span = box.getSize(new Vector3()).length();
    const ratio = Math.min(camera.aspect, 1);
    const distance = span / (2 * Math.tan(MathUtils.degToRad(camera.fov / 2)) * ratio);
    controls.target.copy(ending);
    camera.position.copy(ending).addScaledVector(new Vector3(1, 0.74, 1.3).normalize(), distance);
    controls.update();
  }

  function select(entry) {
    if (selected) selected.object.material = selected.material;
    selected = entry;
    selector.value = selected?.object.uuid || '';
    isolate.disabled = !selected;
    if (!selected) isolated = false;
    isolate.setAttribute('aria-pressed', String(isolated));
    isolate.textContent = isolated ? 'Показать все' : 'Изолировать';
    for (const item of entries) item.object.visible = !isolated || item === selected;
    if (selected && !isolated) selected.object.material = accent;
    const props = selected?.object.userData;
    title.textContent = props?.title || selected?.object.name || 'Модуль OAM';
    description.textContent = props?.desc || 'Выберите деталь на модели или в списке.';
  }

  let down;
  canvas.addEventListener('pointerdown', event => {
    if (event.isPrimary && event.button === 0) down = [event.clientX, event.clientY];
  });
  canvas.addEventListener('pointercancel', () => { down = undefined; });
  canvas.addEventListener('pointerup', event => {
    if (!event.isPrimary || !down) return;
    const moved = Math.hypot(down[0] - event.clientX, down[1] - event.clientY);
    down = undefined;
    if (moved > 7) return;
    const box = canvas.getBoundingClientRect();
    pointer.set((event.clientX - box.left) / box.width * 2 - 1, 1 - (event.clientY - box.top) / box.height * 2);
    raycaster.setFromCamera(pointer, camera);
    const target = raycaster.intersectObjects(entries.map(entry => entry.object).filter(object => object.visible), false)[0];
    select(lookup.get(target?.object));
  });
  selector.addEventListener('change', () => {
    select(entries.find(entry => entry.object.uuid === selector.value));
    if (isolated) frameView(new Box3().setFromObject(selected.object));
  });
  isolate.addEventListener('click', () => {
    isolated = !isolated;
    select(selected);
    frameView(isolated ? new Box3().setFromObject(selected.object) : fit);
  });
  reset.addEventListener('click', () => {
    select(undefined);
    frameView(fit);
  });

  function updateControls() {
    play.textContent = playing ? 'Пауза' : direction < 0 ? 'Собрать' : 'Разобрать';
    progress.value = value;
    progress.setAttribute('aria-valuetext', Math.round(value * 100) + '%');
  }
  progress.addEventListener('input', () => {
    playing = false;
    value = Number(progress.value);
    direction = value === 1 ? -1 : 1;
    applyPose(value);
    updateControls();
  });
  play.addEventListener('click', () => {
    playing = !playing;
    lastTime = undefined;
    updateControls();
  });

  function resize() {
    const {clientWidth: width, clientHeight: height} = canvas;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();
  frameView(fit);
  for (const control of [play, progress, reset, selector]) control.disabled = false;
  status.textContent = '';

  renderer.setAnimationLoop(time => {
    if (playing && lastTime !== undefined) {
      value = MathUtils.clamp(value + direction * (time - lastTime) / (1000 * fullDuration), 0, 1);
      if (isolated) selected.object.getWorldPosition(point);
      const previous = isolated ? point.clone() : undefined;
      applyPose(value);
      if (previous) {
        const shift = selected.object.getWorldPosition(point).sub(previous);
        controls.target.add(shift);
        camera.position.add(shift);
      }
      if (value === 0 || value === 1) {
        playing = false;
        direction = value === 1 ? -1 : 1;
      }
      updateControls();
    }
    lastTime = time;
    controls.update();
    renderer.render(scene, camera);
  });
}

start().catch(error => {
  console.error(error);
  status.textContent = '3D-модель не загрузилась. Обновите страницу или откройте ролик ниже.';
});
