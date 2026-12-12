import { describe, expect, test } from "bun:test";
import { join } from "path";
import * as THREE from "three";
import {
  Gpu,
  READ_LAYOUTS,
  STRUCT_LAYOUTS,
  VK,
} from "../src/lib/gpu/vulkan.ts";
import type { RgbaImage } from "../src/lib/renderer/image.ts";
import { fsrUpscale } from "../src/lib/three/fsr.ts";
import { GpuFsr } from "../src/lib/three/fsr-gpu.ts";
import { Fsr3 } from "../src/lib/three/fsr3/fsr3.ts";
import { GpuRenderer } from "../src/lib/three/gpu-renderer.ts";
import { createTexture } from "../src/lib/three/index.ts";
import {
  SoftwareRenderer,
  type RenderedFrame,
} from "../src/lib/three/renderer.ts";
import { drawTestCard } from "./fixtures/images/test-card.ts";
import { everythingScene, type FogKind } from "./fixtures/three-everything.ts";

const ROOT = join(import.meta.dir, "..");
const VULKAN_HEADER = "/usr/include/vulkan/vulkan_core.h";

/** Whether this machine can run Vulkan, checked once */
const has_gpu = (() => {
  try {
    Gpu.open().close();
    return true;
  } catch {
    return false;
  }
})();
/** Whether GpuRenderer can draw here: it needs a GPU that blends each image on its own */
const has_gpu_renderer = (() => {
  try {
    GpuRenderer.open().dispose();
    return true;
  } catch {
    return false;
  }
})();
/** Why FSR 3 can't run here, or null when it can */
const fsr3_problem = (() => {
  if (!has_gpu_renderer) return "no GpuRenderer";
  const renderer = GpuRenderer.open();
  try {
    return Fsr3.unsupported(renderer);
  } finally {
    renderer.dispose();
  }
})();
const has_compiler =
  Bun.which("cc") !== null && (await Bun.file(VULKAN_HEADER).exists());

function test_card(width: number, height: number): RgbaImage {
  const card = drawTestCard(width, height);
  return { width, height, pixels: new Uint8Array(card.pixels) };
}

/**
 * How far apart two images are: the mean channel difference, and the share
 * of channels off by more than `threshold`
 */
function compare(a: RgbaImage, b: RgbaImage, threshold = 2) {
  let sum = 0;
  let off = 0;
  for (let i = 0; i < a.pixels.length; i++) {
    const difference = Math.abs(a.pixels[i] - b.pixels[i]);
    sum += difference;
    if (difference > threshold) off++;
  }
  return { mean: sum / a.pixels.length, off: off / a.pixels.length };
}

/** The RGBA bytes of the pixel at (x, y) */
function pixel(image: RgbaImage, x: number, y: number): number[] {
  const i = (y * image.width + x) * 4;
  return [...image.pixels.subarray(i, i + 4)];
}

describe("Vulkan", () => {
  // The structs are written by hand, so a C compiler checks them against
  // the real header. A wrong offset would crash the driver, not fail a test.
  test.if(has_compiler)(
    "struct layouts and constants match vulkan_core.h",
    async () => {
      const lines: string[] = [];
      const expected: string[] = [];
      for (const [name, layout] of Object.entries(STRUCT_LAYOUTS)) {
        lines.push(`printf("sizeof(${name}) %zu\\n", sizeof(${name}));`);
        expected.push(`sizeof(${name}) ${layout.size}`);
        for (const [field, { offset }] of layout.fields) {
          lines.push(
            `printf("${name}.${field} %zu\\n", offsetof(${name}, ${field}));`,
          );
          expected.push(`${name}.${field} ${offset}`);
        }
      }
      for (const [name, value] of Object.entries(VK)) {
        lines.push(`printf("VK_${name} %lld\\n", (long long)(VK_${name}));`);
        expected.push(`VK_${name} ${value}`);
      }
      for (const [expression, value] of Object.entries(READ_LAYOUTS)) {
        lines.push(`printf("${expression} %zu\\n", ${expression});`);
        expected.push(`${expression} ${value}`);
      }
      const dir = await Bun.$`mktemp -d`.text().then((text) => text.trim());
      try {
        await Bun.write(
          join(dir, "layouts.c"),
          `#include <stdio.h>\n#include <stddef.h>\n#include <vulkan/vulkan_core.h>\nint main(void) {\n${lines.join("\n")}\nreturn 0;\n}\n`,
        );
        await Bun.$`cc -o ${join(dir, "layouts")} ${join(dir, "layouts.c")}`.quiet();
        const actual = await Bun.$`${join(dir, "layouts")}`.text();
        expect(actual.trim().split("\n")).toEqual(expected);
      } finally {
        await Bun.$`rm -rf ${dir}`.quiet();
      }
    },
  );

  test("MUDUI_GPU=off turns the GPU off, with a reason", async () => {
    const script = `
      import { GpuFsr } from "./src/lib/three/fsr-gpu.ts";
      try { GpuFsr.open(); console.log("opened"); }
      catch (error) { console.log(error.message); }
    `;
    const child = Bun.spawn(["bun", "-e", script], {
      cwd: ROOT,
      env: { ...process.env, MUDUI_GPU: "off" },
      stdout: "pipe",
    });
    const output = await new Response(child.stdout).text();
    expect(output.trim()).toBe("The GPU is turned off with MUDUI_GPU=off");
  });
});

describe.if(has_gpu)("FSR 1 on the GPU", () => {
  test("matches the CPU port", () => {
    const fsr = GpuFsr.open();
    try {
      const image = test_card(320, 200);
      const gpu = fsr.upscale(image, 640, 400);
      const cpu = fsrUpscale(image, 640, 400);
      expect([gpu.width, gpu.height]).toEqual([640, 400]);
      // AMD's shaders use fast approximations of 1/x and 1/sqrt(x), which
      // the CPU port computes exactly. They only show on the card's finest
      // stripes, where the edge direction is nearly zero.
      const { mean, off } = compare(gpu, cpu);
      expect(mean).toBeLessThan(1);
      expect(off).toBeLessThan(0.08);
    } finally {
      fsr.close();
    }
  });

  test("keeps alpha, and works again at other sizes", () => {
    const fsr = GpuFsr.open();
    try {
      const image = test_card(64, 40);
      for (let i = 3; i < image.pixels.length; i += 4) image.pixels[i] = 128;
      for (const [width, height] of [
        [100, 70],
        [33, 21],
        [128, 80],
      ]) {
        const out = fsr.upscale(image, width, height);
        expect([out.width, out.height]).toEqual([width, height]);
        expect(out.pixels.length).toBe(width * height * 4);
        for (let i = 3; i < out.pixels.length; i += 4) {
          expect(out.pixels[i]).toBe(128);
        }
        expect(
          compare(out, fsrUpscale(image, width, height)).mean,
        ).toBeLessThan(2);
      }
    } finally {
      fsr.close();
    }
  });

  test("throws after close", () => {
    const fsr = GpuFsr.open();
    fsr.close();
    expect(() => fsr.upscale(test_card(8, 8), 16, 16)).toThrow("closed");
  });
});

// shaderc is only needed to change the shaders, so this skips without it.
// Checking compiles every shader (FSR 3's passes twice), which takes a few
// seconds, so it runs in the background while the other tests do, and
// its test is the last one in this file.
const has_shaderc =
  Bun.spawnSync(["bun", "shaders/compile.ts", "--can-compile"], {
    cwd: ROOT,
    stderr: "ignore",
  }).exitCode === 0;
const shader_check = has_shaderc
  ? Bun.spawn(["bun", "shaders/compile.ts", "--check"], {
      cwd: ROOT,
      stdout: "ignore",
      stderr: "pipe",
    })
  : null;

describe.if(has_gpu_renderer)("GpuRenderer", () => {
  const WIDTH = 320;
  const HEIGHT = 200;

  /** Draws the everything scene with both renderers, twice, turning it in between for motion */
  function render_both(fog: FogKind) {
    const cpu_renderer = new SoftwareRenderer(WIDTH, HEIGHT);
    const gpu_renderer = GpuRenderer.open(WIDTH, HEIGHT);
    try {
      const frames = [cpu_renderer, gpu_renderer].map((renderer) => {
        const { scene, camera } = everythingScene(fog);
        renderer.render(scene, camera);
        scene.rotation.y = 0.05;
        camera.position.x = 0.2;
        camera.lookAt(0, 0, 0);
        return renderer.render(scene, camera);
      });
      return { cpu: frames[0], gpu: frames[1] };
    } finally {
      gpu_renderer.dispose();
    }
  }

  // The two only differ along the edges of lines, points and triangles,
  // where the GPU's rasterizer picks a pixel or so differently.
  for (const fog of ["exp2", "linear", null] as const) {
    test(`draws what SoftwareRenderer draws, fog: ${fog}`, () => {
      const { cpu, gpu } = render_both(fog);
      const { mean, off } = compare(cpu, gpu, 8);
      expect(mean).toBeLessThan(0.7);
      expect(off).toBeLessThan(0.01);
    });
  }

  test("depth and motion match SoftwareRenderer", () => {
    const { cpu, gpu } = render_both(null);
    const depth = depth_difference(cpu, gpu);
    expect(depth.mismatched).toBeLessThan(0.02);
    expect(depth.mean).toBeLessThan(1e-4);

    let motion = 0;
    let moving = 0;
    for (let i = 0; i < cpu.motion.length; i++) {
      motion += Math.abs(cpu.motion[i] - gpu.motion[i]);
      if (cpu.motion[i] !== 0) moving++;
    }
    // the camera moved, so most of the frame has motion to compare
    expect(moving / cpu.motion.length).toBeGreaterThan(0.1);
    expect(motion / cpu.motion.length).toBeLessThan(0.05);
  });

  test("leaves the background transparent, with infinite depth", () => {
    const renderer = GpuRenderer.open(16, 8);
    try {
      const empty = new THREE.Scene();
      const frame = renderer.render(empty, flat_camera());
      expect(pixel(frame, 3, 3)).toEqual([0, 0, 0, 0]);
      expect(frame.depth.every((value) => value === Infinity)).toBe(true);

      renderer.setClearColor("red");
      expect(pixel(renderer.render(empty, flat_camera()), 15, 7)).toEqual([
        255, 0, 0, 255,
      ]);
    } finally {
      renderer.dispose();
    }
  });

  test("picks up changed textures and geometry", () => {
    const renderer = GpuRenderer.open(16, 16);
    try {
      const texels = new Uint8Array([255, 0, 0, 255]);
      const texture = createTexture({ width: 1, height: 1, pixels: texels });
      const geometry = new THREE.PlaneGeometry(1, 1);
      const scene = new THREE.Scene();
      scene.add(
        new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture })),
      );
      const camera = flat_camera();
      expect(pixel(renderer.render(scene, camera), 8, 8)).toEqual([
        255, 0, 0, 255,
      ]);

      texels.set([0, 0, 255, 255]);
      texture.needsUpdate = true;
      expect(pixel(renderer.render(scene, camera), 8, 8)).toEqual([
        0, 0, 255, 255,
      ]);

      // move the plane to the left half of the view
      geometry.translate(-0.75, 0, 0);
      expect(pixel(renderer.render(scene, camera), 8, 8)[3]).toBe(0);
      expect(pixel(renderer.render(scene, camera), 2, 8)).toEqual([
        0, 0, 255, 255,
      ]);
    } finally {
      renderer.dispose();
    }
  });

  test("draws at the size it is given", () => {
    const renderer = GpuRenderer.open();
    try {
      const { scene, camera } = everythingScene();
      for (const [width, height] of [
        [40, 25],
        [97, 31],
        [8, 8],
      ]) {
        renderer.setSize(width, height);
        const frame = renderer.render(scene, camera);
        expect([frame.width, frame.height]).toEqual([width, height]);
        expect(frame.pixels.length).toBe(width * height * 4);
        expect(frame.depth.length).toBe(width * height);
        expect(frame.motion.length).toBe(width * height * 2);
      }
    } finally {
      renderer.dispose();
    }
  });

  test("throws after dispose", () => {
    const renderer = GpuRenderer.open(8, 8);
    renderer.dispose();
    expect(() => renderer.render(new THREE.Scene(), flat_camera())).toThrow(
      "disposed",
    );
  });
});

describe.if(fsr3_problem === null)("FSR 3", () => {
  const WIDTH = 320;
  const HEIGHT = 200;

  /**
   * A white box sliding right across a dark background (or a transparent
   * one), about 10 pixels a frame, turning as it goes
   */
  function sliding_box(transparent: boolean) {
    const scene = new THREE.Scene();
    if (!transparent) scene.background = new THREE.Color(0x202040);
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(0.8, 0.8, 0.8),
      new THREE.MeshBasicMaterial({ color: "white" }),
    );
    scene.add(box);
    const camera = new THREE.PerspectiveCamera(50, WIDTH / HEIGHT, 0.1, 100);
    camera.position.z = 5;
    const place = (frame: number) => {
      box.position.x = -2.5 + frame * 0.25;
      box.rotation.z = frame * 0.1;
    };
    return { scene, camera, place };
  }

  /** How many pixels are clearly wrong: a channel, alpha included, off by more than 48 */
  function clearly_off(a: RgbaImage, b: RgbaImage) {
    let count = 0;
    for (let i = 0; i < a.pixels.length; i += 4) {
      for (let channel = 0; channel < 4; channel++) {
        if (Math.abs(a.pixels[i + channel] - b.pixels[i + channel]) > 48) {
          count++;
          break;
        }
      }
    }
    return count;
  }

  /** Upscales the everything scene from half size, after 16 frames to settle */
  function upscale_everything(transparent: boolean) {
    const renderer = GpuRenderer.open();
    const native = GpuRenderer.open(WIDTH, HEIGHT);
    const fsr3 = new Fsr3(renderer, WIDTH, HEIGHT);
    try {
      const { scene, camera } = everythingScene(null);
      if (transparent) scene.background = null;
      let upscaled: RgbaImage | null = null;
      for (let frame = 0; frame < 16; frame++) {
        upscaled = fsr3.render(scene, camera, {
          renderWidth: WIDTH / 2,
          renderHeight: HEIGHT / 2,
          sharpness: 0.2,
          frameGeneration: false,
          deltaTime: 33,
        }).frame;
      }
      renderer.setSize(WIDTH / 2, HEIGHT / 2);
      return {
        fsr3: upscaled!,
        fsr1: fsrUpscale(renderer.render(scene, camera), WIDTH, HEIGHT),
        truth: native.render(scene, camera),
      };
    } finally {
      fsr3.destroy();
      renderer.dispose();
      native.dispose();
    }
  }

  test("upscales closer to a full-size render than FSR 1", () => {
    const { fsr3, fsr1, truth } = upscale_everything(false);
    expect(fsr3.width).toBe(WIDTH);
    expect(fsr3.height).toBe(HEIGHT);
    expect(compare(fsr3, truth).mean).toBeLessThan(compare(fsr1, truth).mean);
  });

  test("keeps a transparent background transparent", () => {
    const { fsr3, truth } = upscale_everything(true);
    expect(pixel(fsr3, 0, 0)[3]).toBe(0);
    expect(pixel(fsr3, WIDTH - 1, 0)[3]).toBe(0);
    // alpha is scaled up from the rendered frame: edges can be a pixel off
    let mismatched = 0;
    for (let i = 3; i < truth.pixels.length; i += 4) {
      if (fsr3.pixels[i] > 127 !== truth.pixels[i] > 127) mismatched++;
    }
    expect(mismatched / (WIDTH * HEIGHT)).toBeLessThan(0.1);
  });

  // The frame in between should look like a real render of that moment:
  // the box halfway along, not two faint boxes (a blend) or the box where
  // it was (the last frame again). Alpha has to follow the box too.
  for (const scale of [1, 0.5]) {
    for (const transparent of [false, true]) {
      test(`generates the frame halfway between two frames, render scale ${scale}, transparent: ${transparent}`, () => {
        const renderer = GpuRenderer.open();
        const native = GpuRenderer.open(WIDTH, HEIGHT);
        const fsr3 = new Fsr3(renderer, WIDTH, HEIGHT);
        try {
          const { scene, camera, place } = sliding_box(transparent);
          const totals = { generated: 0, blend: 0, repeat: 0, count: 0 };
          let last: RgbaImage | null = null;
          for (let frame = 0; frame < 16; frame++) {
            place(frame);
            const { frame: shown, between } = fsr3.render(scene, camera, {
              renderWidth: WIDTH * scale,
              renderHeight: HEIGHT * scale,
              sharpness: 0.2,
              frameGeneration: true,
              deltaTime: 33,
            });
            expect(between === null).toBe(frame === 0);
            if (between && last) {
              place(frame - 0.5);
              const truth = native.render(scene, camera);
              const blend: RgbaImage = {
                width: WIDTH,
                height: HEIGHT,
                pixels: last.pixels.map((value, i) =>
                  Math.round((value + shown.pixels[i]) / 2),
                ),
              };
              totals.generated += clearly_off(between, truth);
              totals.blend += clearly_off(blend, truth);
              totals.repeat += clearly_off(last, truth);
              totals.count++;
            }
            last = shown;
          }
          expect(totals.count).toBe(15);
          expect(totals.generated).toBeLessThan(totals.blend / 2);
          expect(totals.generated).toBeLessThan(totals.repeat * 0.75);
        } finally {
          fsr3.destroy();
          renderer.dispose();
          native.dispose();
        }
      });
    }
  }

  test("makes no frame in between after a reset, or when asked not to", () => {
    const renderer = GpuRenderer.open();
    const fsr3 = new Fsr3(renderer, 64, 40);
    try {
      const { scene, camera } = everythingScene(null);
      const render = (frameGeneration: boolean, reset = false) =>
        fsr3.render(scene, camera, {
          renderWidth: 32,
          renderHeight: 20,
          sharpness: 0.2,
          frameGeneration,
          deltaTime: 33,
          reset,
        }).between;
      expect(render(true)).toBeNull();
      expect(render(true)).not.toBeNull();
      expect(render(true, true)).toBeNull();
      expect(render(true)).not.toBeNull();
      expect(render(false)).toBeNull();
      // frames without frame generation leave nothing to interpolate from
      expect(render(true)).toBeNull();
      expect(render(true)).not.toBeNull();
    } finally {
      fsr3.destroy();
      renderer.dispose();
    }
  });

  test("works at tiny and odd sizes", () => {
    const renderer = GpuRenderer.open();
    const { scene, camera } = everythingScene(null);
    try {
      for (const [width, height] of [
        [1, 1],
        [3, 2],
        [80, 7],
      ]) {
        const fsr3 = new Fsr3(renderer, width, height);
        try {
          for (let frame = 0; frame < 3; frame++) {
            const { frame: shown, between } = fsr3.render(scene, camera, {
              renderWidth: width / 2,
              renderHeight: height / 2,
              sharpness: 0.2,
              frameGeneration: true,
              deltaTime: 33,
            });
            expect(shown.pixels.length).toBe(width * height * 4);
            if (between) expect(between.pixels.length).toBe(width * height * 4);
          }
        } finally {
          fsr3.destroy();
        }
      }
    } finally {
      renderer.dispose();
    }
  });

  test("only works with perspective cameras", () => {
    expect(Fsr3.canUse(new THREE.PerspectiveCamera())).toBe(true);
    expect(Fsr3.canUse(flat_camera())).toBe(false);
  });

  test("throws after destroy", () => {
    const renderer = GpuRenderer.open();
    const fsr3 = new Fsr3(renderer, 8, 8);
    fsr3.destroy();
    const { scene, camera } = everythingScene(null);
    expect(() =>
      fsr3.render(scene, camera, {
        renderWidth: 4,
        renderHeight: 4,
        sharpness: 0.2,
        frameGeneration: false,
        deltaTime: 33,
      }),
    ).toThrow("destroyed");
    renderer.dispose();
  });
});

/** An orthographic camera looking down -z at a 2×2 unit square around the origin */
function flat_camera(): THREE.OrthographicCamera {
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 5;
  return camera;
}

/**
 * How far apart two depth buffers are: the share of pixels where only one
 * drew something, and the mean difference where both did
 */
function depth_difference(a: RenderedFrame, b: RenderedFrame) {
  let mismatched = 0;
  let sum = 0;
  let both = 0;
  for (let i = 0; i < a.depth.length; i++) {
    const a_drawn = a.depth[i] !== Infinity;
    const b_drawn = b.depth[i] !== Infinity;
    if (a_drawn !== b_drawn) mismatched++;
    else if (a_drawn) {
      sum += Math.abs(a.depth[i] - b.depth[i]);
      both++;
    }
  }
  return { mismatched: mismatched / a.depth.length, mean: sum / both };
}

test.if(has_shaderc)(
  "the compiled shaders match their sources",
  async () => {
    const stderr = await new Response(shader_check!.stderr).text();
    expect(stderr).toBe("");
    expect(await shader_check!.exited).toBe(0);
  },
  30_000,
);
