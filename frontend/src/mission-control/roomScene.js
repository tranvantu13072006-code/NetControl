import {
  BoxGeometry, Color, DataTexture, DirectionalLight, ExtrudeGeometry, HemisphereLight, InstancedMesh, LinearFilter,
  MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry, Scene, Shape,
} from 'three';
import { roomPositions } from './model.js';
import {roomDesign} from '../../../shared/roomLayout.js';

export const roomZones = roomDesign.zones;

const floor = { y: .008, top: .033, width: 24.2, depth: 14.25, z: -.65 };
const overhead = Math.PI / -2;
const materials = {
  charcoal: '#293741', slate: '#3a4751', steel: '#546570', edge: '#172129',
  timber: '#b99d82', timberEdge: '#76604d', fabric: '#414745', foam: '#282f2d',
};

function chamferedBox() {
  const outline = new Shape();
  outline.moveTo(-.4, -.5);
  for (const [x, y] of [[.4, -.5], [.5, -.4], [.5, .4], [.4, .5],
    [-.4, .5], [-.5, .4], [-.5, -.4], [-.4, -.5]]) outline.lineTo(x, y);
  return new ExtrudeGeometry(outline, { depth: 1, bevelEnabled: false }).translate(0, 0, -.5);
}

function shadowMap() {
  const size = 32;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot((x + .5) * 2 / size - 1, (y + .5) * 2 / size - 1);
      const alpha = Math.max(0, 1 - distance) ** 1.6;
      const offset = (y * size + x) * 4;
      pixels.set([255, 255, 255, Math.round(alpha * 255)], offset);
    }
  }
  const map = new DataTexture(pixels, size, size);
  map.minFilter = map.magFilter = LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function buildRoomScene() {
  const scene = new Scene();
  const box = new BoxGeometry(1, 1, 1);
  const pose = new Object3D();
  const tint = new Color();
  const solids = [], shaped = [], lighting = [], shadows = [];
  const display = [], baseLights = [], hitBoxes = [];
  const solid = (color, ...parts) => solids.push({ color, parts });
  const chamfer = (color, ...parts) => shaped.push({ color, parts });
  const glow = (color, ...parts) => lighting.push({ color, parts });
  const shadow = (x, z, width, depth, y = .048) => shadows.push({ parts: [x, y, z, width, depth, 1, overhead] });

  function instances(items, material, geometry = box) {
    const mesh = new InstancedMesh(geometry, material, items.length);
    items.forEach(({ color, parts: [x, y, z, width, height, depth, rx = 0, ry = 0, rz = 0] }, index) => {
      pose.position.set(x, y, z);
      pose.scale.set(width, height, depth);
      pose.rotation.set(rx, ry, rz);
      pose.updateMatrix();
      mesh.setMatrixAt(index, pose.matrix);
      if (color) mesh.setColorAt(index, tint.set(color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    scene.add(mesh);
    return mesh;
  }

  // Cutaway slab and terrazzo-look perimeter. Dark seams mark the room's actual walkable surface.
  solid('#202726', 0, -.42, floor.z, 24.48, .53, 14.53);
  solid('#4c554e', 0, -.189, floor.z, 24.5, .045, 14.55);
  solid('#595a50', 0, -.084, floor.z, 24.35, .18, 14.43);
  const tileShades = ['#a6b4bf','#aebbc6','#b6c2cb','#a2b0bc','#b0bec8'];
  for (let z = 0; z < 8; z++) {
    for (let x = 0; x < 14; x++) {
      const width = floor.width / 14;
      const depth = floor.depth / 8;
      solid(tileShades[(x * 3 + z * 7) % tileShades.length], (x - 6.5) * width, floor.y,
        floor.z + (z - 3.5) * depth, width - .023, .016, depth - .023);
    }
  }
  solid('#a28e70', 0, .045, 6.39, 23.99, .044, .05);

  // Rear acoustic bays and low return wall. Caps, reveals and recessed bars give the shell depth.
  solid(materials.charcoal, 0, 1.51, -7.5, 24.44, 3.12, .28);
  solid('#5b6c7c', 0, 3.075, -7.5, 24.55, .105, .4);
  solid('#6a7b89', 0, .22, -7.32, 24.04, .41, .09);
  solid('#293e50', -12.07, .65, -.42, .29, 1.3, 13.94);
  solid('#657b8b', -12.07, 1.31, -.42, .36, .075, 14.03);
  solid('#82745f', -11.88, .21, -.53, .09, .27, 13.61);
  solid('#394e61', 0, 2.77, -7.3, 23.95, .16, .24);
  glow('#c6e4ed', 0, 2.735, -7.157, 22.2, .022, .034);
  for (const x of [-11.77, -3.6, 3.6, 11.77]) {
    solid('#52697e', x, 1.6, -7.325, .27, 2.83, .18);
    solid('#899caf', x, 1.6, -7.216, .055, 2.71, .05);
  }
  for (const { x, color, carpet } of roomZones) {
    for (const z of [-2.2, 2.5]) {
      solid(carpet, x, floor.top, z, 6.22, .025, 2.4);
      solid('#344757', x, floor.top + .004, z + 1.22, 6.2, .024, .035);
    }
    solid(materials.edge, x, 1.63, -7.29, 6.19, 1.83, .16);
    solid('#3b4d5f', x, 1.63, -7.20, 6.03, 1.67, .035);
    for (let i = -12; i <= 12; i++) {
      solid(i % 3 === 0 ? '#677a8d' : '#4a5f73', x + i * .225, 1.66, -7.159, .064, 1.52, .05);
    }
    solid(materials.timberEdge, x, .765, -7.18, 6.04, .07, .15);
    solid(materials.steel, x, 2.53, -7.196, 6.12, .085, .19);
    solid(materials.charcoal, x, 2.25, -7.101, 1.58, .36, .08);
    glow(color, x, 2.106, -7.052, 1.43, .026, .027);
    glow(color, x, .060, 4.75, 2.35, .017, .055);
  }

  // Each instance set follows roomPositions so live status and raycast IDs share the exact order.
  for (const { x, z } of roomPositions) {
    shadow(x + .055, z, 1.57, 1.35);
    shadow(x + .07, z + 1.02, 1.1, 1.22);
    const m = materials;

    solid(m.timberEdge, x, .751, z, 1.09, .086, .89);
    chamfer(m.timber, x, .805, z, 1.12, .913, .065, overhead);
    solid('#d3a774', x, .804, z + .453, .97, .024, .012);
    solid(m.edge, x, .695, z - .306, .98, .10, .146);
    solid(m.steel, x, .626, z - .09, .64, .035, .32);
    for (const side of [-1, 1]) {
      const leg = x + side * .454;
      solid(m.charcoal, leg, .39, z - .28, .065, .68, .075);
      solid(m.charcoal, leg, .39, z + .299, .065, .68, .075);
      solid(m.steel, leg, .065, z + .004, .074, .050, .665);
    }

    const monitorZ = z - .127;
    chamfer(m.edge, x, 1.285, monitorZ, .815, .476, .083);
    chamfer('#414d4b', x, 1.285, monitorZ + .043, .781, .438, .018);
    solid(m.edge, x, .963, monitorZ - .035, .063, .251, .076);
    chamfer(m.slate, x, .852, monitorZ, .277, .165, .021, overhead);
    display.push({ parts: [x, 1.3, monitorZ + .054, .728, .365, .012] });
    solid('#7e8782', x + .30, 1.096, monitorZ + .057, .035, .009, .01);

    solid('#463b30', x + .025, .841, z + .254, .767, .014, .318);
    chamfer(m.charcoal, x - .07, .868, z + .253, .479, .162, .036, overhead);
    for (const offset of [-.043, -.005, .035]) {
      solid('#818783', x - .07, .890, z + .253 + offset, .396, .009, .019);
    }
    chamfer('#565e59', x + .328, .877, z + .242, .093, .134, .031, overhead);
    solid(m.edge, x + .328, .894, z + .23, .010, .005, .043);

    const tower = x + .30;
    chamfer(m.edge, tower, .331, z - .12, .253, .545, .5);
    solid(m.steel, tower, .331, z + .132, .208, .458, .027);
    for (const offset of [-.093, -.051, -.009, .033]) {
      solid('#222b27', tower, .27 + offset, z + .148, .143, .016, .01);
    }
    baseLights.push({ parts: [tower, .507, z + .151, .113, .016, .016] });

    const chair = z + .984;
    chamfer(m.foam, x, .458, chair, .509, .53, .11, overhead);
    chamfer(m.fabric, x, .506, chair - .022, .483, .46, .07, overhead);
    chamfer(m.foam, x, .762, chair + .22, .52, .449, .101, .14);
    chamfer(m.fabric, x, .768, chair + .158, .437, .36, .052, .14);
    solid(m.charcoal, x, .381, chair + .17, .088, .236, .064);
    solid(m.steel, x, .265, chair, .074, .292, .074);
    for (const angle of [Math.PI / 4, -Math.PI / 4]) {
      solid(m.charcoal, x, .122, chair, .59, .048, .048, 0, angle);
    }
    for (const side of [-1, 1]) {
      solid(m.slate, x + side * .26, .584, chair, .046, .162, .045);
      solid(m.foam, x + side * .26, .671, chair - .016, .079, .035, .27);
    }
    hitBoxes.push({ parts: [x, .803, z + .359, 1.135, 1.56, 1.75] });
  }

  // Validated academic virtual facilities never enter customer machine counts.
  const entrance=roomDesign.facilities.find(f=>f.id==='main_entrance').display;
  for(const side of [-1,1]){solid('#344653',entrance.x+side*1.08,1.0,entrance.z,.20,2.0,.25);glow('#e7c590',entrance.x+side*1.08,1.50,entrance.z+.14,.08,.36,.03);}
  solid('#344653',entrance.x,2.0,entrance.z,2.35,.18,.27);
  instances([{parts:[entrance.x,1.0,entrance.z,1.95,1.75,.06]}],new MeshStandardMaterial({color:'#9bd8ee',transparent:true,opacity:.3,roughness:.18,metalness:.1,depthWrite:false}));
  solid('#426576',entrance.x,.06,entrance.z+.05,2.3,.04,.48);
  solid('#c5d8d2',entrance.x,1.0,entrance.z+.04,.04,1.6,.04);solid('#e8bd7a',entrance.x-.14,.95,entrance.z+.08,.035,.48,.025);solid('#e8bd7a',entrance.x+.14,.95,entrance.z+.08,.035,.48,.025);
  const counter=roomDesign.facilities.find(f=>f.id==='staff_counter').display;
  chamfer('#72503a',counter.x,.57,counter.z,5.2,.94,.98,overhead);solid('#25343e',counter.x,.68,counter.z,5.0,1.20,.88);
  for(let i=-10;i<=10;i++)solid('#a27650',counter.x+i*.23,.57,counter.z+.46,.10,.9,.025);
  chamfer('#cda675',counter.x,1.27,counter.z,5.35,1.08,.12,overhead);glow('#edb66d',counter.x,.10,counter.z+.51,4.9,.03,.025);
  for(const x of [counter.x-1.15,counter.x+1.15]){solid('#1d2931',x,1.57,counter.z-.12,.65,.42,.08);solid('#80c6d3',x,1.57,counter.z-.068,.58,.34,.012);solid('#48555c',x,1.38,counter.z-.13,.05,.18,.08);}
  chamfer('#17354c',counter.x,.75,counter.z+.48,3.5,.44,.045);glow('#a0f0e8',counter.x,.51,counter.z+.51,3.3,.025,.025);
  for(const x of [counter.x-1.15,counter.x+1.15]){solid('#233a50',x,1.345,counter.z+.15,.65,.035,.21);solid('#516b80',x,.80,counter.z-.50,.56,.65,.12);solid('#223b50',x,.46,counter.z-.42,.56,.08,.48);}
  solid('#23374c',counter.x+2.0,1.4,counter.z+.18,.23,.23,.25);glow('#8ff1e5',counter.x+2.0,1.53,counter.z+.25,.16,.02,.09);
  const wc=roomDesign.facilities.find(f=>f.id==='restroom').display;
  solid('#41515a',wc.x,1.25,-6.08,1.8,2.5,2.1);solid('#788076',wc.x,2.53,-6.08,1.9,.12,2.2);
  solid('#273943',wc.x,.99,-4.98,1.04,1.98,.12);solid('#79684f',wc.x,1.0,-4.90,.84,1.78,.06);glow('#ebca8a',wc.x,2.13,-4.90,.75,.035,.04);
  for(const x of [wc.x-.15,wc.x+.15]){solid('#edf5ff',x,1.28,-4.853,.075,.075,.025);solid('#edf5ff',x,1.10,-4.85,.09,.20,.025);solid('#edf5ff',x-.027,.94,-4.85,.025,.12,.025);solid('#edf5ff',x+.027,.94,-4.85,.025,.12,.025);}
  for(const {x,z} of roomDesign.plants){solid('#d1ccc0',x,.18,z,.46,.35,.46);solid('#568b70',x,.70,z,.18,.85,.18);for(const [dx,dz] of [[-.22,0],[.22,0],[0,.21],[0,-.21]])chamfer('#6eaa83',x+dx,.91,z+dz,.44,.44,.15,overhead);}

  const surfaces = new MeshStandardMaterial({ roughness: .79, metalness: .045 });
  instances(solids, surfaces);
  instances(shaped, surfaces, chamferedBox());
  instances(lighting, new MeshBasicMaterial({ toneMapped: false }));
  shadow(.18, -.35, 31, 18.8, -.692);
  instances(shadows, new MeshBasicMaterial({
    color: '#080c0c', map: shadowMap(), transparent: true, opacity: .67, depthWrite: false, toneMapped: false,
  }), new PlaneGeometry());
  const statusMaterial = new MeshBasicMaterial({ toneMapped: false });
  const monitors = instances(display, statusMaterial);
  const indicators = instances(baseLights, statusMaterial);
  const deviceMarkers = instances(roomPositions.map(({ x, z }) => ({ parts: [x + .40, .82, z + .31, .11, .032, .08] })), statusMaterial);
  deviceMarkers.visible = false;
  const hitMesh = instances(hitBoxes, new MeshBasicMaterial());
  hitMesh.visible = false;
  const facilityHitMesh=instances([
    {parts:[entrance.x,1.0,entrance.z,2.35,2.1,.55]},
    {parts:[counter.x,.75,counter.z,5.4,1.5,1.15]},
    {parts:[wc.x,1.25,-6.08,1.9,2.6,2.15]},
  ],new MeshBasicMaterial());facilityHitMesh.visible=false;

  const corners = [];
  for (const side of [-1, 1]) {
    for (const z of [-.493, 1.337]) {
      corners.push({ parts: [side * .443, .072, z, .242, .024, .028] });
      corners.push({ parts: [side * .551, .072, z + (z < 0 ? .11 : -.11), .028, .024, .242] });
    }
  }
  const selected = instances(corners, new MeshBasicMaterial({ color: '#d7edb9', toneMapped: false }));
  selected.visible = false;

  scene.add(new HemisphereLight('#e6efff', '#516980', 1.65));
  const key = new DirectionalLight('#ffffff', 2.3);
  key.position.set(-8, 12, 13);
  scene.add(key);
  const rim = new DirectionalLight('#ccdeff', 1.2);
  rim.position.set(10, 7, -11);
  scene.add(rim);
  return { scene, monitors, indicators, deviceMarkers, hitMesh, facilityHitMesh, selected };
}

export function disposeRoomScene(scene) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  scene.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);
    if (object.material) {
      materials.add(object.material);
      if (object.material.map) textures.add(object.material.map);
    }
    if (object.isInstancedMesh) object.dispose();
  });
  geometries.forEach(geometry => geometry.dispose());
  materials.forEach(material => material.dispose());
  textures.forEach(texture => texture.dispose());
}
