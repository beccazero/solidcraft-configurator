import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { ThreeMFLoader } from "three/addons/loaders/3MFLoader.js";

export interface Model {
  data: ArrayBuffer;
  /** Models of the same design keep the camera where the user left it. */
  design: string;
}

interface Stage {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  draw: () => void;
  design?: string;
}

function createStage(host: HTMLElement) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.domElement.style.display = "block";
  host.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 10000);
  camera.up.set(0, 0, 1); // CAD is Z-up
  const controls = new OrbitControls(camera, renderer.domElement);
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(1, -2, 3);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2), sun);
  const draw = () => renderer.render(scene, camera);
  controls.addEventListener("change", draw);
  const observer = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = host;
    renderer.setSize(width, height);
    camera.aspect = width / height || 1;
    camera.updateProjectionMatrix();
    draw();
  });
  observer.observe(host);
  const stage: Stage = { scene, camera, controls, draw };
  const dispose = () => {
    observer.disconnect();
    controls.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  };
  return { stage, dispose };
}

function frame({ camera, controls }: Stage, model: THREE.Object3D) {
  const sphere = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere());
  const distance =
    (1.15 * sphere.radius) / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.min(1, camera.aspect);
  controls.target.copy(sphere.center);
  camera.position.set(0.6, -1, 0.8).normalize().multiplyScalar(distance).add(sphere.center);
  camera.near = distance / 100;
  camera.far = distance * 10;
  camera.updateProjectionMatrix();
  controls.update();
}

export function Preview({ model }: { model: Model | null }) {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);

  useEffect(() => {
    const created = createStage(host.current!);
    stage.current = created.stage;
    return () => {
      stage.current = null;
      created.dispose();
    };
  }, []);

  useEffect(() => {
    const current = stage.current;
    if (!current || !model) return;
    const object = new ThreeMFLoader().parse(model.data);
    current.scene.add(object);
    if (current.design !== model.design) frame(current, object);
    current.design = model.design;
    current.draw();
    return () => {
      current.scene.remove(object);
      object.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        node.geometry.dispose();
        [node.material].flat().forEach((material) => material.dispose());
      });
      current.draw();
    };
  }, [model]);

  return <div ref={host} className="h-full w-full overflow-hidden" />;
}
