/**
 * The 3D scene for the benchmarks: the showcase scene, copied so that
 * changing the showcase doesn't change the numbers. About 4,500 triangles in
 * three materials (standard, Phong with flat shading, normals), lines, fog,
 * a directional, a point and an ambient light.
 */
import * as THREE from "three";

export function createScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x15151f);
  scene.fog = new THREE.Fog(0x15151f, 7, 14);

  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 50);
  camera.position.set(0, 1.6, 5);
  camera.lookAt(0, 0, 0);

  const knot = new THREE.Mesh(
    new THREE.TorusKnotGeometry(0.55, 0.18, 120, 16),
    new THREE.MeshStandardMaterial({
      color: 0x3399ff,
      roughness: 0.35,
      metalness: 0.1,
    }),
  );
  const cube = new THREE.Mesh(
    new THREE.BoxGeometry(0.8, 0.8, 0.8),
    new THREE.MeshPhongMaterial({
      color: "orange",
      shininess: 80,
      flatShading: true,
    }),
  );
  cube.position.set(-1.9, 0, -0.5);
  const ball = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.5, 2),
    new THREE.MeshNormalMaterial(),
  );
  ball.position.set(1.9, 0, -0.5);
  const grid = new THREE.GridHelper(12, 24, 0x666688, 0x333344);
  grid.position.y = -1;

  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.position.set(3, 5, 4);
  const lamp = new THREE.PointLight(0xff3399, 10);
  lamp.position.set(-1.5, 1.2, 1.5);
  scene.add(
    knot,
    cube,
    ball,
    grid,
    sun,
    lamp,
    new THREE.AmbientLight(0xffffff, 0.8),
  );

  /** Moves everything along by `delta` seconds */
  function animate(delta: number, time: number) {
    knot.rotation.x += delta * 0.6;
    knot.rotation.y += delta * 0.9;
    cube.rotation.y -= delta * 1.2;
    cube.position.y = Math.sin(time * 2) * 0.4;
    ball.position.y = Math.cos(time * 2) * 0.4;
    ball.rotation.z += delta;
    lamp.position.x = Math.sin(time) * 2;
  }

  return { scene, camera, animate };
}
