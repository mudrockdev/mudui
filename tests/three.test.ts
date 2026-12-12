import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import type { RgbaImage } from "../src/lib/renderer/image.ts";
import { parseColor } from "../src/lib/renderer/style.ts";
import { renderTest } from "../src/lib/testing/index.ts";
import { generateFrame } from "../src/lib/three/frame-generation.ts";
import { easuUpscale, fsrUpscale, rcasSharpen } from "../src/lib/three/fsr.ts";
import { Fsr3 } from "../src/lib/three/fsr3/fsr3.ts";
import { GpuRenderer } from "../src/lib/three/gpu-renderer.ts";
import { createTexture } from "../src/lib/three/index.ts";
import { SoftwareRenderer } from "../src/lib/three/renderer.ts";
import type { ThreeViewStats } from "../src/lib/three/types.ts";
import ThreeScene from "./fixtures/ThreeScene.svelte";

/** Why FSR 3 can't run here, or null when it can */
const fsr3_problem = (() => {
  try {
    const renderer = GpuRenderer.open();
    try {
      return Fsr3.unsupported(renderer);
    } finally {
      renderer.dispose();
    }
  } catch (error) {
    return (error as Error).message;
  }
})();

/** The RGBA bytes of the pixel at (x, y) */
function pixel(image: RgbaImage, x: number, y: number): number[] {
  const i = (y * image.width + x) * 4;
  return [...image.pixels.subarray(i, i + 4)];
}

/** An orthographic camera looking down -z at a 2×2 unit square around the origin */
function flat_camera(): THREE.OrthographicCamera {
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 5;
  return camera;
}

function quad(
  color: THREE.ColorRepresentation,
  size = 1,
  material?: THREE.Material,
): THREE.Mesh {
  return new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    material ?? new THREE.MeshBasicMaterial({ color }),
  );
}

describe("SoftwareRenderer", () => {
  test("draws meshes in their color, and leaves the rest transparent", () => {
    const scene = new THREE.Scene();
    scene.add(quad("red"));
    const frame = new SoftwareRenderer(20, 20).render(scene, flat_camera());
    // the quad covers the middle half of the view
    expect(pixel(frame, 10, 10)).toEqual([255, 0, 0, 255]);
    expect(pixel(frame, 1, 1)[3]).toBe(0);
    expect(frame.depth[10 * 20 + 10]).toBeLessThan(1);
    expect(frame.depth[0]).toBe(Infinity);
  });

  test("nearer surfaces hide farther ones, whatever order they are drawn in", () => {
    const scene = new THREE.Scene();
    const near = quad("blue");
    near.position.z = 1;
    const far = quad("red", 1.5);
    far.position.z = -1;
    near.renderOrder = 0;
    far.renderOrder = 1;
    scene.add(near, far);
    const frame = new SoftwareRenderer(20, 20).render(scene, flat_camera());
    expect(pixel(frame, 10, 10)).toEqual([0, 0, 255, 255]);
    // the edge of the bigger, farther quad
    expect(pixel(frame, 4, 10)).toEqual([255, 0, 0, 255]);
  });

  test("a scene background color fills the frame", () => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#00ff00");
    expect(
      pixel(new SoftwareRenderer(4, 4).render(scene, flat_camera()), 0, 0),
    ).toEqual([0, 255, 0, 255]);
  });

  test("lit materials are brighter facing the light", () => {
    const scene = new THREE.Scene();
    const material = new THREE.MeshLambertMaterial({
      color: "white",
      side: THREE.DoubleSide,
    });
    scene.add(quad("white", 1, material), new THREE.AmbientLight("white", 0.5));
    const light = new THREE.DirectionalLight("white", 2);
    scene.add(light);
    const renderer = new SoftwareRenderer(10, 10);

    light.position.set(0, 0, 5); // in front
    const lit = pixel(renderer.render(scene, flat_camera()), 5, 5)[0];
    light.position.set(0, 0, -5); // behind
    const unlit = pixel(renderer.render(scene, flat_camera()), 5, 5)[0];
    expect(lit).toBeGreaterThan(unlit);
    expect(unlit).toBeGreaterThan(0);
  });

  test("motion vectors say how far each pixel moved since the last frame", () => {
    const scene = new THREE.Scene();
    const mesh = quad("white", 0.5);
    scene.add(mesh);
    const renderer = new SoftwareRenderer(100, 100);
    const camera = flat_camera();
    renderer.render(scene, camera);
    // 0.2 units of a 2-unit wide view is 10 pixels
    mesh.position.x = 0.2;
    const frame = renderer.render(scene, camera);
    const i = 50 * 100 + 60;
    expect(frame.motion[i * 2]).toBeCloseTo(10, 3);
    expect(frame.motion[i * 2 + 1]).toBeCloseTo(0, 3);
  });

  test("triangles that reach behind the camera are cut at the near plane", () => {
    const scene = new THREE.Scene();
    const floor = quad("white", 100);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1;
    scene.add(floor);
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
    const frame = new SoftwareRenderer(20, 20).render(scene, camera);
    // the floor fills the bottom half up to the horizon, the top stays empty
    expect(pixel(frame, 10, 19)).toEqual([255, 255, 255, 255]);
    expect(pixel(frame, 10, 2)[3]).toBe(0);
  });

  test("transparent materials blend over what is behind them", () => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("black");
    scene.add(
      quad(
        "white",
        1,
        new THREE.MeshBasicMaterial({
          color: "white",
          transparent: true,
          opacity: 0.5,
        }),
      ),
    );
    const [r, , , a] = pixel(
      new SoftwareRenderer(10, 10).render(scene, flat_camera()),
      5,
      5,
    );
    expect(r).toBeGreaterThanOrEqual(127);
    expect(r).toBeLessThanOrEqual(128);
    expect(a).toBe(255);
  });

  test("draws lines and points", () => {
    const scene = new THREE.Scene();
    const geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.9, 0, 0),
      new THREE.Vector3(0.9, 0, 0),
    ]);
    scene.add(
      new THREE.Line(
        geometry,
        new THREE.LineBasicMaterial({ color: "yellow" }),
      ),
    );
    const dot = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.5, 0),
    ]);
    scene.add(
      new THREE.Points(
        dot,
        new THREE.PointsMaterial({
          color: "cyan",
          size: 3,
          sizeAttenuation: false,
        }),
      ),
    );
    const frame = new SoftwareRenderer(20, 20).render(scene, flat_camera());
    expect(pixel(frame, 5, 10)).toEqual([255, 255, 0, 255]);
    expect(pixel(frame, 10, 5)).toEqual([0, 255, 255, 255]);
  });

  test("textures made with createTexture() map their top row to the top", () => {
    // 1×2 pixels: red on top, blue below
    const texture = createTexture({
      width: 1,
      height: 2,
      pixels: new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]),
    });
    texture.magFilter = THREE.NearestFilter;
    const scene = new THREE.Scene();
    scene.add(quad("white", 2, new THREE.MeshBasicMaterial({ map: texture })));
    const frame = new SoftwareRenderer(10, 10).render(scene, flat_camera());
    expect(pixel(frame, 5, 1)).toEqual([255, 0, 0, 255]);
    expect(pixel(frame, 5, 8)).toEqual([0, 0, 255, 255]);
  });

  test("objects outside the view are skipped", () => {
    const scene = new THREE.Scene();
    const away = quad("red");
    away.position.x = 50;
    scene.add(away);
    const renderer = new SoftwareRenderer(10, 10);
    renderer.render(scene, flat_camera());
    expect(renderer.info.objects).toBe(0);
  });
});

/** A `width`×`height` image from a function of (x, y) giving a gray level */
function gray(
  width: number,
  height: number,
  level: (x: number, y: number) => number,
): RgbaImage {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      pixels.set(
        [level(x, y), level(x, y), level(x, y), 255],
        (y * width + x) * 4,
      );
  return { width, height, pixels };
}

describe("FSR 1", () => {
  test("a flat image stays flat", () => {
    const out = fsrUpscale(
      gray(4, 4, () => 100),
      10,
      7,
    );
    expect([out.width, out.height]).toEqual([10, 7]);
    for (let i = 0; i < out.pixels.length; i += 4)
      expect(out.pixels[i]).toBe(100);
  });

  test("EASU keeps edges sharp, without ringing past the original values", () => {
    const edge = gray(8, 8, (x) => (x < 4 ? 40 : 200));
    const out = easuUpscale(edge, 16, 16);
    const row = Array.from({ length: 16 }, (_, x) => pixel(out, x, 8)[0]);
    for (const value of row) {
      expect(value).toBeGreaterThanOrEqual(40);
      expect(value).toBeLessThanOrEqual(200);
    }
    // far from the edge, the original values
    expect(row[0]).toBe(40);
    expect(row[15]).toBe(200);
  });

  test("RCAS adds contrast at edges and leaves flat areas alone", () => {
    const soft = gray(
      9,
      3,
      (x) => [50, 50, 50, 90, 130, 170, 210, 210, 210][x],
    );
    const sharp = rcasSharpen(soft, 0);
    expect(pixel(sharp, 0, 1)[0]).toBe(50);
    // the corners where the ramp starts and ends get pushed apart
    expect(pixel(sharp, 2, 1)[0]).toBeLessThan(50);
    expect(pixel(sharp, 6, 1)[0]).toBeGreaterThan(210);
    // the middle of a straight ramp has no edge to sharpen
    expect(pixel(sharp, 4, 1)[0]).toBe(130);
  });
});

describe("frame generation", () => {
  test("the frame in between shows things halfway along their motion", () => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("black");
    const mesh = quad("white", 0.4);
    scene.add(mesh);
    const renderer = new SoftwareRenderer(100, 20);
    const camera = new THREE.OrthographicCamera(-5, 5, 1, -1, 0.1, 10);
    camera.position.z = 5;

    mesh.position.x = -2;
    const before = renderer.render(scene, camera);
    const copy = { width: 100, height: 20, pixels: before.pixels.slice() };
    mesh.position.x = 2;
    const after = renderer.render(scene, camera);
    const between = generateFrame(copy, after);

    // the quad is 4 pixels wide: at -2 it covers x 28-31, at 2 x 68-71, halfway 48-51
    const white = (image: RgbaImage, x: number) =>
      pixel(image, x, 10)[0] === 255;
    expect(white(between, 49)).toBe(true);
    expect(white(between, 50)).toBe(true);
    // where it was, and where it will be, is background
    expect(white(between, 29)).toBe(false);
    expect(white(between, 69)).toBe(false);
  });

  test("frames must be the same size", () => {
    const small = new SoftwareRenderer(4, 4).render(
      new THREE.Scene(),
      flat_camera(),
    );
    const big = new SoftwareRenderer(8, 8).render(
      new THREE.Scene(),
      flat_camera(),
    );
    expect(() => generateFrame(small, big)).toThrow(
      "Frame generation needs two frames of the same size",
    );
  });
});

describe("ThreeView", () => {
  const red_scene = () => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("red");
    return scene;
  };

  // with gpu on, it draws on the GPU when there is one, and on the CPU otherwise
  for (const gpu of [true, false]) {
    test(`renders the scene into its box with half blocks, gpu: ${gpu}`, () => {
      const t = renderTest(ThreeScene, {
        width: 20,
        height: 6,
        props: { scene: red_scene(), camera: flat_camera(), gpu },
      });
      const screen = t.screen();
      expect(screen.styleAt(0, 0).bg).toBe(parseColor("#ff0000")!);
      expect(screen.styleAt(7, 3).bg).toBe(parseColor("#ff0000")!);
      expect(screen.styleAt(8, 0).bg).toBe(-1);
      expect(t.frame().split("\n")[4]).toBe("under");
      t.unmount();
    });
  }

  test("animates the scene while it isn't paused", async () => {
    const scene = red_scene();
    let frames = 0;
    const t = renderTest(ThreeScene, {
      width: 20,
      height: 6,
      props: {
        scene,
        camera: flat_camera(),
        paused: false,
        frameGeneration: true,
        onframe: () => frames++,
      },
    });
    for (let i = 0; i < 10; i++) {
      t.frame();
      await Bun.sleep(5);
    }
    expect(frames).toBeGreaterThan(2);
    t.unmount();
    const after = frames;
    await Bun.sleep(20);
    expect(frames).toBe(after);
  });

  // Stats come about once a second, so the three views run side by side
  test("reports which upscaler and frame generation ran", async () => {
    const views = [
      { gpu: true, upscaler: "fsr" },
      { gpu: false, upscaler: "fsr" },
      { gpu: true, upscaler: "fsr1" },
    ] as const;
    const reports: (ThreeViewStats | null)[] = views.map(() => null);
    const tests = views.map(({ gpu, upscaler }, i) => {
      const scene = red_scene();
      scene.add(quad("white", 0.5));
      const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 10);
      camera.position.z = 3;
      return renderTest(ThreeScene, {
        width: 20,
        height: 6,
        props: {
          scene,
          camera,
          gpu,
          upscaler,
          paused: false,
          frameGeneration: true,
          renderScale: 0.5,
          onstats: (stats: ThreeViewStats) => (reports[i] = stats),
        },
      });
    });
    const started = performance.now();
    while (reports.includes(null) && performance.now() - started < 3000) {
      for (const t of tests) t.frame();
      await Bun.sleep(10);
    }
    for (const t of tests) t.unmount();
    const [best, cpu, fsr1] = reports;

    if (fsr3_problem === null) {
      expect(best!.upscaledWith).toBe("fsr3");
      expect(best!.frameGeneration).toBe("fsr3");
      expect(best!.fsr3Unavailable).toBeNull();
    } else {
      expect(best!.upscaledWith).toBe("fsr1");
      expect(best!.frameGeneration).toBe("mudui");
      expect(best!.fsr3Unavailable).toBeString();
    }
    // without the GPU, FSR 1 and mudui's frame generation stand in
    expect(cpu!.upscaledWith).toBe("fsr1");
    expect(cpu!.frameGeneration).toBe("mudui");
    expect(cpu!.fsr3Unavailable).toContain("GpuRenderer");
    expect(cpu!.renderDevice).toBe("CPU");
    // "fsr1" asks for FSR 1, so FSR 3 isn't missed
    expect(fsr1!.upscaledWith).toBe("fsr1");
    expect(fsr1!.frameGeneration).toBe("mudui");
    expect(fsr1!.fsr3Unavailable).toBeNull();
  });

  test("renders the next frame only once the app has drawn the last one", async () => {
    let frames = 0;
    const t = renderTest(ThreeScene, {
      width: 20,
      height: 6,
      props: {
        scene: red_scene(),
        camera: flat_camera(),
        paused: false,
        onframe: () => frames++,
      },
    });
    // the timer runs at 1000 fps, but nothing draws the frame it made
    await Bun.sleep(30);
    const waiting = frames;
    expect(waiting).toBeLessThanOrEqual(2);

    // once the app draws, the view renders one more frame and waits again
    t.frame();
    await Bun.sleep(30);
    expect(frames).toBe(waiting + 1);
    t.unmount();
  });
});
