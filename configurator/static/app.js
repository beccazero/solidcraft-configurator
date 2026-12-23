import * as THREE from 'three';
import { OrbitControls } from './vendor/controls/OrbitControls.js';
import { ThreeMFLoader } from './vendor/loaders/3MFLoader.js';

const $ = (id) => document.getElementById(id);
const view = $('view');

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(window.devicePixelRatio);
view.append(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 10000);
camera.up.set(0, 0, 1); // CAD is Z-up
const controls = new OrbitControls(camera, renderer.domElement);
scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2));
const sun = new THREE.DirectionalLight(0xffffff, 1.5);
sun.position.set(1, -2, 3);
scene.add(sun);
const draw = () => renderer.render(scene, camera);
controls.addEventListener('change', draw);
new ResizeObserver(() => {
  const { clientWidth: w, clientHeight: h } = view;
  renderer.setSize(w, h);
  camera.aspect = w / h || 1;
  camera.updateProjectionMatrix();
  draw();
}).observe(view);

let model = null;
let parameters = [];
let latest = 0; // newest request; older replies are dropped

function status(text, error = false) {
  $('status').textContent = text;
  $('status').className = error ? 'error' : '';
}

async function request(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || `request failed (${response.status})`);
  }
  return response;
}

const designUrl = () => `api/designs/${encodeURIComponent($('design').value)}`;

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function field(p) {
  let input;
  if (p.type === 'choice') {
    input = element('select', {}, ...p.choices.map((c) => element('option', { value: c, textContent: c })));
  } else if (p.type === 'number') {
    input = element('input', { type: 'number', step: 'any', required: true });
    if (p.min !== undefined) input.min = p.min;
    if (p.max !== undefined) input.max = p.max;
  } else {
    input = element('input', { type: 'text', maxLength: 200, required: true });
  }
  input.name = p.name;
  input.value = p.default;
  const unit = p.unit && p.unit !== 'text' ? ` (${p.unit})` : '';
  const low = p.min ?? p.min_expression;
  const high = p.max ?? p.max_expression;
  const range = low !== undefined || high !== undefined ? `${low ?? ''} to ${high ?? ''}. ` : '';
  return element('label', { className: 'field' }, p.name + unit, input,
    element('span', { className: 'hint', textContent: range + p.comment }));
}

// Only changed values are sent, so an untouched design builds exactly as saved.
function values() {
  const changed = {};
  for (const p of parameters) {
    const raw = $('form').elements.namedItem(p.name).value;
    const value = p.type === 'text' ? raw : Number(raw);
    if (value !== p.default) changed[p.name] = value;
  }
  return changed;
}

const build = (url, body, format) => request(`${url}/build`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ values: body, format }),
}).then((r) => r.blob());

function show(object, refit) {
  if (model) {
    scene.remove(model);
    model.traverse((n) => { n.geometry?.dispose(); [n.material].flat().forEach((m) => m?.dispose()); });
  }
  model = object;
  scene.add(model);
  if (refit) {
    const sphere = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere());
    const distance = 1.15 * sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))
      / Math.min(1, camera.aspect);
    controls.target.copy(sphere.center);
    camera.position.set(0.6, -1, 0.8).normalize().multiplyScalar(distance).add(sphere.center);
    camera.near = distance / 100;
    camera.far = distance * 10;
    camera.updateProjectionMatrix();
    controls.update();
  }
  draw();
}

async function preview(refit = false) {
  if (!$('form').reportValidity()) return;
  const id = ++latest;
  status('Building…');
  view.classList.add('stale');
  try {
    const blob = await build(designUrl(), values(), '3mf');
    const object = new ThreeMFLoader().parse(await blob.arrayBuffer());
    if (id !== latest) return;
    show(object, refit);
    view.classList.remove('stale');
    status('');
  } catch (error) {
    if (id === latest) status(error.message, true); // the stale preview stays dimmed
  }
}

async function load() {
  const id = ++latest;
  status('Loading…');
  parameters = [];
  $('fields').replaceChildren();
  if (model) model.visible = false;
  draw();
  try {
    const design = await (await request(designUrl())).json();
    if (id !== latest) return;
    parameters = design.parameters;
    $('fields').replaceChildren(...parameters.map(field));
    await preview(true);
    if (id + 1 === latest && !parameters.length && !$('status').textContent) status('This design has no starred parameters.');
  } catch (error) {
    if (id === latest) status(error.message, true);
  }
}

$('design').addEventListener('change', load);
$('form').addEventListener('submit', (e) => { e.preventDefault(); preview(); });
$('form').addEventListener('change', () => preview());
$('reset').addEventListener('click', () => {
  $('fields').replaceChildren(...parameters.map(field));
  preview();
});
$('downloads').addEventListener('click', async (e) => {
  const format = e.target.dataset.format;
  if (!format || !$('form').reportValidity()) return;
  const name = $('design').value;
  e.target.disabled = true;
  try {
    const href = URL.createObjectURL(await build(designUrl(), values(), format));
    element('a', { href, download: `${name}.${format}` }).click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  } catch (error) {
    status(error.message, true);
  } finally {
    e.target.disabled = false;
  }
});

try {
  const designs = await (await request('api/designs')).json();
  if (!designs.length) throw new Error('No .sc files in the designs folder.');
  $('design').append(...designs.map((d) => element('option', { value: d.id, textContent: d.id })));
  await load();
} catch (error) {
  status(error.message, true);
}
