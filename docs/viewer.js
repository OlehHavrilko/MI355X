import {
  ACESFilmicToneMapping, Box3, DirectionalLight, HemisphereLight, MathUtils, MeshBasicMaterial,
  PerspectiveCamera, Raycaster, Scene, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const vec = (...xyz) => new Vector3(...xyz);
const ease = (value, start, end) => MathUtils.smoothstep(value, start, end);
const world = object => object.getWorldPosition(vec());
function center(object) {
  object.updateWorldMatrix(true, true);
  return new Box3().setFromObject(object).getCenter(vec());
}
const labels = {
  Silicon: 'Кремниевая подложка', DRAM: 'Слои DRAM', Copper: 'Медные соединения',
  Solder: 'Микроконтакты', SiliconLight: 'Интерпозер', Logic: 'Логика', SRAM: 'Память SRAM',
  Tile: 'Функциональные блоки', Gold: 'Соединения', MFMA: 'Матричные операции',
  LDS: 'Локальная память', MAC_A: 'Вход A', MAC_B: 'Вход B', MAC_C: 'Сумматор',
  Oxide: 'Оксид', GateMetal: 'Затвор', HfO2: 'Диэлектрик', Spacer: 'Спейсер',
  Epi: 'Области истока и стока', Tungsten: 'Контакты', AtomA: 'Атомы кремния A',
  AtomB: 'Атомы кремния B', Bond: 'Связи между атомами',
};

async function main() {
  const canvas = ui.model;
  const renderer = new WebGLRenderer({canvas, antialias: true, alpha: true});
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  const scene = new Scene();
  const camera = new PerspectiveCamera(39, 1, 0.001, 500);
  const controls = new OrbitControls(camera, canvas);
  scene.add(new HemisphereLight(0xe1efff, 0x8592a6, 2.2));
  for (const [color, intensity, position] of [[0xffeedc, 3, [1,2,1]], [0xbedcff, 2, [-1,1,-1]]]) {
    const light = new DirectionalLight(color, intensity);
    light.position.set(...position);
    scene.add(light);
  }

  const loader = new GLTFLoader();
  let loaded = 0;
  const names = ['campus','hall','rack','server','ubb','mi355x','scales'];
  const motionRequest = fetch('./teardown.json').then(response => response.json());
  const models = await Promise.all(names.map(async name => {
    const {scene: model} = await loader.loadAsync('./' + name + '.glb');
    ui.status.textContent = 'Модели Blender · ' + (++loaded) + ' / ' + names.length;
    model.traverse(object => {
      if (object.userData.lod > 0) object.visible = false;
    });
    return model;
  }));
  const motion = await motionRequest;
  const [campus, hall, rack, server, board, gpu, scales] = models;
  const find = (model, name) => {
    const object = model.getObjectByName(name);
    if (!object) throw new Error('Нет узла ' + name);
    return object;
  };
  const micro = ['GPU_S3_hbm','GPU_S5_cu','GPU_S6_mac','GPU_S7_finfet','GPU_S7_lattice']
    .map(name => find(scales, name));
  for (const group of micro) {
    group.traverse(object => {
      if (object.isMesh) object.material.emissiveIntensity = 0.035;
    });
  }
  const groups = [campus, hall, rack, server, board, gpu, ...micro];
  scene.add(...groups);
  hall.position.copy(world(find(campus, 'DC_building_Hall')));
  const bay = find(hall, 'DC_Racks_Mid__RACK_compute_mid_Root__0_0_0');
  rack.position.copy(world(bay));
  const slot = find(rack, 'RACK_Node_04');
  const socket = find(board, 'GPU_ubb_OAM_00');
  const cover = find(server, 'NODE_Cover_Root');
  const hinges = [-1,1].map(side => find(rack, 'RACK_FrontDoor_Hinge_' + side));
  const roof = find(campus, 'DC_RemovableRoof');
  const coverStart = cover.position.clone();
  const roofStart = roof.position.clone();
  for (const group of groups) {
    group.traverse(object => {
      if (object.isMesh && object.material.metalness > 0.45) object.material.metalness = 0.45;
    });
  }
  populate(server, rack, 'RACK_Node_', 4, /^NODE_(Chassis|Cover_Opaque|Front|Bezel)/);
  populate(gpu, board, 'GPU_ubb_OAM_', 0, /^GPU_(OAM_board|HeroColdPlate_(Base|Body|Fitting)|lid$)/);
  const parts = groups.map(group => {
    const list = [];
    group.traverse(object => {
      if (!object.isMesh || !object.visible || object.name === 'DC_Hall_Ceiling') return;
      const key = object.material.name.replace('DC_MAT_GPU_SC_', '');
      const title = labels[key] || object.userData.title || object.name.replaceAll('_', ' ');
      list.push({object, title, material: object.material, base: object.position.clone()});
    });
    return list;
  });
  find(hall,'DC_Hall_Ceiling').visible = false;
  // Keep the other bays populated with shared Blender geometry during the approach.
  function populate(source, parent, prefix, skip, match) {
    const parts = [];
    source.traverse(object => {
      if (object.isMesh && object.visible && match.test(object.name)) parts.push(object);
    });
    for (let i = 0; i < 8; i++) {
      if (i === skip) continue;
      const mount = find(parent, prefix + '0' + i);
      for (const piece of parts) {
        const copy = piece.clone(false);
        piece.updateWorldMatrix(true, false);
        copy.matrix.copy(piece.matrixWorld);
        copy.matrix.decompose(copy.position, copy.quaternion, copy.scale);
        mount.add(copy);
      }
    }
  }
  // Each scale fades independently, including meshes shared by multiple mounts.
  const surfaces = parts.map(list => {
    const local = new Map();
    for (const part of list) {
      if (!local.has(part.material)) {
        const material = part.material.clone();
        local.set(part.material, {material, opacity: material.opacity, transparent: material.transparent});
      }
      part.material = local.get(part.material).material;
      part.object.material = part.material;
    }
    return [...local.values()];
  });
  function fade(index, amount) {
    groups[index].visible = amount > 0;
    if (!amount) return;
    for (const {material, opacity, transparent} of surfaces[index]) {
      const blending = transparent || amount < 1;
      if (blending !== material.transparent) {
        material.transparent = blending;
        material.needsUpdate = true;
      }
      material.opacity = opacity * amount;
    }
  }
  const gpuParts = parts[5];
  const chip = find(gpu, 'GPU_XCD_00');
  const memory = find(gpu, 'GPU_HBM_0_L0');
  function pose(amount) {
    const frame = amount * (motion.frames - 1);
    const i = Math.floor(frame);
    const j = Math.min(i + 1, motion.frames - 1);
    for (const {object, base} of gpuParts) {
      const track = motion.tracks[object.name];
      if (!track) continue;
      object.position.copy(base);
      for (let axis = 0; axis < 3; axis++) {
        object.position.setComponent(axis, base.getComponent(axis) +
          MathUtils.lerp(track[i * 3 + axis], track[j * 3 + axis], frame - i));
      }
    }
  }

  function placeEquipment(t) {
    roof.position.copy(roofStart).addScaledVector(vec(-28,18,-18), ease(t,0,0.58));
    hinges.forEach((hinge, i) => hinge.rotation.y = (i ? 1 : -1) * 1.5 * ease(t, 1.85, 2.32));
    slot.position.z = 0.8 * ease(t, 2.32, 3);
    server.position.copy(world(slot));
    cover.position.copy(coverStart).addScaledVector(vec(0,0.35,-0.35), ease(t, 3, 3.8));
    board.position.copy(world(find(server, 'NODE_UBB_Link')));
    gpu.position.copy(world(socket));
    gpu.quaternion.copy(socket.quaternion);
    pose(ease(t, 5, 6));
  }
  placeEquipment(6);
  const dieCenter = center(chip);
  const memoryCenter = center(memory);
  const microSizes = [0.009, 0.0024, 0.0006, 0.00013, 0.000035];
  const anchors = [memoryCenter, dieCenter, dieCenter, dieCenter, dieCenter];
  micro.forEach((group, i) => {
    group.position.set(0,0,0);
    const size = new Box3().setFromObject(group).getSize(vec()).length();
    group.scale.setScalar(microSizes[i] / size);
    const offset = center(group);
    group.position.copy(anchors[i]).sub(offset);
  });
  const point = (group, x, y, z) => group.position.clone().add(vec(x,y,z));
  const levels = [
    ['Кампус', 'Крыша поднимается, открывая машинный зал.', 0, vec(34,2,-29), 145, [1,1.2,1.45]],
    ['Машинный зал', 'Среди четырёх рядов выбираем вычислительную стойку.', 1, point(hall,10,1,-8), 28, [0.47,1.5,1]],
    ['Стойка', 'Створки открываются. Пятый сервер выезжает по направляющим.', 2, point(rack,0,1,0), 5.5, [0.55,0.38,1]],
    ['Сервер', 'Под крышкой шасси расположена плата ускорителей.', 3, point(server,0,0.09,0), 1.85, [0.55,0.86,1]],
    ['Плата UBB', 'Переходим к первому посадочному месту модуля OAM.', 4, point(board,0,0.015,0), 1.24, [0.28,1.5,1]],
    ['MI355X · OAM', 'Потяните ползунок дальше, чтобы снять охлаждение и открыть корпус.', 5, point(gpu,0,0.012,0), 0.32, [1,0.95,-0.6]],
    ['Разбор MI355X', 'Под холодной плитой видны крышка, память HBM3E и чиплеты.', 5, point(gpu,0,0.043,0), 0.44, [1,0.42,-0.55]],
    ['Память HBM3E', 'Схема стека из 12 слоёв DRAM с вертикальными соединениями.', 6, memoryCenter, 0.017, [0.65,0.55,1]],
    ['Кристалл XCD', 'Рядом с памятью находится вычислительный чиплет.', 5, dieCenter, 0.028, [0.3,1.5,1]],
    ['Вычислительный блок', 'Схема CU с локальной памятью и блоками вычислений.', 7, dieCenter, 0.0044, [0.5,1.4,1]],
    ['Матричное ядро', 'Схема умножения и накопления результата.', 8, dieCenter, 0.0011, [0.5,1.5,1]],
    ['Транзистор FinFET', 'Затвор охватывает ребро полупроводника. Геометрия условная.', 9, dieCenter, 0.00024, [0.6,0.7,1]],
    ['Решётка кремния', 'Схема кристаллической решётки. Выберите атомы или связи.', 10, dieCenter, 0.000068, [0.6,0.55,1]],
  ];
  const end = levels.length - 1;
  const position = levels.map(level => vec(...level[5]).normalize());
  const picker = new Raycaster();
  const highlight = new MeshBasicMaterial({color:0x68dfc7});
  let active = -1, selected, isolated = false, playing = false, t = 0, destination = end;
  let currentParts = [];
  const shell = gpuParts.filter(({object}) => /HeroColdPlate|lid|TIM/i.test(object.name));
  function choose(part) {
    if (selected) selected.object.material = selected.material;
    selected = part;
    if (!selected) isolated = false;
    ui.parts.value = selected?.object.uuid || '';
    ui.isolate.disabled = !selected;
    ui.isolate.textContent = isolated ? 'Показать все' : 'Изолировать';
    ui.info.hidden = !selected;
    ui.info.textContent = selected ? selected.title + ' · ' + (selected.object.userData.desc || levels[active][1]) : '';
    if (selected && !isolated) selected.object.material = highlight;
  }
  function changeLevel(index) {
    if (index === active) return;
    active = index;
    choose(null);
    const [name, caption, group] = levels[index];
    currentParts = parts[group];
    ui.title.textContent = name;
    ui.caption.textContent = caption;
    ui.counter.textContent = (index + 1) + ' / ' + levels.length;
    ui.levels.value = index;
    ui.parts.replaceChildren(new Option('Выберите деталь',''));
    const options = document.createDocumentFragment();
    for (const part of currentParts) options.append(new Option(part.title, part.object.uuid));
    ui.parts.append(options);
  }
  function visibility() {
    const span = (start, stop) => ease(t, start - 0.12, start + 0.12) *
      (1 - ease(t, stop - 0.12, stop + 0.12));
    const weights = [
      span(-1,0.86), span(0.15,1.86), span(1.45,2.92), span(1.9,3.94),
      span(2.75,4.94), span(3.72,6.77) + span(7.45,8.68), span(6.77,7.45),
      span(8.68,9.64), span(9.64,10.64), span(10.64,11.64), span(11.64,13),
    ];
    weights.forEach((weight, i) => fade(i, isolated ? Number(levels[active][2] === i) : weight));
    bay.visible = isolated || t <= 1.45;
    for (const part of shell) part.object.visible = t < 6.35;
    if (isolated) for (const part of currentParts) part.object.visible = part === selected;
  }
  function frame(target, direction, distance) {
    const radius = distance * Math.max(1, 0.92 / camera.aspect);
    controls.target.copy(target);
    camera.position.copy(target).addScaledVector(direction, radius);
    controls.minDistance = radius * 0.012;
    controls.maxDistance = radius * 8;
    camera.near = radius / 1500;
    camera.far = radius * 55;
    camera.setViewOffset(canvas.clientWidth, canvas.clientHeight, 0, canvas.clientHeight * 0.07, canvas.clientWidth, canvas.clientHeight);
    camera.updateProjectionMatrix();
    controls.update();
  }
  function update(value) {
    t = MathUtils.clamp(value,0,end);
    const i = Math.min(Math.floor(t),end-1);
    const a = ease(t-i,0,1);
    const left = levels[i], right = levels[i+1];
    const target = left[3].clone().lerp(right[3], a);
    const distance = left[4] * Math.pow(right[4]/left[4], a);
    placeEquipment(t);
    const thresholds = [0.86,1.65,2.78,3.82,4.8,5.5,6.77,7.45,8.68,9.64,10.64,11.64];
    changeLevel(thresholds.filter(start => t >= start).length);
    visibility();
    frame(target, position[i].clone().lerp(position[i+1],a).normalize(), distance);
    ui.progress.value = t;
    ui.percent.textContent = Math.round(t/end*100) + '%';
    ui.prev.disabled = t === 0;
    ui.next.disabled = t === end;
  }
  function restore() {
    if (isolated) for (const item of currentParts) item.object.visible = true;
    choose(null);
    update(t);
  }
  function pause() {
    playing = false;
    ui.play.textContent = t >= end ? 'Сначала' : t === 0 ? 'Начать' : 'Дальше';
  }
  function travel(goal) {
    restore();
    destination = goal;
    playing = true;
    ui.play.textContent = 'Пауза';
  }
  function inspect(part) {
    pause();
    if (isolated) restore();
    choose(part);
    if (part && !part.object.visible) ui.isolate.click();
  }
  ui.play.onclick = () => {
    if (playing) return pause();
    if (t >= end) { restore(); update(0); }
    travel(end);
  };
  ui.prev.onclick = () => travel(Math.max(0,Math.ceil(t)-1));
  ui.next.onclick = () => travel(Math.min(end,Math.floor(t)+1));
  ui.levels.onchange = () => {
    const goal = Number(ui.levels.value);
    restore();
    update(goal);
    pause();
  };
  ui.progress.oninput = () => {
    const goal = Number(ui.progress.value);
    if (isolated || selected) restore();
    update(goal);
    pause();
  };
  ui.parts.onchange = () => inspect(currentParts.find(part => part.object.uuid === ui.parts.value));
  ui.isolate.onclick = () => {
    if (isolated) return restore();
    isolated = true;
    choose(selected);
    visibility();
    const box = new Box3().setFromObject(selected.object);
    frame(box.getCenter(vec()),position[active],box.getSize(vec()).length()*1.7);
  };
  ui.reset.onclick = () => {pause(); restore();};
  controls.addEventListener('start',pause);
  let down;
  canvas.onpointerdown = event => {
    down = event.isPrimary ? [event.clientX,event.clientY] : null;
  };
  canvas.onpointerup = event => {
    if (!down || Math.hypot(event.clientX-down[0],event.clientY-down[1]) > 6) return;
    const rect = canvas.getBoundingClientRect();
    picker.setFromCamera(new Vector2((event.clientX-rect.left)/rect.width*2-1,1-(event.clientY-rect.top)/rect.height*2),camera);
    const hits = picker.intersectObjects(groups.filter(group => group.visible),true);
    for (const hit of hits) {
      let object = hit.object;
      while (object && object.visible) object = object.parent;
      if (object) continue;
      const part = currentParts.find(item => item.object === hit.object);
      if (part) { inspect(part); break; }
    }
  };
  function resize() {
    renderer.setSize(canvas.clientWidth,canvas.clientHeight,false);
    camera.aspect = canvas.clientWidth/canvas.clientHeight;
    if (!isolated) update(t);
    camera.updateProjectionMatrix();
  }
  levels.forEach(([name],i) => ui.levels.add(new Option(name,i)));
  ui.progress.max = end;
  for (const id of ['play','levels','parts','progress','reset']) ui[id].disabled = false;
  ui.status.hidden = true;
  resize();
  window.addEventListener('resize',resize);
  let last;
  renderer.setAnimationLoop(now => {
    if (playing && last !== undefined) {
      const delta = Math.min(0.25,(now-last)/1000) / (t >= 5 && t < 6 ? 4 : 3.25);
      const remaining = destination-t;
      if (Math.abs(remaining) <= delta) {
        update(destination);
        pause();
      } else update(t + Math.sign(remaining)*delta);
    }
    last = now;
    renderer.render(scene,camera);
  });
}

main().catch(error => {
  console.error(error);
  ui.status.hidden = false;
  ui.status.textContent = 'Ошибка загрузки 3D · ' + error.message;
});
