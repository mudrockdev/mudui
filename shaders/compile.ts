/**
 * Compiles the GPU shaders in this folder to SPIR-V, the bytecode Vulkan
 * runs, and writes them into generated `.ts` files in `src/lib/three/`, so
 * the library can use them without a compiler. The file extension says
 * what kind of shader a file is: `.comp`, `.vert` or `.frag`; AMD's FSR 3
 * passes in `ffx/passes/` are `.glsl` compute shaders.
 *
 * For the FSR 3 passes it also writes down the resources each one binds
 * (read back from the SPIR-V, since the compiler drops unused ones), and
 * the SPIR-V capabilities it needs, so the library can check that a GPU
 * can run them.
 *
 * Run it after changing a shader:
 *
 *     bun run shaders
 *
 * With `--check`, it only checks that the generated file is up to date,
 * and exits with an error when it isn't. With `--can-compile`, it only
 * loads the compiler, and exits with an error when it can't (the tests
 * use this to know whether they can check the shaders).
 *
 * It needs shaderc, Google's GLSL compiler library, which it loads with
 * `bun:ffi`. It comes with the Vulkan SDK, or as a package: `libshaderc` on
 * Fedora, `libshaderc1` on Debian and Ubuntu, `shaderc` on Arch and
 * Homebrew. Set `SHADERC_LIBRARY` to its path if it isn't found.
 */
import { dlopen, ptr, toArrayBuffer, CString, type Pointer } from "bun:ffi";
import { dirname, join, relative } from "path";

const ROOT = join(import.meta.dir, "..");
const FFX = join(ROOT, "shaders/ffx");

/** One shader to compile, and the constant it's exported as */
interface Shader {
  file: string;
  name: string;
  about: string;
}

/** A set of AMD FidelityFX passes, compiled with the same settings */
interface FfxEffect {
  /** The folder in `ffx/passes/` */
  folder: string;
  /** The constant the passes are exported as, keyed by pass name */
  name: string;
  about: string;
  /** Preprocessor values: FidelityFX's options, picked for mudui's frames */
  defines: Record<string, string>;
}

interface Output {
  file: string;
  note: string;
  /**
   * A license file in `shaders/` to copy into the output as a comment, for
   * shaders that are someone else's: the published package only has the
   * generated file, and the license has to travel with it
   */
  license?: string;
  /** Shaders exported as base64 SPIR-V alone */
  shaders?: Shader[];
  /** Compute shaders exported with their bindings, as a `ShaderProgram` */
  programs?: Shader[];
  effects?: FfxEffect[];
}

/** Settings every FidelityFX pass is compiled with (from AMD's build files) */
const FFX_DEFINES = {
  FFX_GPU: "1",
  FFX_GLSL: "1",
  // 16-bit math is faster on some GPUs, but not every GPU has it
  FFX_HALF: "0",
};

/** The files to write, with the shaders in each and the constant each one is exported as */
const OUTPUTS: Output[] = [
  {
    file: "src/lib/three/fsr-spirv.ts",
    note: "FSR 1 is by AMD, under the MIT license:",
    license: "fsr1/LICENSE.txt",
    shaders: [
      {
        file: "fsr1/easu.comp",
        name: "EASU_SPIRV",
        about: "FSR 1's EASU pass",
      },
      {
        file: "fsr1/rcas.comp",
        name: "RCAS_SPIRV",
        about: "FSR 1's RCAS pass",
      },
    ],
  },
  {
    file: "src/lib/three/scene-spirv.ts",
    note: "They draw three.js scenes for GpuRenderer.",
    shaders: [
      {
        file: "three/scene.vert",
        name: "SCENE_VERTEX_SPIRV",
        about: "the scene's vertex shader",
      },
      {
        file: "three/scene.frag",
        name: "SCENE_FRAGMENT_SPIRV",
        about: "the scene's fragment shader",
      },
    ],
  },
  {
    file: "src/lib/three/fsr3/spirv.ts",
    note: "FSR 3 is by AMD, under the MIT license:",
    license: "ffx/LICENSE.txt",
    programs: [
      {
        file: "fsr3/finish.comp",
        name: "FINISH_PROGRAM",
        about: "the step after FSR 3 that makes sRGB bytes and adds alpha",
      },
      {
        file: "fsr3/alpha-split.comp",
        name: "ALPHA_SPLIT_PROGRAM",
        about:
          "the step that turns a frame's alpha into gray, for frame generation to interpolate",
      },
      {
        file: "fsr3/alpha-join.comp",
        name: "ALPHA_JOIN_PROGRAM",
        about: "the step that puts interpolated alpha into a generated frame",
      },
    ],
    effects: [
      {
        folder: "fsr3upscaler",
        name: "UPSCALER_PASSES",
        about: "FSR 3's upscaler",
        defines: {
          // from AMD's CMakeCompileFSR3UpscalerShaders.txt
          FFX_FSR3UPSCALER_OPTION_UPSAMPLE_SAMPLERS_USE_DATA_HALF: "0",
          FFX_FSR3UPSCALER_OPTION_ACCUMULATE_SAMPLERS_USE_DATA_HALF: "0",
          FFX_FSR3UPSCALER_OPTION_REPROJECT_SAMPLERS_USE_DATA_HALF: "1",
          FFX_FSR3UPSCALER_OPTION_POSTPROCESSLOCKSTATUS_SAMPLERS_USE_DATA_HALF:
            "0",
          FFX_FSR3UPSCALER_OPTION_UPSAMPLE_USE_LANCZOS_TYPE: "2",
          // AMD uses the lookup table only on its own GPUs
          FFX_FSR3UPSCALER_OPTION_REPROJECT_USE_LANCZOS_TYPE: "0",
          // colors are 0 to 1, not HDR
          FFX_FSR3UPSCALER_OPTION_HDR_COLOR_INPUT: "0",
          // motion vectors come at the render size, without the jitter
          FFX_FSR3UPSCALER_OPTION_LOW_RESOLUTION_MOTION_VECTORS: "1",
          FFX_FSR3UPSCALER_OPTION_JITTERED_MOTION_VECTORS: "0",
          // depth goes from 0 (near) to 1 (far)
          FFX_FSR3UPSCALER_OPTION_INVERTED_DEPTH: "0",
          // RCAS always sharpens the result
          FFX_FSR3UPSCALER_OPTION_APPLY_SHARPENING: "1",
        },
      },
      {
        folder: "opticalflow",
        name: "OPTICAL_FLOW_PASSES",
        about: "FSR 3's optical flow, which frame generation uses",
        defines: { FFX_OPTICALFLOW_OPTION_HDR_COLOR_INPUT: "0" },
      },
      {
        folder: "frameinterpolation",
        name: "FRAME_INTERPOLATION_PASSES",
        about: "FSR 3's frame generation",
        defines: {
          // from AMD's CMakeCompileFrameinterpolationShaders.txt
          FFX_FRAMEINTERPOLATION_OPTION_UPSAMPLE_SAMPLERS_USE_DATA_HALF: "0",
          FFX_FRAMEINTERPOLATION_OPTION_ACCUMULATE_SAMPLERS_USE_DATA_HALF: "0",
          FFX_FRAMEINTERPOLATION_OPTION_REPROJECT_SAMPLERS_USE_DATA_HALF: "1",
          FFX_FRAMEINTERPOLATION_OPTION_POSTPROCESSLOCKSTATUS_SAMPLERS_USE_DATA_HALF:
            "0",
          FFX_FRAMEINTERPOLATION_OPTION_UPSAMPLE_USE_LANCZOS_TYPE: "2",
          FFX_FRAMEINTERPOLATION_OPTION_LOW_RES_MOTION_VECTORS: "1",
          FFX_FRAMEINTERPOLATION_OPTION_JITTER_MOTION_VECTORS: "0",
          FFX_FRAMEINTERPOLATION_OPTION_INVERTED_DEPTH: "0",
        },
      },
    ],
  },
];

// from shaderc.h
const SHADER_KINDS: Record<string, number> = {
  vert: 0,
  frag: 1,
  comp: 2,
  glsl: 2,
};
const OPTIMIZE_NOT = 0;
const OPTIMIZE_FOR_PERFORMANCE = 2;
const COMPILATION_SUCCEEDED = 0;
const TARGET_ENV_VULKAN = 0;
const VULKAN_1_2 = (1 << 22) | (2 << 12);

function library_names(): string[] {
  if (process.env.SHADERC_LIBRARY) return [process.env.SHADERC_LIBRARY];
  if (process.platform === "win32") return ["shaderc_shared.dll"];
  if (process.platform === "darwin") {
    return [
      "libshaderc_shared.dylib",
      "/opt/homebrew/lib/libshaderc_shared.dylib",
      "/usr/local/lib/libshaderc_shared.dylib",
    ];
  }
  return ["libshaderc_shared.so.1", "libshaderc_shared.so"];
}

function load_shaderc() {
  const errors: string[] = [];
  for (const name of library_names()) {
    try {
      return dlopen(name, {
        shaderc_compiler_initialize: { args: [], returns: "ptr" },
        shaderc_compiler_release: { args: ["ptr"], returns: "void" },
        shaderc_compile_options_initialize: { args: [], returns: "ptr" },
        shaderc_compile_options_release: { args: ["ptr"], returns: "void" },
        shaderc_compile_options_set_optimization_level: {
          args: ["ptr", "i32"],
          returns: "void",
        },
        shaderc_compile_options_set_target_env: {
          args: ["ptr", "i32", "u32"],
          returns: "void",
        },
        shaderc_compile_options_add_macro_definition: {
          args: ["ptr", "ptr", "usize", "ptr", "usize"],
          returns: "void",
        },
        shaderc_compile_into_spv: {
          args: ["ptr", "ptr", "usize", "i32", "ptr", "ptr", "ptr"],
          returns: "ptr",
        },
        shaderc_result_get_compilation_status: {
          args: ["ptr"],
          returns: "i32",
        },
        shaderc_result_get_error_message: { args: ["ptr"], returns: "ptr" },
        shaderc_result_get_length: { args: ["ptr"], returns: "usize" },
        shaderc_result_get_bytes: { args: ["ptr"], returns: "ptr" },
        shaderc_result_release: { args: ["ptr"], returns: "void" },
      }).symbols;
    } catch (error) {
      errors.push(`${name}: ${(error as Error).message}`);
    }
  }
  throw new Error(
    `Couldn't load shaderc, the GLSL compiler library:\n  ${errors.join("\n  ")}\n` +
      "Install it (libshaderc on Fedora, libshaderc1 on Debian and Ubuntu, " +
      "shaderc on Arch and Homebrew, or the Vulkan SDK), or set " +
      "SHADERC_LIBRARY to the library's path.",
  );
}

/**
 * Reads a shader and pastes in the files it `#include`s, since shaderc
 * needs a callback for includes. Includes are looked up next to the file,
 * then in `search`. `#line` keeps error messages pointing at the right
 * file and line. Files are pasted even inside `#if` blocks that turn out
 * false; the preprocessor skips them then, and include guards stop
 * repeats.
 */
async function read_with_includes(
  path: string,
  search: string[] = [],
  depth = 0,
): Promise<string> {
  if (depth > 8) throw new Error(`${path}: includes nest too deeply`);
  const lines = (await Bun.file(path).text()).split("\n");
  const name = relative(join(ROOT, "shaders"), path);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const include = lines[i].match(/^\s*#include\s+"([^"]+)"/);
    if (!include) {
      out.push(lines[i]);
      continue;
    }
    const included = await find_include(include[1], [dirname(path), ...search]);
    if (!included)
      throw new Error(`${name}:${i + 1}: can't find ${include[1]}`);
    out.push(`#line 1 "${relative(join(ROOT, "shaders"), included)}"`);
    out.push(await read_with_includes(included, search, depth + 1));
    out.push(`#line ${i + 2} "${name}"`);
  }
  return out.join("\n");
}

async function find_include(
  file: string,
  folders: string[],
): Promise<string | null> {
  for (const folder of folders) {
    const path = join(folder, file);
    if (await Bun.file(path).exists()) return path;
  }
  return null;
}

function compile(
  shaderc: ReturnType<typeof load_shaderc>,
  source: string,
  file: string,
  settings?: { defines?: Record<string, string>; optimize?: boolean },
): Uint8Array {
  const compiler = shaderc.shaderc_compiler_initialize();
  const options = shaderc.shaderc_compile_options_initialize();
  if (!compiler || !options) throw new Error("shaderc failed to start");
  shaderc.shaderc_compile_options_set_optimization_level(
    options,
    settings?.optimize === false ? OPTIMIZE_NOT : OPTIMIZE_FOR_PERFORMANCE,
  );
  if (settings?.defines) {
    // AMD builds the FidelityFX passes for Vulkan 1.2
    shaderc.shaderc_compile_options_set_target_env(
      options,
      TARGET_ENV_VULKAN,
      VULKAN_1_2,
    );
    for (const [name, value] of Object.entries(settings.defines)) {
      const name_bytes = Buffer.from(name);
      const value_bytes = Buffer.from(value);
      shaderc.shaderc_compile_options_add_macro_definition(
        options,
        ptr(name_bytes),
        name_bytes.length,
        ptr(value_bytes),
        value_bytes.length,
      );
    }
  }
  const code = Buffer.from(source);
  const file_name = Buffer.from(`${file}\0`);
  const entry = Buffer.from("main\0");
  const kind = SHADER_KINDS[file.split(".").pop() ?? ""];
  if (kind === undefined) {
    throw new Error(`${file}: name shaders .comp, .vert, .frag or .glsl`);
  }
  const result = shaderc.shaderc_compile_into_spv(
    compiler,
    ptr(code),
    code.length,
    kind,
    ptr(file_name),
    ptr(entry),
    options,
  );
  try {
    if (!result) throw new Error(`shaderc returned nothing for ${file}`);
    const status = shaderc.shaderc_result_get_compilation_status(result);
    if (status !== COMPILATION_SUCCEEDED) {
      const message = shaderc.shaderc_result_get_error_message(result);
      throw new Error(
        `${file} didn't compile:\n${message ? new CString(message) : `status ${status}`}`,
      );
    }
    const length = Number(shaderc.shaderc_result_get_length(result));
    const bytes = shaderc.shaderc_result_get_bytes(result) as Pointer;
    return new Uint8Array(toArrayBuffer(bytes, 0, length)).slice();
  } finally {
    if (result) shaderc.shaderc_result_release(result);
    shaderc.shaderc_compile_options_release(options);
    shaderc.shaderc_compiler_release(compiler);
  }
}

// ---------------------------------------------------------------------------
// Reading bindings back from SPIR-V

// SPIR-V opcodes, decorations and storage classes used below (from the spec)
const OP_NAME = 5;
const OP_CAPABILITY = 17;
const OP_TYPE_IMAGE = 25;
const OP_TYPE_SAMPLER = 26;
const OP_TYPE_ARRAY = 28;
const OP_TYPE_STRUCT = 30;
const OP_TYPE_POINTER = 32;
const OP_CONSTANT = 43;
const OP_VARIABLE = 59;
const OP_DECORATE = 71;
const DECORATION_BLOCK = 2;
const DECORATION_BUFFER_BLOCK = 3;
const DECORATION_BINDING = 33;
const STORAGE_STORAGE_BUFFER = 12;
/** Capability numbers to names, for the ones FidelityFX passes may need */
const CAPABILITIES: Record<number, string> = {
  9: "Float16",
  22: "Int16",
  55: "StorageImageReadWithoutFormat",
  56: "StorageImageWriteWithoutFormat",
  61: "GroupNonUniform",
  62: "GroupNonUniformVote",
  63: "GroupNonUniformArithmetic",
  64: "GroupNonUniformBallot",
  65: "GroupNonUniformShuffle",
  66: "GroupNonUniformShuffleRelative",
  67: "GroupNonUniformClustered",
  68: "GroupNonUniformQuad",
  4433: "StorageBuffer16BitAccess",
};

type BindingKind =
  "texture" | "storage-image" | "sampler" | "uniform" | "storage-buffer";

interface Binding {
  binding: number;
  kind: BindingKind;
  /** The variable's name in the shader, which says what to bind */
  name: string;
  /** How many descriptors: more than 1 for arrays */
  count: number;
}

/** What one pass of SPIR-V declares: its resources and capabilities */
interface Scanned {
  /** Resources by their variable's id */
  variables: {
    id: number;
    binding: number;
    kind: BindingKind;
    count: number;
    name: string;
  }[];
  capabilities: string[];
}

/** Reads the descriptor bindings (all in set 0) and capabilities from SPIR-V */
function scan(spirv: Uint8Array): Scanned {
  const words = new Uint32Array(
    spirv.buffer,
    spirv.byteOffset,
    spirv.byteLength / 4,
  );
  const names = new Map<number, string>();
  const binding_of = new Map<number, number>();
  const blocks = new Map<number, "uniform" | "storage-buffer">();
  const types = new Map<number, Uint32Array>();
  const constants = new Map<number, number>();
  const variables: { type: number; id: number; storage: number }[] = [];
  const capabilities: string[] = [];

  // the header is 5 words; then each instruction starts with its length and opcode
  for (let i = 5; i < words.length;) {
    const length = words[i] >>> 16;
    const opcode = words[i] & 0xffff;
    const operands = words.subarray(i + 1, i + length);
    if (opcode === OP_NAME) {
      names.set(operands[0], read_string(operands.subarray(1)));
    } else if (opcode === OP_CAPABILITY) {
      const name = CAPABILITIES[operands[0]];
      if (name) capabilities.push(name);
    } else if (opcode === OP_DECORATE) {
      const [target, decoration, value] = operands;
      if (decoration === DECORATION_BINDING) binding_of.set(target, value);
      if (decoration === DECORATION_BLOCK) blocks.set(target, "uniform");
      if (decoration === DECORATION_BUFFER_BLOCK) {
        blocks.set(target, "storage-buffer");
      }
    } else if (opcode === OP_CONSTANT) {
      constants.set(operands[1], operands[2]);
    } else if (opcode === OP_VARIABLE) {
      variables.push({
        type: operands[0],
        id: operands[1],
        storage: operands[2],
      });
    } else if (TYPE_OPCODES.has(opcode)) {
      // keep the opcode first, so the kind of type can be told apart
      types.set(operands[0], Uint32Array.of(opcode, ...operands.subarray(1)));
    }
    i += length;
  }

  const found: Scanned["variables"] = [];
  for (const variable of variables) {
    const binding = binding_of.get(variable.id);
    if (binding === undefined) continue;
    // the variable's type is a pointer; operand 2 is what it points to
    let type = types.get(variable.type)![2];
    let info = types.get(type)!;
    let count = 1;
    if (info[0] === OP_TYPE_ARRAY) {
      count = constants.get(info[2]) ?? 1;
      type = info[1];
      info = types.get(type)!;
    }
    let kind: BindingKind;
    if (info[0] === OP_TYPE_SAMPLER) kind = "sampler";
    else if (info[0] === OP_TYPE_IMAGE) {
      // operand 6 of OpTypeImage says how it's used: 1 sampled, 2 storage
      kind = info[6] === 2 ? "storage-image" : "texture";
    } else if (info[0] === OP_TYPE_STRUCT) {
      kind =
        variable.storage === STORAGE_STORAGE_BUFFER ||
        blocks.get(type) === "storage-buffer"
          ? "storage-buffer"
          : "uniform";
    } else {
      throw new Error(
        `binding ${binding} has a kind of resource that isn't supported (opcode ${info[0]})`,
      );
    }
    // blocks are known by their type's name, like cbFSR3UPSCALER_t
    const name =
      info[0] === OP_TYPE_STRUCT
        ? (names.get(type) ?? "").replace(/_t$/, "")
        : (names.get(variable.id) ?? "");
    found.push({ id: variable.id, binding, kind, count, name });
  }
  return { variables: found, capabilities: [...new Set(capabilities)].sort() };
}

const TYPE_OPCODES = new Set([
  OP_TYPE_IMAGE,
  OP_TYPE_SAMPLER,
  OP_TYPE_ARRAY,
  OP_TYPE_STRUCT,
  OP_TYPE_POINTER,
]);

/**
 * Lists a compute pass's bindings and the capabilities it needs. The
 * optimizer removes unused bindings but also the names, so the bindings
 * come from `spirv` and their names from `named`, the same pass compiled
 * without optimizing.
 */
function reflect(
  spirv: Uint8Array,
  named: Uint8Array,
): { bindings: Binding[]; capabilities: string[] } {
  const used = scan(spirv);
  const names = new Map(
    scan(named).variables.map((variable) => [variable.binding, variable.name]),
  );
  const bindings = used.variables
    .map(({ binding, kind, count }) => {
      const name = names.get(binding);
      if (!name) throw new Error(`binding ${binding} has no name`);
      return { binding, kind, name, count };
    })
    .sort((a, b) => a.binding - b.binding);
  return { bindings, capabilities: used.capabilities };
}

/** Reads a nul-terminated string packed into SPIR-V words */
function read_string(words: Uint32Array): string {
  const bytes = new Uint8Array(
    words.buffer,
    words.byteOffset,
    words.byteLength,
  );
  const end = bytes.indexOf(0);
  return new TextDecoder().decode(bytes.subarray(0, end < 0 ? undefined : end));
}

/** `ffx_fsr3upscaler_prepare_inputs_pass.glsl` → `prepareInputs` */
function pass_name(file: string, folder: string): string {
  const words = file
    .replace(/\.glsl$/, "")
    .replace(/^ffx_/, "")
    .replace(`${folder}_`, "")
    .replace(/_pass(_v5)?$/, "")
    .replace(/_pass_v5$/, "")
    .split("_");
  return words
    .map((word, i) => (i === 0 ? word : word[0].toUpperCase() + word.slice(1)))
    .join("");
}

/**
 * Formats generated TypeScript the way `bun format` does, so formatting the
 * repository leaves the generated files alone and `--check` keeps matching
 * them. `path` is where the file goes, so the project's settings apply.
 */
async function format_typescript(
  path: string,
  source: string,
): Promise<string> {
  const formatter = Bun.spawn(
    [process.execPath, "fmt", "--no-script", "--stdin-filepath", path],
    { cwd: ROOT, stdin: new Blob([source]), stdout: "pipe", stderr: "pipe" },
  );
  const [formatted, errors, exitCode] = await Promise.all([
    new Response(formatter.stdout).text(),
    new Response(formatter.stderr).text(),
    formatter.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(
      `bun fmt couldn't format the code generated for ${relative(ROOT, path)}:\n${errors}`,
    );
  }
  return formatted;
}

// ---------------------------------------------------------------------------

const shaderc = load_shaderc();
if (process.argv.includes("--can-compile")) process.exit(0);
const checking = process.argv.includes("--check");
let stale = false;
for (const target of OUTPUTS) {
  let output = `// Generated by shaders/compile.ts. Don't edit it: change the shaders, then
// run \`bun run shaders\`. ${target.note}
`;
  if (target.license) {
    const license = await Bun.file(
      join(ROOT, "shaders", target.license),
    ).text();
    output += "//\n";
    for (const line of license.trimEnd().split("\n")) {
      output += line ? `// ${line}\n` : "//\n";
    }
  }
  if (target.effects || target.programs) {
    output += `\nimport type { ShaderProgram } from "../../gpu/vulkan.js";\n`;
  }
  for (const program of target.programs ?? []) {
    const path = join(ROOT, "shaders", program.file);
    const source = await read_with_includes(path);
    const spirv = compile(shaderc, source, program.file);
    const named = compile(shaderc, source, program.file, {
      optimize: false,
    });
    const { bindings, capabilities } = reflect(spirv, named);
    output += `\n/** SPIR-V for ${program.about} (shaders/${program.file}), with what it binds */\nexport const ${program.name}: ShaderProgram = {\n  spirv:\n    "${spirv.toBase64()}",\n  bindings: ${JSON.stringify(bindings)},\n  capabilities: ${JSON.stringify(capabilities)},\n};\n`;
    console.log(
      `${program.file}: ${spirv.length} bytes of SPIR-V, ${bindings.length} bindings`,
    );
  }
  for (const effect of target.effects ?? []) {
    const folder = join(FFX, "passes", effect.folder);
    const files = [...new Bun.Glob("*.glsl").scanSync(folder)].sort();
    output += `\n/** SPIR-V for ${effect.about} (shaders/ffx/passes/${effect.folder}), with what each pass binds */\nexport const ${effect.name} = {\n`;
    for (const file of files) {
      const path = join(folder, file);
      const source = await read_with_includes(path, [join(FFX, "include")]);
      const defines = { ...FFX_DEFINES, ...effect.defines };
      const name = `ffx/passes/${effect.folder}/${file}`;
      const spirv = compile(shaderc, source, name, { defines });
      const named = compile(shaderc, source, name, {
        defines,
        optimize: false,
      });
      const { bindings, capabilities } = reflect(spirv, named);
      output += `  ${pass_name(file, effect.folder)}: {\n    spirv:\n      "${spirv.toBase64()}",\n    bindings: ${JSON.stringify(bindings)},\n    capabilities: ${JSON.stringify(capabilities)},\n  },\n`;
      console.log(
        `ffx/passes/${effect.folder}/${file}: ${spirv.length} bytes of SPIR-V, ${bindings.length} bindings`,
      );
    }
    output += `} satisfies Record<string, ShaderProgram>;\n`;
  }
  for (const shader of target.shaders ?? []) {
    const path = join(ROOT, "shaders", shader.file);
    const spirv = compile(shaderc, await read_with_includes(path), shader.file);
    output += `\n/** SPIR-V for ${shader.about} (shaders/${shader.file}), as base64 */\nexport const ${shader.name} =\n  "${spirv.toBase64()}";\n`;
    console.log(`${shader.file}: ${spirv.length} bytes of SPIR-V`);
  }
  const path = join(ROOT, target.file);
  output = await format_typescript(path, output);
  if (checking) {
    const file = Bun.file(path);
    if (!(await file.exists()) || (await file.text()) !== output) {
      console.error(`${target.file} is out of date: run \`bun run shaders\``);
      stale = true;
    } else console.log(`${target.file} is up to date`);
  } else {
    await Bun.write(path, output);
    console.log(`Wrote ${target.file}`);
  }
}
if (stale) process.exit(1);
