// A three.js scene that uses every feature the renderers support, to check
// that GpuRenderer draws the same as SoftwareRenderer.
import * as THREE from "three";
import { createTexture } from "../../src/lib/three/index.ts";
import { drawTestCard } from "./images/test-card.ts";

export type FogKind = "linear" | "exp2" | null;

const BACKGROUND = "#20202a";

/**
 * Builds the scene: every material, light and kind of object, sides,
 * transparency, alpha testing, textures, instancing and fog. Call it once
 * per renderer, so neither sees the other's state.
 */
export function everythingScene(fog: FogKind = "exp2") {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKGROUND);
  if (fog === "exp2") scene.fog = new THREE.FogExp2(BACKGROUND, 0.06);
  if (fog === "linear") scene.fog = new THREE.Fog(BACKGROUND, 4, 14);

  const camera = new THREE.PerspectiveCamera(55, 16 / 10, 0.1, 50);
  camera.position.set(0, 2.5, 8);
  camera.lookAt(0, 0, 0);

  const card = drawTestCard(64, 48);
  const texture = createTexture({
    width: 64,
    height: 48,
    pixels: new Uint8Array(card.pixels),
  });
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 1);

  // a grid of spheres and boxes, one per material
  const sphere = new THREE.SphereGeometry(0.6, 24, 16);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const materials: THREE.Material[] = [
    new THREE.MeshLambertMaterial({ color: "tomato" }),
    new THREE.MeshPhongMaterial({
      color: "gold",
      shininess: 60,
      specular: "#888888",
    }),
    new THREE.MeshStandardMaterial({
      color: "silver",
      metalness: 0.9,
      roughness: 0.3,
    }),
    new THREE.MeshStandardMaterial({
      color: "teal",
      roughness: 0.8,
      flatShading: true,
    }),
    new THREE.MeshToonMaterial({ color: "orchid" }),
    new THREE.MeshNormalMaterial(),
    new THREE.MeshMatcapMaterial({ color: "white", matcap: texture }),
    new THREE.MeshBasicMaterial({ map: texture }),
    new THREE.MeshPhongMaterial({ color: "skyblue", side: THREE.DoubleSide }),
    new THREE.MeshLambertMaterial({ color: "lime", side: THREE.BackSide }),
    new THREE.MeshBasicMaterial({
      color: "white",
      map: texture,
      alphaTest: 0.5,
    }),
    new THREE.MeshStandardMaterial({ color: "orange", emissive: "#330000" }),
  ];
  materials.forEach((material, i) => {
    const mesh = new THREE.Mesh(i % 3 === 1 ? box : sphere, material);
    mesh.position.set(
      (i % 4) * 1.8 - 2.7,
      Math.floor(i / 4) * 1.5 - 1,
      -(i % 2),
    );
    mesh.rotation.set(0.4 * i, 0.7 * i, 0);
    scene.add(mesh);
  });

  // mirrored and open at the ends, so its back faces show
  const tube = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.5, 1, 20, 1, true),
    new THREE.MeshPhongMaterial({ color: "pink", side: THREE.DoubleSide }),
  );
  tube.position.set(3.6, 0.5, 0.5);
  tube.scale.set(-1, 1, 1);
  tube.rotation.x = 0.6;
  scene.add(tube);

  const colored = new THREE.BufferGeometry();
  colored.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 0, 1.5, 0], 3),
  );
  colored.setAttribute(
    "color",
    new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1], 3),
  );
  const triangle = new THREE.Mesh(
    colored,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  );
  triangle.position.set(-3.6, 1.8, 0.5);
  scene.add(triangle);

  // overlapping transparent planes
  ["red", "green", "blue"].forEach((color, i) => {
    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(1.4, 1.4),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
      }),
    );
    glass.position.set(-0.4 + i * 0.4, 2.4, 1.5 + i * 0.2);
    scene.add(glass);
  });

  // wireframe, lines and points
  const wire = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.6),
    new THREE.MeshBasicMaterial({ color: "yellow", wireframe: true }),
  );
  wire.position.set(3.6, 2.2, 0);
  scene.add(wire);
  scene.add(
    new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-1, -2, 1),
        new THREE.Vector3(1, -2, 1),
        new THREE.Vector3(0, -1.2, 1),
      ]),
      new THREE.LineBasicMaterial({ color: "cyan" }),
    ),
  );
  scene.add(new THREE.GridHelper(12, 12, "#666688", "#333344"));
  const scattered = Array.from(
    { length: 30 },
    (_, i) =>
      new THREE.Vector3(Math.sin(i) * 4, -1.8 + (i % 5) * 0.2, Math.cos(i) * 2),
  );
  scene.add(
    new THREE.Points(
      new THREE.BufferGeometry().setFromPoints(scattered),
      new THREE.PointsMaterial({ color: "white", size: 0.12 }),
    ),
  );
  scene.add(
    new THREE.Points(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-2, -1.5, 2),
        new THREE.Vector3(2, -1.5, 2),
      ]),
      new THREE.PointsMaterial({
        color: "magenta",
        size: 5,
        sizeAttenuation: false,
      }),
    ),
  );

  const instanced = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.25, 0.25, 0.25),
    new THREE.MeshLambertMaterial({ color: "white" }),
    6,
  );
  for (let i = 0; i < 6; i++) {
    instanced.setMatrixAt(
      i,
      new THREE.Matrix4().makeTranslation(-2.5 + i, -2.6, 2),
    );
  }
  scene.add(instanced);

  // every kind of light
  scene.add(new THREE.AmbientLight("white", 0.3));
  scene.add(new THREE.HemisphereLight("#8888ff", "#442200", 0.8));
  const sun = new THREE.DirectionalLight("white", 2);
  sun.position.set(3, 5, 4);
  scene.add(sun);
  const lamp = new THREE.PointLight("#ffaa66", 15, 10, 2);
  lamp.position.set(-2, 1, 3);
  scene.add(lamp);
  const spot = new THREE.SpotLight("#66ffaa", 40, 12, 0.5, 0.4, 2);
  spot.position.set(2, 4, 3);
  spot.target.position.set(1, 0, 0);
  scene.add(spot, spot.target);

  return { scene, camera };
}
