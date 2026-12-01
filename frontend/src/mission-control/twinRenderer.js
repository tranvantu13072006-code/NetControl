import { BoxGeometry, Color, InstancedMesh, MathUtils, Matrix4, Mesh, MeshBasicMaterial, RingGeometry, DoubleSide, NeutralToneMapping, Object3D, OrthographicCamera, Quaternion, Raycaster, SRGBColorSpace, Vector2, Vector3, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { machineKey, missionStates, roomPositions } from './model.js';
import { buildRoomScene, disposeRoomScene, roomZones } from './roomScene.js';
import { agentDisplay, noAgentDevices } from './agentPresentation.js';
import {roomDesign} from '../../../shared/roomLayout.js';
import {designRoute} from '../../../shared/roomRouting.js';

const origin = new Vector3(0, 1.07, -.65);
const overview = new Vector3(12, 20, 28);
// The floor plinth and cutaway walls define the room's visible extent.
const roomCorners = [-12.28, 12.28].flatMap(x => [
  [x, -.69, -7.7], [x, -.69, 6.64], [x, 3.14, -7.7],
  ...(x < 0 ? [[x, 1.35, 6.64]] : []),
].map(point => new Vector3(...point).sub(origin)));
const filteredColor = new Color('#172020');
const colors = Object.fromEntries(Object.entries(missionStates).map(([id, state]) => [id, new Color(state.color)]));
const screenTint = { available: .43, busy: .50, soon: .33, disconnected: .34, offline: .97, browser: .72, unknown: .90, unregistered: 1 };
const screenColors = Object.fromEntries(Object.entries(colors).map(([id, color]) => [id, color.clone().lerp(filteredColor, screenTint[id])]));
const indicatorTint = new Set(['offline', 'unregistered', 'unknown']);
const alertStates = new Set(['disconnected', 'soon']);
const byId = new Map(roomPositions.map(position => [position.machineId, position]));
const seatLabels = roomPositions.map(({ machineId, x, z }) => ({ machineId, key: machineKey(machineId), point: new Vector3(x, 1.585, z - .10) }));
const zoneLabels = roomZones.map(({ id, x }) => ({ id, point: new Vector3(x, 2.30, -7.02) }));
const labelSize = {
  zone: { width: 82, height: 26 },
  facility: { width: 154, height: 26 },
  id: { width: 51, height: 23 },
  alert: { width: 126, height: 42 },
  detail: { width: 146, height: 54 },
};

export function createTwinRenderer({ host, canvas, labels, onSelect, onFacility, onUnavailable }) {
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
  if (!context) throw new Error('WebGL2 unavailable');
  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.toneMapping = NeutralToneMapping;
  renderer.outputColorSpace = SRGBColorSpace;
  const { scene, monitors, indicators, deviceMarkers, hitMesh, facilityHitMesh, selected } = buildRoomScene();
  const path=new InstancedMesh(new BoxGeometry(1,1,1),new MeshBasicMaterial({color:'#75f5e1',transparent:true,opacity:.92,depthTest:false}),64),pathPose=new Object3D();path.visible=false;path.count=0;path.renderOrder=10;scene.add(path);
  const destinationMarker=new Mesh(new RingGeometry(.32,.5,32),new MeshBasicMaterial({color:'#a78bfa',side:DoubleSide,depthTest:false}));destinationMarker.rotation.x=-Math.PI/2;destinationMarker.visible=false;destinationMarker.renderOrder=11;scene.add(destinationMarker);
  const markerTransforms = roomPositions.map((_, index) => {
    const transform = new Matrix4();
    deviceMarkers.getMatrixAt(index, transform);
    return transform;
  });
  const hiddenMarker = new Matrix4().makeScale(0, 0, 0);
  const markerColor = new Color();
  let devices = noAgentDevices;
  const markerStates = new Array(roomPositions.length);
  const camera = new OrthographicCamera(-12, 12, 8, -8, .1, 110);
  camera.position.copy(overview);
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(origin);
  controls.minPolarAngle = .36;
  controls.maxPolarAngle = 1.16;
  controls.minAzimuthAngle = -.84;
  controls.maxAzimuthAngle = .94;
  controls.minZoom = .72;
  controls.maxZoom = 4.2;
  controls.maxTargetRadius = 19;
  controls.update();

  const seats = seatLabels.map(label => ({ ...label, element: labels.querySelector(`[data-seat-label="${label.machineId}"]`) }));
  const zones = zoneLabels.map(label => ({ ...label, element: labels.querySelector(`[data-zone-label="${label.id}"]`) }));
  const facilities=roomDesign.facilities.map(({id,display})=>({id,point:new Vector3(display.x,display.y,display.z),element:labels.querySelector(`[data-facility-label="${id}"]`)}));
  const pointer = new Vector2(), point = new Vector3(), ray = new Raycaster(), inverseRotation = new Quaternion();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let width = 0, height = 0, frame = 0, tween = null, pressed = null, hoveredId = null, selection = null;
  let fullPixelRatio = 1, interacting = false;
  let motionPixelBudget = 240_000, lastTweenFrame = null, slowTweenFrames = 0;
  let hoverFrame = 0, hoverPointer = null;
  let matching = new Set();
  let rowsByKey = new Map();
  let disposed = false;

  function projectLabel(entry, kind, priority, offsetY = 0) {
    if (!kind) { entry.element.hidden = true; return null; }
    point.copy(entry.point).project(camera);
    const anchorX = (point.x + 1) * width / 2;
    const anchorY = (1 - point.y) * height / 2 + offsetY;
    if (point.z <= -1 || point.z >= 1 || anchorX < 0 || anchorX > width || anchorY < 0 || anchorY > height) {
      entry.element.hidden = true;
      return null;
    }
    return { entry, kind, priority, anchorX, anchorY, depth: point.z };
  }

  function placeLabel({ entry, kind, anchorX, anchorY }, occupied) {
    const size = labelSize[kind];
    const half = size.width / 2;
    const x = MathUtils.clamp(anchorX, half + 8, width - half - 8);
    const lift = kind === 'zone' || kind === 'id' || kind === 'facility' ? 0 : 10;
    const offsets = [lift, lift + size.height + 5, lift + 2 * (size.height + 5)];
    for (const offset of offsets) {
      const bottom = anchorY - offset;
      const bounds = { left: x - half, right: x + half, top: bottom - size.height, bottom };
      if (bounds.top < 8 || bottom > height - 8 || occupied.some(other =>
        bounds.left < other.right + 4 && bounds.right > other.left - 4 && bounds.top < other.bottom + 4 && bounds.bottom > other.top - 4)) continue;
      occupied.push(bounds);
      entry.element.hidden = false;
      entry.element.dataset.labelKind = kind;
      entry.element.style.transform = `translate3d(${x}px,${bottom}px,0) translate(-50%,-100%)`;
      if (entry.machineId) {
        entry.element.dataset.hovered = String(entry.machineId === hoveredId);
        entry.element.dataset.raised = String(offset > 0);
        entry.element.style.setProperty('--mc-stem', `${offset}px`);
        entry.element.style.setProperty('--mc-stem-x', `${anchorX - x}px`);
      }
      return;
    }
    entry.element.hidden = true;
  }

  function showLabels() {
    const pixelsPerUnit = width * camera.zoom / (camera.right - camera.left);
    const showIds = camera.zoom >= 1.32 && pixelsPerUnit >= 42;
    const showZones = camera.zoom < 1.9;
    const visible = zones.map(entry => projectLabel(entry, showZones ? 'zone' : null, 3));
    for(const entry of facilities)visible.push(projectLabel(entry,'facility',2));
    for (const entry of seats) {
      if (!matching.has(entry.key)) {
        entry.element.hidden = true;
        continue;
      }
      const row = rowsByKey.get(entry.key);
      const alert = alertStates.has(row?.status) || devices.get(entry.machineId)?.activeLoss || row?.operation;
      const selected = entry.key === selection;
      const hovered = entry.machineId === hoveredId;
      const kind = selected || hovered ? 'detail' : alert ? 'alert' : showIds ? 'id' : null;
      const priority = selected ? 0 : hovered ? 1 : alert ? 2 : 4;
      visible.push(projectLabel(entry, kind, priority));
    }
    const occupied = [];
    visible.filter(Boolean).sort((a, b) => a.priority - b.priority || a.depth - b.depth)
      .forEach(label => placeLabel(label, occupied));
  }

  function draw(time) {
    frame = 0;
    if (!width || !height || disposed) return;
    if (tween) {
      // Only count animation frames, where another frame is expected without new input.
      slowTweenFrames = lastTweenFrame !== null && time - lastTweenFrame > 34 ? slowTweenFrames + 1 : 0;
      if (slowTweenFrames >= 2) motionPixelBudget = 122_000;
      lastTweenFrame = time;
      const progress = Math.min(1, Math.max(0, (time - tween.startedAt) / 340));
      const ease = 1 - (1 - progress) ** 3;
      camera.position.lerpVectors(tween.fromPosition, tween.position, ease);
      controls.target.lerpVectors(tween.fromTarget, tween.target, ease);
      camera.zoom = tween.fromZoom + (tween.zoom - tween.fromZoom) * ease;
      camera.updateProjectionMatrix();
      controls.update();
      if (progress < 1) schedule();
      else cancelTween();
    }
    try {
      setProjection();
      setResolution();
      renderer.render(scene, camera);
    } catch {
      onUnavailable();
      return;
    }
    showLabels();
  }

  function schedule() {
    if (!disposed && !frame) frame = requestAnimationFrame(draw);
  }

  function setResolution() {
    const motionRatio = Math.max(.45, Math.min(fullPixelRatio * .7, Math.sqrt(motionPixelBudget / (width * height))));
    const ratio = tween || interacting ? motionRatio : fullPixelRatio;
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
  }

  function setProjection() {
    const aspect = width / height;
    let halfHeight = Math.max(8.15, 15.35 / aspect);
    inverseRotation.copy(camera.quaternion).invert();
    for (const corner of roomCorners) {
      point.copy(corner).applyQuaternion(inverseRotation);
      halfHeight = Math.max(halfHeight, Math.abs(point.y) + .48, (Math.abs(point.x) + .48) / aspect);
    }
    if (camera.top === halfHeight && camera.right === halfHeight * aspect) return;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.left = -halfHeight * aspect;
    camera.right = halfHeight * aspect;
    camera.updateProjectionMatrix();
  }

  function resize() {
    width = host.clientWidth;
    height = host.clientHeight;
    if (!width || !height) return;
    setProjection();
    fullPixelRatio = Math.max(.8, Math.min(window.devicePixelRatio || 1, 1.45, Math.sqrt(970_000 / (width * height))));
    setResolution();
    renderer.setSize(width, height, false);
    schedule();
  }

  function update(rows, matches, key) {
    selection = key;
    matching = matches;
    if (hoveredId && !matching.has(machineKey(hoveredId))) clearHover();
    rowsByKey = new Map(rows.map(row => [row.key, row]));
    let selectionIndex = -1;
    rows.forEach((row, index) => {
      const visible = matching.has(row.key);
      monitors.setColorAt(index, visible ? screenColors[row.status] : filteredColor);
      const indicator = indicatorTint.has(row.status) ? screenColors[row.status] : colors[row.status];
      indicators.setColorAt(index, visible ? indicator : filteredColor);
      if (matching.has(row.key) && row.key === key) selectionIndex = index;
    });
    monitors.instanceColor.needsUpdate = true;
    indicators.instanceColor.needsUpdate = true;
    selected.visible = selectionIndex >= 0;
    if (selected.visible) {
      const position = roomPositions[selectionIndex];
      selected.position.set(position.x, 0, position.z);
    }
    schedule();
  }

  function updateAgents(agents, matches) {
    devices = agents;
    let changed = false;
    roomPositions.forEach(({ machineId }, index) => {
      const device = matches.has(machineKey(machineId)) ? agents.get(machineId) : null;
      const signature = device ? `${device.presence}:${device.activeLoss}` : null;
      if (signature === markerStates[index]) return;
      markerStates[index] = signature;
      changed = true;
      deviceMarkers.setMatrixAt(index, device ? markerTransforms[index] : hiddenMarker);
      if (device) deviceMarkers.setColorAt(index, markerColor.set(agentDisplay(device).color));
    });
    if (!changed) return;
    deviceMarkers.visible = markerStates.some(Boolean);
    deviceMarkers.instanceMatrix.needsUpdate = true;
    if (deviceMarkers.instanceColor) deviceMarkers.instanceColor.needsUpdate = true;
    schedule();
  }

  function cancelTween() {
    tween = null;
    lastTweenFrame = null;
    slowTweenFrames = 0;
  }

  function goTo(target, position, zoom) {
    cancelTween();
    clearHover();
    if (target.equals(controls.target) && position.equals(camera.position) && zoom === camera.zoom) return;
    if (!reducedMotion.matches) {
      tween = { target, position, zoom, fromTarget: controls.target.clone(), fromPosition: camera.position.clone(),
        fromZoom: camera.zoom, startedAt: performance.now() };
    } else {
      camera.position.copy(position);
      controls.target.copy(target);
      camera.zoom = zoom;
      camera.updateProjectionMatrix();
      controls.update();
    }
    schedule();
  }

  function lookAt(x, z, zoom) {
    const target = new Vector3(x, .45, z);
    const position = target.clone().add(camera.position).sub(controls.target);
    goTo(target, position, zoom);
  }
  function reset() { goTo(origin, overview, 1); }
  function focus(machineId) {
    const seat = byId.get(machineId);
    if (!seat) return;
    const target = new Vector3(seat.x, .81, seat.z + .30);
    const angle = MathUtils.clamp(controls.getAzimuthalAngle(), -.44, .55);
    const position = target.clone().add(new Vector3(Math.sin(angle) * 27, 13.5, Math.cos(angle) * 27));
    const zoom = MathUtils.clamp((camera.right - camera.left) / 10.5, 1.6, controls.maxZoom);
    goTo(target, position, zoom);
  }
  function focusZone(zoneId) {
    const zone = roomZones.find(entry => entry.id === zoneId);
    if (zone) lookAt(zone.x, -.4, 1.65);
    else reset();
  }
  function focusFacility(id){const facility=roomDesign.facilities.find(f=>f.id===id);if(facility)lookAt(facility.display.x,facility.display.z,1.6);}
  function showDesignRoute(machineId,destination){
    const route=machineId&&destination?designRoute('seat:'+machineId,destination,{allowUnverifiedDesign:true}):null;
    showSpatial({route:route?.ok?route.points:[],destination:roomDesign.facilities.find(f=>f.id===destination)});return route;
  }
  function showSpatial({route=[],destination}={}){
    path.visible=route.length>1;
    if(path.visible){let count=0;for(let i=1;i<route.length&&count<64;i++){
      const a=route[i-1],b=route[i],dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);if(length<.001)continue;
      pathPose.position.set((a.x+b.x)/2,.12,(a.z+b.z)/2);pathPose.rotation.set(0,-Math.atan2(dz,dx),0);pathPose.scale.set(length,.025,.11);pathPose.updateMatrix();path.setMatrixAt(count++,pathPose.matrix);
    }path.count=count;path.instanceMatrix.needsUpdate=true;}
    destinationMarker.visible=Number.isFinite(destination?.x)&&Number.isFinite(destination?.z);
    if(destinationMarker.visible)destinationMarker.position.set(destination.x,.15,destination.z);
    schedule();
  }
  function rotate(direction) {
    const offset = camera.position.clone().sub(controls.target);
    const angle = Math.max(controls.minAzimuthAngle, Math.min(controls.maxAzimuthAngle, controls.getAzimuthalAngle() + direction * .24));
    const radius = Math.hypot(offset.x, offset.z);
    offset.x = Math.sin(angle) * radius;
    offset.z = Math.cos(angle) * radius;
    goTo(controls.target.clone(), offset.add(controls.target), camera.zoom);
  }
  function zoom(factor) {
    const next = Math.max(controls.minZoom, Math.min(controls.maxZoom, camera.zoom * factor));
    goTo(controls.target.clone(), camera.position.clone(), next);
  }

  function pick(event) {
    const rect = canvas.getBoundingClientRect();
    pointer.set((event.clientX - rect.left) * 2 / rect.width - 1, 1 - (event.clientY - rect.top) * 2 / rect.height);
    ray.setFromCamera(pointer, camera);
    const hit = ray.intersectObject(hitMesh).find(item => matching.has(machineKey(roomPositions[item.instanceId].machineId)));
    const facility=ray.intersectObject(facilityHitMesh)[0];
    if(facility&&(!hit||facility.distance<hit.distance))return {kind:'facility',id:roomDesign.facilities[facility.instanceId].id};
    return hit ? {kind:'machine',id:roomPositions[hit.instanceId].machineId} : null;
  }
  function start(event) {
    cancelTween();
    clearHover();
    pressed = event.isPrimary && event.button === 0 ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
  }
  function setHovered(target) {
    const id=target?.kind==='machine'?target.id:null;
    if (id === hoveredId && canvas.style.cursor===(target?'pointer':'grab')) return;
    hoveredId = id;
    canvas.style.cursor = target ? 'pointer' : 'grab';
    if (width && height) showLabels();
  }
  function clearHover() {
    cancelAnimationFrame(hoverFrame);
    hoverFrame = 0;
    hoverPointer = null;
    setHovered(null);
  }
  function move(event) {
    if (pressed || interacting || tween || event.pointerType === 'touch') return;
    hoverPointer = { clientX: event.clientX, clientY: event.clientY };
    if (hoverFrame) return;
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = 0;
      if (hoverPointer) setHovered(pick(hoverPointer));
    });
  }
  function stop(event) {
    if (pressed?.id === event.pointerId && Math.hypot(pressed.x - event.clientX, pressed.y - event.clientY) <= 6) {
      const target = pick(event);
      if(target?.kind==='machine')onSelect(machineKey(target.id));
      else if(target?.kind==='facility')onFacility?.(target.id);
    }
    pressed = null;
  }
  function cancel() { pressed = null; }
  function lost(event) { event.preventDefault(); onUnavailable(); }
  function beginInteraction() { interacting = true; cancelTween(); clearHover(); }
  function endInteraction() { interacting = false; schedule(); }

  const handlers = [['pointerdown', start], ['pointermove', move], ['pointerup', stop],
    ['pointercancel', cancel], ['pointerleave', clearHover], ['webglcontextlost', lost]];
  handlers.forEach(([event, callback]) => canvas.addEventListener(event, callback));
  controls.addEventListener('start', beginInteraction);
  controls.addEventListener('change', schedule);
  controls.addEventListener('end', endInteraction);
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  return {
    update, updateAgents, focus, focusZone, focusFacility, showDesignRoute, showSpatial, focusPoint:(x,z)=>lookAt(x,z,1.7), reset, rotate, zoom,
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(hoverFrame);
      observer.disconnect();
      handlers.forEach(([event, callback]) => canvas.removeEventListener(event, callback));
      controls.removeEventListener('start', beginInteraction);
      controls.removeEventListener('change', schedule);
      controls.removeEventListener('end', endInteraction);
      controls.dispose();
      disposeRoomScene(scene);
      renderer.dispose();
      // Strict Mode replays effects on the same canvas. Release only a detached context.
      queueMicrotask(() => { if (!canvas.isConnected) renderer.forceContextLoss(); });
    },
  };
}
