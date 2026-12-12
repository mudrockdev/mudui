/**
 * A small Vulkan client over `bun:ffi`, for running shaders on the GPU. It
 * covers only what mudui needs: storage buffers, compute pipelines, and
 * graphics pipelines that draw into images, recorded into one command buffer
 * at a time while the CPU waits for the GPU to finish.
 *
 * Vulkan comes from the system: `libvulkan.so.1` on Linux, `vulkan-1.dll` on
 * Windows, and `libvulkan.1.dylib` with MoltenVK on macOS. mudui works
 * without it; callers fall back to the CPU when {@link sharedGpu} returns
 * nothing.
 *
 * Vulkan takes its arguments as C structs. They are written into byte
 * arrays here, laid out like `vulkan_core.h` on 64-bit systems. A test
 * compiles the layouts and constants below against the real header.
 */
import { dlopen, ptr, toArrayBuffer, type Pointer } from "bun:ffi";

/** What went wrong when Vulkan couldn't be used */
export class GpuError extends Error {
  override name = "GpuError";
}

/** What kind of device a {@link Gpu} is */
export type GpuKind =
  "discrete" | "integrated" | "virtual" | "software" | "other";

const KINDS: GpuKind[] = [
  "other",
  "integrated",
  "discrete",
  "virtual",
  "software",
];
/** Which kinds to prefer when there are several devices */
const PREFERENCE: GpuKind[] = [
  "discrete",
  "integrated",
  "virtual",
  "other",
  "software",
];

// ---------------------------------------------------------------------------
// Constants from vulkan_core.h, named like there without the VK_ prefix

/** @internal Exported for the test that checks them against the header */
export const VK = {
  API_VERSION_1_0: 1 << 22,
  API_VERSION_1_1: (1 << 22) | (1 << 12),
  API_VERSION_1_2: (1 << 22) | (2 << 12),
  SUCCESS: 0,
  TIMEOUT: 2,
  ERROR_INCOMPATIBLE_DRIVER: -9,
  ERROR_FRAGMENTED_POOL: -12,
  ERROR_OUT_OF_POOL_MEMORY: -1000069000,
  SUBPASS_EXTERNAL: 0xffffffff,

  STRUCTURE_TYPE_APPLICATION_INFO: 0,
  STRUCTURE_TYPE_INSTANCE_CREATE_INFO: 1,
  STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO: 2,
  STRUCTURE_TYPE_DEVICE_CREATE_INFO: 3,
  STRUCTURE_TYPE_SUBMIT_INFO: 4,
  STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO: 5,
  STRUCTURE_TYPE_FENCE_CREATE_INFO: 8,
  STRUCTURE_TYPE_BUFFER_CREATE_INFO: 12,
  STRUCTURE_TYPE_IMAGE_CREATE_INFO: 14,
  STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO: 15,
  STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO: 16,
  STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO: 18,
  STRUCTURE_TYPE_PIPELINE_VERTEX_INPUT_STATE_CREATE_INFO: 19,
  STRUCTURE_TYPE_PIPELINE_INPUT_ASSEMBLY_STATE_CREATE_INFO: 20,
  STRUCTURE_TYPE_PIPELINE_VIEWPORT_STATE_CREATE_INFO: 22,
  STRUCTURE_TYPE_PIPELINE_RASTERIZATION_STATE_CREATE_INFO: 23,
  STRUCTURE_TYPE_PIPELINE_MULTISAMPLE_STATE_CREATE_INFO: 24,
  STRUCTURE_TYPE_PIPELINE_DEPTH_STENCIL_STATE_CREATE_INFO: 25,
  STRUCTURE_TYPE_PIPELINE_COLOR_BLEND_STATE_CREATE_INFO: 26,
  STRUCTURE_TYPE_PIPELINE_DYNAMIC_STATE_CREATE_INFO: 27,
  STRUCTURE_TYPE_GRAPHICS_PIPELINE_CREATE_INFO: 28,
  STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO: 29,
  STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO: 30,
  STRUCTURE_TYPE_SAMPLER_CREATE_INFO: 31,
  STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO: 32,
  STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO: 33,
  STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO: 34,
  STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET: 35,
  STRUCTURE_TYPE_FRAMEBUFFER_CREATE_INFO: 37,
  STRUCTURE_TYPE_RENDER_PASS_CREATE_INFO: 38,
  STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO: 39,
  STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO: 40,
  STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO: 42,
  STRUCTURE_TYPE_RENDER_PASS_BEGIN_INFO: 43,
  STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER: 45,
  STRUCTURE_TYPE_MEMORY_BARRIER: 46,
  STRUCTURE_TYPE_PHYSICAL_DEVICE_PROPERTIES_2: 1000059001,
  STRUCTURE_TYPE_PHYSICAL_DEVICE_SUBGROUP_PROPERTIES: 1000094000,

  QUEUE_GRAPHICS_BIT: 0x1,
  QUEUE_COMPUTE_BIT: 0x2,
  BUFFER_USAGE_TRANSFER_SRC_BIT: 0x1,
  BUFFER_USAGE_TRANSFER_DST_BIT: 0x2,
  BUFFER_USAGE_UNIFORM_BUFFER_BIT: 0x10,
  BUFFER_USAGE_STORAGE_BUFFER_BIT: 0x20,
  IMAGE_USAGE_TRANSFER_SRC_BIT: 0x1,
  IMAGE_USAGE_TRANSFER_DST_BIT: 0x2,
  IMAGE_USAGE_SAMPLED_BIT: 0x4,
  IMAGE_USAGE_STORAGE_BIT: 0x8,
  IMAGE_USAGE_COLOR_ATTACHMENT_BIT: 0x10,
  IMAGE_USAGE_DEPTH_STENCIL_ATTACHMENT_BIT: 0x20,
  MEMORY_PROPERTY_DEVICE_LOCAL_BIT: 0x1,
  MEMORY_PROPERTY_HOST_VISIBLE_BIT: 0x2,
  MEMORY_PROPERTY_HOST_COHERENT_BIT: 0x4,
  MEMORY_PROPERTY_HOST_CACHED_BIT: 0x8,
  DESCRIPTOR_TYPE_SAMPLER: 0,
  DESCRIPTOR_TYPE_SAMPLED_IMAGE: 2,
  DESCRIPTOR_TYPE_STORAGE_IMAGE: 3,
  DESCRIPTOR_TYPE_UNIFORM_BUFFER: 6,
  DESCRIPTOR_TYPE_STORAGE_BUFFER: 7,
  SHADER_STAGE_VERTEX_BIT: 0x1,
  SHADER_STAGE_FRAGMENT_BIT: 0x10,
  SHADER_STAGE_COMPUTE_BIT: 0x20,
  PIPELINE_BIND_POINT_GRAPHICS: 0,
  PIPELINE_BIND_POINT_COMPUTE: 1,
  COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT: 0x2,
  COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT: 0x1,
  INSTANCE_CREATE_ENUMERATE_PORTABILITY_BIT_KHR: 0x1,

  PIPELINE_STAGE_TOP_OF_PIPE_BIT: 0x1,
  PIPELINE_STAGE_EARLY_FRAGMENT_TESTS_BIT: 0x100,
  PIPELINE_STAGE_LATE_FRAGMENT_TESTS_BIT: 0x200,
  PIPELINE_STAGE_COLOR_ATTACHMENT_OUTPUT_BIT: 0x400,
  PIPELINE_STAGE_COMPUTE_SHADER_BIT: 0x800,
  PIPELINE_STAGE_TRANSFER_BIT: 0x1000,
  PIPELINE_STAGE_HOST_BIT: 0x4000,
  PIPELINE_STAGE_ALL_COMMANDS_BIT: 0x10000,
  ACCESS_SHADER_READ_BIT: 0x20,
  ACCESS_SHADER_WRITE_BIT: 0x40,
  ACCESS_COLOR_ATTACHMENT_WRITE_BIT: 0x100,
  ACCESS_DEPTH_STENCIL_ATTACHMENT_WRITE_BIT: 0x400,
  ACCESS_TRANSFER_READ_BIT: 0x800,
  ACCESS_TRANSFER_WRITE_BIT: 0x1000,
  ACCESS_HOST_READ_BIT: 0x2000,
  ACCESS_MEMORY_READ_BIT: 0x8000,
  ACCESS_MEMORY_WRITE_BIT: 0x10000,

  FORMAT_R8_UNORM: 9,
  FORMAT_R8_UINT: 13,
  FORMAT_R8G8_UNORM: 16,
  FORMAT_R8G8_UINT: 20,
  FORMAT_R8G8B8A8_UNORM: 37,
  FORMAT_R8G8B8A8_SRGB: 43,
  FORMAT_R16_UNORM: 70,
  FORMAT_R16_SNORM: 71,
  FORMAT_R16_UINT: 74,
  FORMAT_R16_SFLOAT: 76,
  FORMAT_R16G16_UINT: 81,
  FORMAT_R16G16_SINT: 82,
  FORMAT_R16G16_SFLOAT: 83,
  FORMAT_R16G16B16A16_SFLOAT: 97,
  FORMAT_R32_UINT: 98,
  FORMAT_R32_SFLOAT: 100,
  FORMAT_R32G32_SFLOAT: 103,
  FORMAT_R32G32B32A32_UINT: 107,
  FORMAT_R32G32B32A32_SFLOAT: 109,
  FORMAT_B10G11R11_UFLOAT_PACK32: 122,
  FORMAT_D32_SFLOAT: 126,
  FORMAT_FEATURE_SAMPLED_IMAGE_BIT: 0x1,
  FORMAT_FEATURE_STORAGE_IMAGE_BIT: 0x2,
  FILTER_NEAREST: 0,
  FILTER_LINEAR: 1,
  SAMPLER_MIPMAP_MODE_NEAREST: 0,
  SAMPLER_MIPMAP_MODE_LINEAR: 1,
  SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE: 2,
  SUBGROUP_FEATURE_BASIC_BIT: 0x1,
  SUBGROUP_FEATURE_VOTE_BIT: 0x2,
  SUBGROUP_FEATURE_ARITHMETIC_BIT: 0x4,
  SUBGROUP_FEATURE_BALLOT_BIT: 0x8,
  SUBGROUP_FEATURE_SHUFFLE_BIT: 0x10,
  SUBGROUP_FEATURE_SHUFFLE_RELATIVE_BIT: 0x20,
  SUBGROUP_FEATURE_CLUSTERED_BIT: 0x40,
  SUBGROUP_FEATURE_QUAD_BIT: 0x80,
  QUEUE_FAMILY_IGNORED: 0xffffffff,
  REMAINING_MIP_LEVELS: 0xffffffff,
  IMAGE_CREATE_MUTABLE_FORMAT_BIT: 0x8,
  IMAGE_TYPE_2D: 1,
  IMAGE_VIEW_TYPE_2D: 1,
  IMAGE_TILING_OPTIMAL: 0,
  SAMPLE_COUNT_1_BIT: 1,
  IMAGE_ASPECT_COLOR_BIT: 0x1,
  IMAGE_ASPECT_DEPTH_BIT: 0x2,
  IMAGE_LAYOUT_UNDEFINED: 0,
  IMAGE_LAYOUT_GENERAL: 1,
  IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL: 2,
  IMAGE_LAYOUT_DEPTH_STENCIL_ATTACHMENT_OPTIMAL: 3,
  IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL: 6,
  ATTACHMENT_LOAD_OP_CLEAR: 1,
  ATTACHMENT_LOAD_OP_DONT_CARE: 2,
  ATTACHMENT_STORE_OP_STORE: 0,
  ATTACHMENT_STORE_OP_DONT_CARE: 1,
  SUBPASS_CONTENTS_INLINE: 0,

  PRIMITIVE_TOPOLOGY_LINE_LIST: 1,
  PRIMITIVE_TOPOLOGY_TRIANGLE_LIST: 3,
  POLYGON_MODE_FILL: 0,
  CULL_MODE_NONE: 0,
  FRONT_FACE_COUNTER_CLOCKWISE: 0,
  COMPARE_OP_LESS: 1,
  COMPARE_OP_LESS_OR_EQUAL: 3,
  COMPARE_OP_ALWAYS: 7,
  BLEND_FACTOR_ZERO: 0,
  BLEND_FACTOR_ONE: 1,
  BLEND_FACTOR_SRC_ALPHA: 6,
  BLEND_FACTOR_ONE_MINUS_SRC_ALPHA: 7,
  BLEND_OP_ADD: 0,
  DYNAMIC_STATE_VIEWPORT: 0,
  DYNAMIC_STATE_SCISSOR: 1,
} as const;

/** How long to wait for the GPU before giving up: 10 seconds, in nanoseconds */
const WAIT_TIMEOUT = 10_000_000_000n;

const ERROR_NAMES: Record<number, string> = {
  [-1]: "out of memory",
  [-2]: "out of GPU memory",
  [-3]: "the driver failed to start",
  [-4]: "the GPU stopped responding",
  [-5]: "memory couldn't be mapped",
  [-6]: "a layer is missing",
  [-7]: "an extension is missing",
  [-8]: "a feature is missing",
  [-9]: "no compatible driver",
  [-10]: "too many objects",
  [-11]: "the format isn't supported",
};

// ---------------------------------------------------------------------------
// Struct layouts

type Scalar = "u32" | "i32" | "f32" | "u64" | "ptr";
type FieldType = Scalar | Layout;
interface Layout {
  size: number;
  align: number;
  fields: Map<string, { offset: number; type: FieldType }>;
}

const SCALAR_SIZES: Record<Scalar, number> = {
  u32: 4,
  i32: 4,
  f32: 4,
  u64: 8,
  ptr: 8,
};

function round_up(value: number, multiple: number): number {
  return Math.ceil(value / multiple) * multiple;
}

/** Lays out a C struct: each field aligned to its own size, like a C compiler does */
function layout(fields: Record<string, FieldType>): Layout {
  const map = new Map<string, { offset: number; type: FieldType }>();
  let offset = 0;
  let align = 1;
  for (const [name, type] of Object.entries(fields)) {
    const size = typeof type === "string" ? SCALAR_SIZES[type] : type.size;
    const field_align = typeof type === "string" ? size : type.align;
    offset = round_up(offset, field_align);
    map.set(name, { offset, type });
    offset += size;
    align = Math.max(align, field_align);
  }
  return { size: round_up(offset, align), align, fields: map };
}

// Non-dispatchable handles (buffers, pipelines and so on) are 64-bit
// numbers, so they are "u64" fields. Dispatchable ones are pointers.
const ApplicationInfo = layout({
  sType: "u32",
  pNext: "ptr",
  pApplicationName: "ptr",
  applicationVersion: "u32",
  pEngineName: "ptr",
  engineVersion: "u32",
  apiVersion: "u32",
});
const InstanceCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  pApplicationInfo: "ptr",
  enabledLayerCount: "u32",
  ppEnabledLayerNames: "ptr",
  enabledExtensionCount: "u32",
  ppEnabledExtensionNames: "ptr",
});
const DeviceQueueCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  queueFamilyIndex: "u32",
  queueCount: "u32",
  pQueuePriorities: "ptr",
});
const DeviceCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  queueCreateInfoCount: "u32",
  pQueueCreateInfos: "ptr",
  enabledLayerCount: "u32",
  ppEnabledLayerNames: "ptr",
  enabledExtensionCount: "u32",
  ppEnabledExtensionNames: "ptr",
  pEnabledFeatures: "ptr",
});
const BufferCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  size: "u64",
  usage: "u32",
  sharingMode: "u32",
  queueFamilyIndexCount: "u32",
  pQueueFamilyIndices: "ptr",
});
const MemoryAllocateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  allocationSize: "u64",
  memoryTypeIndex: "u32",
});
const ShaderModuleCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  codeSize: "u64",
  pCode: "ptr",
});
const DescriptorSetLayoutBinding = layout({
  binding: "u32",
  descriptorType: "u32",
  descriptorCount: "u32",
  stageFlags: "u32",
  pImmutableSamplers: "ptr",
});
const DescriptorSetLayoutCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  bindingCount: "u32",
  pBindings: "ptr",
});
const PushConstantRange = layout({
  stageFlags: "u32",
  offset: "u32",
  size: "u32",
});
const PipelineLayoutCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  setLayoutCount: "u32",
  pSetLayouts: "ptr",
  pushConstantRangeCount: "u32",
  pPushConstantRanges: "ptr",
});
const PipelineShaderStageCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  stage: "u32",
  module: "u64",
  pName: "ptr",
  pSpecializationInfo: "ptr",
});
const ComputePipelineCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  stage: PipelineShaderStageCreateInfo,
  layout: "u64",
  basePipelineHandle: "u64",
  basePipelineIndex: "i32",
});
const DescriptorPoolSize = layout({ type: "u32", descriptorCount: "u32" });
const DescriptorPoolCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  maxSets: "u32",
  poolSizeCount: "u32",
  pPoolSizes: "ptr",
});
const DescriptorSetAllocateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  descriptorPool: "u64",
  descriptorSetCount: "u32",
  pSetLayouts: "ptr",
});
const BufferCopy = layout({
  srcOffset: "u64",
  dstOffset: "u64",
  size: "u64",
});
const DescriptorBufferInfo = layout({
  buffer: "u64",
  offset: "u64",
  range: "u64",
});
const WriteDescriptorSet = layout({
  sType: "u32",
  pNext: "ptr",
  dstSet: "u64",
  dstBinding: "u32",
  dstArrayElement: "u32",
  descriptorCount: "u32",
  descriptorType: "u32",
  pImageInfo: "ptr",
  pBufferInfo: "ptr",
  pTexelBufferView: "ptr",
});
const CommandPoolCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  queueFamilyIndex: "u32",
});
const CommandBufferAllocateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  commandPool: "u64",
  level: "u32",
  commandBufferCount: "u32",
});
const CommandBufferBeginInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  pInheritanceInfo: "ptr",
});
const MemoryBarrier = layout({
  sType: "u32",
  pNext: "ptr",
  srcAccessMask: "u32",
  dstAccessMask: "u32",
});
const FenceCreateInfo = layout({ sType: "u32", pNext: "ptr", flags: "u32" });
const SubmitInfo = layout({
  sType: "u32",
  pNext: "ptr",
  waitSemaphoreCount: "u32",
  pWaitSemaphores: "ptr",
  pWaitDstStageMask: "ptr",
  commandBufferCount: "u32",
  pCommandBuffers: "ptr",
  signalSemaphoreCount: "u32",
  pSignalSemaphores: "ptr",
});

// Images and render passes
const Extent2D = layout({ width: "u32", height: "u32" });
const Extent3D = layout({ width: "u32", height: "u32", depth: "u32" });
const Offset2D = layout({ x: "i32", y: "i32" });
const Offset3D = layout({ x: "i32", y: "i32", z: "i32" });
const Rect2D = layout({ offset: Offset2D, extent: Extent2D });
const ComponentMapping = layout({ r: "u32", g: "u32", b: "u32", a: "u32" });
const ImageSubresourceRange = layout({
  aspectMask: "u32",
  baseMipLevel: "u32",
  levelCount: "u32",
  baseArrayLayer: "u32",
  layerCount: "u32",
});
const ImageSubresourceLayers = layout({
  aspectMask: "u32",
  mipLevel: "u32",
  baseArrayLayer: "u32",
  layerCount: "u32",
});
const ImageCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  imageType: "u32",
  format: "u32",
  extent: Extent3D,
  mipLevels: "u32",
  arrayLayers: "u32",
  samples: "u32",
  tiling: "u32",
  usage: "u32",
  sharingMode: "u32",
  queueFamilyIndexCount: "u32",
  pQueueFamilyIndices: "ptr",
  initialLayout: "u32",
});
const ImageViewCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  image: "u64",
  viewType: "u32",
  format: "u32",
  components: ComponentMapping,
  subresourceRange: ImageSubresourceRange,
});
const AttachmentDescription = layout({
  flags: "u32",
  format: "u32",
  samples: "u32",
  loadOp: "u32",
  storeOp: "u32",
  stencilLoadOp: "u32",
  stencilStoreOp: "u32",
  initialLayout: "u32",
  finalLayout: "u32",
});
const AttachmentReference = layout({ attachment: "u32", layout: "u32" });
const SubpassDescription = layout({
  flags: "u32",
  pipelineBindPoint: "u32",
  inputAttachmentCount: "u32",
  pInputAttachments: "ptr",
  colorAttachmentCount: "u32",
  pColorAttachments: "ptr",
  pResolveAttachments: "ptr",
  pDepthStencilAttachment: "ptr",
  preserveAttachmentCount: "u32",
  pPreserveAttachments: "ptr",
});
const SubpassDependency = layout({
  srcSubpass: "u32",
  dstSubpass: "u32",
  srcStageMask: "u32",
  dstStageMask: "u32",
  srcAccessMask: "u32",
  dstAccessMask: "u32",
  dependencyFlags: "u32",
});
const RenderPassCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  attachmentCount: "u32",
  pAttachments: "ptr",
  subpassCount: "u32",
  pSubpasses: "ptr",
  dependencyCount: "u32",
  pDependencies: "ptr",
});
const FramebufferCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  renderPass: "u64",
  attachmentCount: "u32",
  pAttachments: "ptr",
  width: "u32",
  height: "u32",
  layers: "u32",
});
const RenderPassBeginInfo = layout({
  sType: "u32",
  pNext: "ptr",
  renderPass: "u64",
  framebuffer: "u64",
  renderArea: Rect2D,
  clearValueCount: "u32",
  pClearValues: "ptr",
});
const Viewport = layout({
  x: "f32",
  y: "f32",
  width: "f32",
  height: "f32",
  minDepth: "f32",
  maxDepth: "f32",
});
const BufferImageCopy = layout({
  bufferOffset: "u64",
  bufferRowLength: "u32",
  bufferImageHeight: "u32",
  imageSubresource: ImageSubresourceLayers,
  imageOffset: Offset3D,
  imageExtent: Extent3D,
});

const SamplerCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  magFilter: "u32",
  minFilter: "u32",
  mipmapMode: "u32",
  addressModeU: "u32",
  addressModeV: "u32",
  addressModeW: "u32",
  mipLodBias: "f32",
  anisotropyEnable: "u32",
  maxAnisotropy: "f32",
  compareEnable: "u32",
  compareOp: "u32",
  minLod: "f32",
  maxLod: "f32",
  borderColor: "u32",
  unnormalizedCoordinates: "u32",
});
const DescriptorImageInfo = layout({
  sampler: "u64",
  imageView: "u64",
  imageLayout: "u32",
});
const ImageCopy = layout({
  srcSubresource: ImageSubresourceLayers,
  srcOffset: Offset3D,
  dstSubresource: ImageSubresourceLayers,
  dstOffset: Offset3D,
  extent: Extent3D,
});
const ImageMemoryBarrier = layout({
  sType: "u32",
  pNext: "ptr",
  srcAccessMask: "u32",
  dstAccessMask: "u32",
  oldLayout: "u32",
  newLayout: "u32",
  srcQueueFamilyIndex: "u32",
  dstQueueFamilyIndex: "u32",
  image: "u64",
  subresourceRange: ImageSubresourceRange,
});
const PhysicalDeviceSubgroupProperties = layout({
  sType: "u32",
  pNext: "ptr",
  subgroupSize: "u32",
  supportedStages: "u32",
  supportedOperations: "u32",
  quadOperationsInAllStages: "u32",
});

// Graphics pipelines
const PipelineVertexInputStateCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  vertexBindingDescriptionCount: "u32",
  pVertexBindingDescriptions: "ptr",
  vertexAttributeDescriptionCount: "u32",
  pVertexAttributeDescriptions: "ptr",
});
const PipelineInputAssemblyStateCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  topology: "u32",
  primitiveRestartEnable: "u32",
});
const PipelineViewportStateCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  viewportCount: "u32",
  pViewports: "ptr",
  scissorCount: "u32",
  pScissors: "ptr",
});
const PipelineRasterizationStateCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  depthClampEnable: "u32",
  rasterizerDiscardEnable: "u32",
  polygonMode: "u32",
  cullMode: "u32",
  frontFace: "u32",
  depthBiasEnable: "u32",
  depthBiasConstantFactor: "f32",
  depthBiasClamp: "f32",
  depthBiasSlopeFactor: "f32",
  lineWidth: "f32",
});
const PipelineMultisampleStateCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  rasterizationSamples: "u32",
  sampleShadingEnable: "u32",
  minSampleShading: "f32",
  pSampleMask: "ptr",
  alphaToCoverageEnable: "u32",
  alphaToOneEnable: "u32",
});
const StencilOpState = layout({
  failOp: "u32",
  passOp: "u32",
  depthFailOp: "u32",
  compareOp: "u32",
  compareMask: "u32",
  writeMask: "u32",
  reference: "u32",
});
const PipelineDepthStencilStateCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  depthTestEnable: "u32",
  depthWriteEnable: "u32",
  depthCompareOp: "u32",
  depthBoundsTestEnable: "u32",
  stencilTestEnable: "u32",
  front: StencilOpState,
  back: StencilOpState,
  minDepthBounds: "f32",
  maxDepthBounds: "f32",
});
const PipelineColorBlendAttachmentState = layout({
  blendEnable: "u32",
  srcColorBlendFactor: "u32",
  dstColorBlendFactor: "u32",
  colorBlendOp: "u32",
  srcAlphaBlendFactor: "u32",
  dstAlphaBlendFactor: "u32",
  alphaBlendOp: "u32",
  colorWriteMask: "u32",
});
const BlendConstants = layout({ r: "f32", g: "f32", b: "f32", a: "f32" });
const PipelineColorBlendStateCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  logicOpEnable: "u32",
  logicOp: "u32",
  attachmentCount: "u32",
  pAttachments: "ptr",
  blendConstants: BlendConstants,
});
const PipelineDynamicStateCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  dynamicStateCount: "u32",
  pDynamicStates: "ptr",
});
const GraphicsPipelineCreateInfo = layout({
  sType: "u32",
  pNext: "ptr",
  flags: "u32",
  stageCount: "u32",
  pStages: "ptr",
  pVertexInputState: "ptr",
  pInputAssemblyState: "ptr",
  pTessellationState: "ptr",
  pViewportState: "ptr",
  pRasterizationState: "ptr",
  pMultisampleState: "ptr",
  pDepthStencilState: "ptr",
  pColorBlendState: "ptr",
  pDynamicState: "ptr",
  layout: "u64",
  renderPass: "u64",
  subpass: "u32",
  basePipelineHandle: "u64",
  basePipelineIndex: "i32",
});

// Structs Vulkan fills in; only the fields read here
const PHYSICAL_DEVICE_PROPERTIES_SIZE = 824;
const PROPERTIES_DEVICE_TYPE = 16;
const PROPERTIES_DEVICE_NAME = 20;
const NAME_LENGTH = 256;
const FEATURES_SIZE = 220;
const FEATURES_INDEPENDENT_BLEND = 12;
const FEATURES_STORAGE_IMAGE_EXTENDED_FORMATS = 116;
const FEATURES_STORAGE_IMAGE_READ_WITHOUT_FORMAT = 124;
const FEATURES_STORAGE_IMAGE_WRITE_WITHOUT_FORMAT = 128;
const PROPERTIES_API_VERSION = 0;
/** VkPhysicalDeviceProperties2: sType and pNext, then the properties */
const PROPERTIES_2_PROPERTIES = 16;
const PROPERTIES_2_SIZE = 840;
const FORMAT_PROPERTIES_SIZE = 12;
/** Features turned on when the GPU has them, by their offset in VkPhysicalDeviceFeatures */
const OPTIONAL_FEATURES = [
  FEATURES_INDEPENDENT_BLEND,
  // storage images of formats like r16f and rg16f, which FSR 3 writes
  FEATURES_STORAGE_IMAGE_EXTENDED_FORMATS,
  // storage images declared without a format, which FSR 3 has too
  FEATURES_STORAGE_IMAGE_READ_WITHOUT_FORMAT,
  FEATURES_STORAGE_IMAGE_WRITE_WITHOUT_FORMAT,
];
const FORMAT_OPTIMAL_TILING_FEATURES = 4;
const QUEUE_FAMILY_PROPERTIES_SIZE = 24;
const MEMORY_PROPERTIES_SIZE = 520;
const MEMORY_TYPES = 4;
const MEMORY_REQUIREMENTS_SIZE = 24;
const EXTENSION_PROPERTIES_SIZE = 260;

/** @internal Exported for the test that checks them against `vulkan_core.h` */
export const STRUCT_LAYOUTS = {
  VkApplicationInfo: ApplicationInfo,
  VkInstanceCreateInfo: InstanceCreateInfo,
  VkDeviceQueueCreateInfo: DeviceQueueCreateInfo,
  VkDeviceCreateInfo: DeviceCreateInfo,
  VkBufferCreateInfo: BufferCreateInfo,
  VkMemoryAllocateInfo: MemoryAllocateInfo,
  VkShaderModuleCreateInfo: ShaderModuleCreateInfo,
  VkDescriptorSetLayoutBinding: DescriptorSetLayoutBinding,
  VkDescriptorSetLayoutCreateInfo: DescriptorSetLayoutCreateInfo,
  VkPushConstantRange: PushConstantRange,
  VkPipelineLayoutCreateInfo: PipelineLayoutCreateInfo,
  VkPipelineShaderStageCreateInfo: PipelineShaderStageCreateInfo,
  VkComputePipelineCreateInfo: ComputePipelineCreateInfo,
  VkDescriptorPoolSize: DescriptorPoolSize,
  VkDescriptorPoolCreateInfo: DescriptorPoolCreateInfo,
  VkDescriptorSetAllocateInfo: DescriptorSetAllocateInfo,
  VkBufferCopy: BufferCopy,
  VkDescriptorBufferInfo: DescriptorBufferInfo,
  VkWriteDescriptorSet: WriteDescriptorSet,
  VkCommandPoolCreateInfo: CommandPoolCreateInfo,
  VkCommandBufferAllocateInfo: CommandBufferAllocateInfo,
  VkCommandBufferBeginInfo: CommandBufferBeginInfo,
  VkMemoryBarrier: MemoryBarrier,
  VkFenceCreateInfo: FenceCreateInfo,
  VkSubmitInfo: SubmitInfo,
  VkExtent2D: Extent2D,
  VkExtent3D: Extent3D,
  VkOffset2D: Offset2D,
  VkOffset3D: Offset3D,
  VkRect2D: Rect2D,
  VkComponentMapping: ComponentMapping,
  VkImageSubresourceRange: ImageSubresourceRange,
  VkImageSubresourceLayers: ImageSubresourceLayers,
  VkImageCreateInfo: ImageCreateInfo,
  VkImageViewCreateInfo: ImageViewCreateInfo,
  VkAttachmentDescription: AttachmentDescription,
  VkAttachmentReference: AttachmentReference,
  VkSubpassDescription: SubpassDescription,
  VkSubpassDependency: SubpassDependency,
  VkRenderPassCreateInfo: RenderPassCreateInfo,
  VkFramebufferCreateInfo: FramebufferCreateInfo,
  VkRenderPassBeginInfo: RenderPassBeginInfo,
  VkViewport: Viewport,
  VkBufferImageCopy: BufferImageCopy,
  VkSamplerCreateInfo: SamplerCreateInfo,
  VkDescriptorImageInfo: DescriptorImageInfo,
  VkImageCopy: ImageCopy,
  VkImageMemoryBarrier: ImageMemoryBarrier,
  VkPhysicalDeviceSubgroupProperties: PhysicalDeviceSubgroupProperties,
  VkPipelineVertexInputStateCreateInfo: PipelineVertexInputStateCreateInfo,
  VkPipelineInputAssemblyStateCreateInfo: PipelineInputAssemblyStateCreateInfo,
  VkPipelineViewportStateCreateInfo: PipelineViewportStateCreateInfo,
  VkPipelineRasterizationStateCreateInfo: PipelineRasterizationStateCreateInfo,
  VkPipelineMultisampleStateCreateInfo: PipelineMultisampleStateCreateInfo,
  VkStencilOpState: StencilOpState,
  VkPipelineDepthStencilStateCreateInfo: PipelineDepthStencilStateCreateInfo,
  VkPipelineColorBlendAttachmentState: PipelineColorBlendAttachmentState,
  VkPipelineColorBlendStateCreateInfo: PipelineColorBlendStateCreateInfo,
  VkPipelineDynamicStateCreateInfo: PipelineDynamicStateCreateInfo,
  VkGraphicsPipelineCreateInfo: GraphicsPipelineCreateInfo,
};

/** @internal Sizes and offsets of the structs Vulkan fills in, for the layout test */
export const READ_LAYOUTS = {
  "sizeof(VkPhysicalDeviceProperties)": PHYSICAL_DEVICE_PROPERTIES_SIZE,
  "offsetof(VkPhysicalDeviceProperties, apiVersion)": PROPERTIES_API_VERSION,
  "offsetof(VkPhysicalDeviceProperties, deviceType)": PROPERTIES_DEVICE_TYPE,
  "offsetof(VkPhysicalDeviceProperties2, properties)": PROPERTIES_2_PROPERTIES,
  "sizeof(VkPhysicalDeviceProperties2)": PROPERTIES_2_SIZE,
  "offsetof(VkPhysicalDeviceProperties, deviceName)": PROPERTIES_DEVICE_NAME,
  "sizeof(VkPhysicalDeviceFeatures)": FEATURES_SIZE,
  "offsetof(VkPhysicalDeviceFeatures, independentBlend)":
    FEATURES_INDEPENDENT_BLEND,
  "offsetof(VkPhysicalDeviceFeatures, shaderStorageImageExtendedFormats)":
    FEATURES_STORAGE_IMAGE_EXTENDED_FORMATS,
  "offsetof(VkPhysicalDeviceFeatures, shaderStorageImageReadWithoutFormat)":
    FEATURES_STORAGE_IMAGE_READ_WITHOUT_FORMAT,
  "offsetof(VkPhysicalDeviceFeatures, shaderStorageImageWriteWithoutFormat)":
    FEATURES_STORAGE_IMAGE_WRITE_WITHOUT_FORMAT,
  "sizeof(VkFormatProperties)": FORMAT_PROPERTIES_SIZE,
  "offsetof(VkFormatProperties, optimalTilingFeatures)":
    FORMAT_OPTIMAL_TILING_FEATURES,
  "sizeof(VkQueueFamilyProperties)": QUEUE_FAMILY_PROPERTIES_SIZE,
  "sizeof(VkPhysicalDeviceMemoryProperties)": MEMORY_PROPERTIES_SIZE,
  "offsetof(VkPhysicalDeviceMemoryProperties, memoryTypes)": MEMORY_TYPES,
  "sizeof(VkMemoryRequirements)": MEMORY_REQUIREMENTS_SIZE,
  "sizeof(VkExtensionProperties)": EXTENSION_PROPERTIES_SIZE,
};

type Value = number | bigint | null | NodeJS.TypedArray | Values;
interface Values {
  [field: string]: Value;
}

/**
 * Builds the structs for Vulkan calls. Everything a struct points to is
 * kept here, so the garbage collector can't free it before the call that
 * reads it returns: keep the arena in a variable until then.
 */
class Arena {
  #keep: NodeJS.TypedArray[] = [];

  /** The address of `data`, or 0 for `null` */
  address(data: NodeJS.TypedArray | null): number {
    if (!data) return 0;
    this.#keep.push(data);
    return ptr(data);
  }

  struct(type: Layout, values: Values): Uint8Array {
    return this.array(type, [values]);
  }

  /** Several structs of the same type, one after another */
  array(type: Layout, list: Values[]): Uint8Array {
    const bytes = new Uint8Array(type.size * Math.max(1, list.length));
    const view = new DataView(bytes.buffer);
    list.forEach((values, i) => this.#write(view, i * type.size, type, values));
    this.#keep.push(bytes);
    return bytes;
  }

  /** A C string */
  text(text: string): Uint8Array {
    const bytes = new TextEncoder().encode(`${text}\0`);
    this.#keep.push(bytes);
    return bytes;
  }

  /** An array of pointers to C strings */
  texts(texts: string[]): BigUint64Array | null {
    if (texts.length === 0) return null;
    const pointers = new BigUint64Array(texts.length);
    texts.forEach(
      (text, i) => (pointers[i] = BigInt(this.address(this.text(text)))),
    );
    this.#keep.push(pointers);
    return pointers;
  }

  /** An array of 32-bit numbers, like a list of enum values */
  u32s(values: number[]): Uint32Array {
    const array = new Uint32Array(values);
    this.#keep.push(array);
    return array;
  }

  /** An array of handles */
  handles(values: bigint[]): BigUint64Array {
    const array = new BigUint64Array(values);
    this.#keep.push(array);
    return array;
  }

  #write(view: DataView, base: number, type: Layout, values: Values): void {
    for (const [name, value] of Object.entries(values)) {
      const field = type.fields.get(name);
      if (!field) throw new Error(`Vulkan struct has no field ${name}`);
      const offset = base + field.offset;
      if (typeof field.type !== "string") {
        this.#write(view, offset, field.type, value as Values);
      } else if (field.type === "u32") {
        view.setUint32(offset, Number(value), true);
      } else if (field.type === "i32") {
        view.setInt32(offset, Number(value), true);
      } else if (field.type === "f32") {
        view.setFloat32(offset, Number(value), true);
      } else if (field.type === "u64") {
        view.setBigUint64(offset, BigInt(value as number | bigint), true);
      } else {
        const address = ArrayBuffer.isView(value)
          ? this.address(value as NodeJS.TypedArray)
          : Number(value ?? 0);
        view.setBigUint64(offset, BigInt(address), true);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// The library

function library_name(): string {
  if (process.platform === "win32") return "vulkan-1.dll";
  if (process.platform === "darwin") return "libvulkan.1.dylib";
  return "libvulkan.so.1";
}

// "u64" arguments are non-dispatchable handles and sizes; "ptr" ones are
// dispatchable handles and pointers.
function load_vulkan() {
  const create = {
    args: ["ptr", "ptr", "ptr", "ptr"],
    returns: "i32",
  } as const;
  const destroy = { args: ["ptr", "u64", "ptr"], returns: "void" } as const;
  return dlopen(library_name(), {
    vkCreateInstance: { args: ["ptr", "ptr", "ptr"], returns: "i32" },
    vkDestroyInstance: { args: ["ptr", "ptr"], returns: "void" },
    vkEnumeratePhysicalDevices: {
      args: ["ptr", "ptr", "ptr"],
      returns: "i32",
    },
    vkGetPhysicalDeviceProperties: { args: ["ptr", "ptr"], returns: "void" },
    vkGetPhysicalDeviceFeatures: { args: ["ptr", "ptr"], returns: "void" },
    vkGetPhysicalDeviceProperties2: { args: ["ptr", "ptr"], returns: "void" },
    vkGetPhysicalDeviceFormatProperties: {
      args: ["ptr", "u32", "ptr"],
      returns: "void",
    },
    vkGetPhysicalDeviceQueueFamilyProperties: {
      args: ["ptr", "ptr", "ptr"],
      returns: "void",
    },
    vkGetPhysicalDeviceMemoryProperties: {
      args: ["ptr", "ptr"],
      returns: "void",
    },
    vkEnumerateDeviceExtensionProperties: {
      args: ["ptr", "ptr", "ptr", "ptr"],
      returns: "i32",
    },
    vkCreateDevice: create,
    vkDestroyDevice: { args: ["ptr", "ptr"], returns: "void" },
    vkDeviceWaitIdle: { args: ["ptr"], returns: "i32" },
    vkGetDeviceQueue: { args: ["ptr", "u32", "u32", "ptr"], returns: "void" },
    vkCreateBuffer: create,
    vkDestroyBuffer: destroy,
    vkGetBufferMemoryRequirements: {
      args: ["ptr", "u64", "ptr"],
      returns: "void",
    },
    vkCreateImage: create,
    vkDestroyImage: destroy,
    vkGetImageMemoryRequirements: {
      args: ["ptr", "u64", "ptr"],
      returns: "void",
    },
    vkCreateImageView: create,
    vkDestroyImageView: destroy,
    vkAllocateMemory: create,
    vkFreeMemory: destroy,
    vkBindBufferMemory: { args: ["ptr", "u64", "u64", "u64"], returns: "i32" },
    vkBindImageMemory: { args: ["ptr", "u64", "u64", "u64"], returns: "i32" },
    vkMapMemory: {
      args: ["ptr", "u64", "u64", "u64", "u32", "ptr"],
      returns: "i32",
    },
    vkCreateShaderModule: create,
    vkDestroyShaderModule: destroy,
    vkCreateDescriptorSetLayout: create,
    vkDestroyDescriptorSetLayout: destroy,
    vkCreatePipelineLayout: create,
    vkDestroyPipelineLayout: destroy,
    vkCreateComputePipelines: {
      args: ["ptr", "u64", "u32", "ptr", "ptr", "ptr"],
      returns: "i32",
    },
    vkCreateGraphicsPipelines: {
      args: ["ptr", "u64", "u32", "ptr", "ptr", "ptr"],
      returns: "i32",
    },
    vkDestroyPipeline: destroy,
    vkCreateRenderPass: create,
    vkDestroyRenderPass: destroy,
    vkCreateFramebuffer: create,
    vkDestroyFramebuffer: destroy,
    vkCreateDescriptorPool: create,
    vkDestroyDescriptorPool: destroy,
    vkResetDescriptorPool: { args: ["ptr", "u64", "u32"], returns: "i32" },
    vkCreateSampler: create,
    vkDestroySampler: destroy,
    vkAllocateDescriptorSets: { args: ["ptr", "ptr", "ptr"], returns: "i32" },
    vkUpdateDescriptorSets: {
      args: ["ptr", "u32", "ptr", "u32", "ptr"],
      returns: "void",
    },
    vkCreateCommandPool: create,
    vkDestroyCommandPool: destroy,
    vkAllocateCommandBuffers: { args: ["ptr", "ptr", "ptr"], returns: "i32" },
    vkBeginCommandBuffer: { args: ["ptr", "ptr"], returns: "i32" },
    vkEndCommandBuffer: { args: ["ptr"], returns: "i32" },
    vkCmdBindPipeline: { args: ["ptr", "u32", "u64"], returns: "void" },
    vkCmdBindDescriptorSets: {
      args: ["ptr", "u32", "u64", "u32", "u32", "ptr", "u32", "ptr"],
      returns: "void",
    },
    vkCmdPushConstants: {
      args: ["ptr", "u64", "u32", "u32", "u32", "ptr"],
      returns: "void",
    },
    vkCmdDispatch: { args: ["ptr", "u32", "u32", "u32"], returns: "void" },
    vkCmdDraw: { args: ["ptr", "u32", "u32", "u32", "u32"], returns: "void" },
    vkCmdCopyBuffer: {
      args: ["ptr", "u64", "u64", "u32", "ptr"],
      returns: "void",
    },
    vkCmdCopyImageToBuffer: {
      args: ["ptr", "u64", "u32", "u64", "u32", "ptr"],
      returns: "void",
    },
    vkCmdCopyBufferToImage: {
      args: ["ptr", "u64", "u64", "u32", "u32", "ptr"],
      returns: "void",
    },
    vkCmdCopyImage: {
      args: ["ptr", "u64", "u32", "u64", "u32", "u32", "ptr"],
      returns: "void",
    },
    vkCmdClearColorImage: {
      args: ["ptr", "u64", "u32", "ptr", "u32", "ptr"],
      returns: "void",
    },
    vkCmdFillBuffer: {
      args: ["ptr", "u64", "u64", "u64", "u32"],
      returns: "void",
    },
    vkCmdBeginRenderPass: { args: ["ptr", "ptr", "u32"], returns: "void" },
    vkCmdEndRenderPass: { args: ["ptr"], returns: "void" },
    vkCmdSetViewport: { args: ["ptr", "u32", "u32", "ptr"], returns: "void" },
    vkCmdSetScissor: { args: ["ptr", "u32", "u32", "ptr"], returns: "void" },
    vkCmdPipelineBarrier: {
      args: [
        "ptr",
        "u32",
        "u32",
        "u32",
        "u32",
        "ptr",
        "u32",
        "ptr",
        "u32",
        "ptr",
      ],
      returns: "void",
    },
    vkCreateFence: create,
    vkDestroyFence: destroy,
    vkResetFences: { args: ["ptr", "u32", "ptr"], returns: "i32" },
    vkWaitForFences: {
      args: ["ptr", "u32", "ptr", "u32", "u64"],
      returns: "i32",
    },
    vkQueueSubmit: { args: ["ptr", "u32", "ptr", "u64"], returns: "i32" },
  }).symbols;
}

type Vulkan = ReturnType<typeof load_vulkan>;

function check(result: number, action: string): void {
  if (result >= 0) return;
  const reason = ERROR_NAMES[result] ?? `error ${result}`;
  throw new GpuError(`Vulkan couldn't ${action}: ${reason}`);
}

/** Reads a NUL-terminated string out of a fixed-size char array */
function read_name(bytes: Uint8Array, offset: number): string {
  let end = offset;
  while (end < offset + NAME_LENGTH && bytes[end] !== 0) end++;
  return new TextDecoder().decode(bytes.subarray(offset, end));
}

// ---------------------------------------------------------------------------
// Buffers, images and the things that use them

/** Where a buffer lives, which decides who can read and write it quickly */
export type BufferUse =
  /** The CPU writes it and the GPU reads it */
  | "upload"
  /** Only the GPU uses it */
  | "gpu"
  /** The GPU writes it and the CPU reads it */
  | "download";

/** Memory on the GPU that shaders read and write as a storage buffer */
export class GpuBuffer {
  #gpu: Gpu;
  #bytes: Uint8Array | null;
  #destroyed = false;

  /** @internal */
  constructor(
    gpu: Gpu,
    readonly size: number,
    /** @internal */ readonly handle: bigint,
    /** @internal */ readonly memory: bigint,
    bytes: Uint8Array | null,
  ) {
    this.#gpu = gpu;
    this.#bytes = bytes;
  }

  /**
   * The buffer's memory, for the CPU to read or write. Throws for `"gpu"`
   * buffers the CPU can't see, and after {@link destroy}: the memory is
   * gone then, so don't keep this array around.
   */
  get bytes(): Uint8Array {
    if (this.#destroyed) throw new GpuError("This GPU buffer was destroyed");
    if (!this.#bytes) {
      throw new GpuError(
        'Only the GPU can read this buffer (it was made for "gpu" use)',
      );
    }
    return this.#bytes;
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#bytes = null;
    this.#gpu._forget(this);
  }
}

/** Pixel formats for images */
export type GpuFormat =
  /** 8-bit red, green, blue and alpha, 0 to 1 */
  | "rgba8"
  /** One 8-bit channel, 0 to 1 */
  | "r8"
  /** One 8-bit unsigned integer */
  | "r8ui"
  /** Two 8-bit channels, 0 to 1 */
  | "rg8"
  /** Two 8-bit unsigned integers */
  | "rg8ui"
  /** One 16-bit channel, 0 to 1 */
  | "r16"
  /** One 16-bit channel, -1 to 1 */
  | "r16snorm"
  /** One 16-bit unsigned integer */
  | "r16ui"
  /** One 16-bit float */
  | "r16f"
  /** Two 16-bit unsigned integers */
  | "rg16ui"
  /** Two 16-bit signed integers */
  | "rg16i"
  /** Two 16-bit floats */
  | "rg16f"
  /** Four 16-bit floats */
  | "rgba16f"
  /** One 32-bit unsigned integer */
  | "r32ui"
  /** One 32-bit float */
  | "r32f"
  /** Two 32-bit floats */
  | "rg32f"
  /** Four 32-bit unsigned integers */
  | "rgba32ui"
  /** Four 32-bit floats */
  | "rgba32f"
  /** Small floats for red, green and blue (11, 11 and 10 bits), no alpha */
  | "r11g11b10f"
  /** A depth buffer */
  | "depth32f";

/** Each format's Vulkan number, size in bytes, and whether clears take integers */
const FORMATS: Record<
  GpuFormat,
  { vk: number; bytes: number; integer?: boolean }
> = {
  rgba8: { vk: VK.FORMAT_R8G8B8A8_UNORM, bytes: 4 },
  r8: { vk: VK.FORMAT_R8_UNORM, bytes: 1 },
  r8ui: { vk: VK.FORMAT_R8_UINT, bytes: 1, integer: true },
  rg8: { vk: VK.FORMAT_R8G8_UNORM, bytes: 2 },
  rg8ui: { vk: VK.FORMAT_R8G8_UINT, bytes: 2, integer: true },
  r16: { vk: VK.FORMAT_R16_UNORM, bytes: 2 },
  r16snorm: { vk: VK.FORMAT_R16_SNORM, bytes: 2 },
  r16ui: { vk: VK.FORMAT_R16_UINT, bytes: 2, integer: true },
  r16f: { vk: VK.FORMAT_R16_SFLOAT, bytes: 2 },
  rg16ui: { vk: VK.FORMAT_R16G16_UINT, bytes: 4, integer: true },
  rg16i: { vk: VK.FORMAT_R16G16_SINT, bytes: 4, integer: true },
  rg16f: { vk: VK.FORMAT_R16G16_SFLOAT, bytes: 4 },
  rgba16f: { vk: VK.FORMAT_R16G16B16A16_SFLOAT, bytes: 8 },
  r32ui: { vk: VK.FORMAT_R32_UINT, bytes: 4, integer: true },
  r32f: { vk: VK.FORMAT_R32_SFLOAT, bytes: 4 },
  rg32f: { vk: VK.FORMAT_R32G32_SFLOAT, bytes: 8 },
  rgba32ui: { vk: VK.FORMAT_R32G32B32A32_UINT, bytes: 16, integer: true },
  rgba32f: { vk: VK.FORMAT_R32G32B32A32_SFLOAT, bytes: 16 },
  r11g11b10f: { vk: VK.FORMAT_B10G11R11_UFLOAT_PACK32, bytes: 4 },
  depth32f: { vk: VK.FORMAT_D32_SFLOAT, bytes: 4 },
};

/**
 * An image in GPU memory. Shaders read it as a texture and write it as a
 * storage image; render passes draw into it. It always stays in Vulkan's
 * `GENERAL` layout, so every use can follow every other after a barrier.
 */
export class GpuImage {
  /** @internal */
  constructor(
    readonly width: number,
    readonly height: number,
    readonly format: GpuFormat,
    /** How many mip levels it has, each half the size of the one before */
    readonly mips: number,
    /** @internal */ readonly handle: bigint,
    /** @internal A view of every mip level, for reading as a texture */
    readonly view: bigint,
    /** @internal A view of each mip level alone, for writing */
    readonly mipViews: bigint[],
    /**
     * @internal For rgba8 render targets: a view that reads the bytes as
     * sRGB, so textures sampled through it come out linear
     */
    readonly srgbView: bigint | null,
    /** @internal */ readonly memory: bigint,
  ) {}

  /** The size of mip level 0's pixels in bytes, when copied into a buffer */
  get byteLength(): number {
    return this.width * this.height * FORMATS[this.format].bytes;
  }
}

/** The size of each mip level of an image, down to 1×1 */
function mip_count(width: number, height: number): number {
  return Math.floor(Math.log2(Math.max(width, height, 1))) + 1;
}

/**
 * The storage buffers and push constants shaders get: storage buffers at
 * bindings 0, 1, 2 and so on of set 0, and push constants at offset 0.
 * Pipelines made with the same layout share the buffers bound to it.
 */
export class GpuLayout {
  /** The buffers bound now, to skip rebinding the same ones */
  bound: GpuBuffer[] = [];

  /** @internal */
  constructor(
    readonly bufferCount: number,
    readonly constantsSize: number,
    /** @internal */ readonly stages: number,
    /** @internal */ readonly setLayout: bigint,
    /** @internal */ readonly pipelineLayout: bigint,
    /** @internal */ readonly pool: bigint,
    /** @internal */ readonly set: bigint,
  ) {}
}

/** A compute shader, ready to run with {@link Gpu.run} */
export class GpuKernel {
  /** @internal */
  constructor(
    readonly layout: GpuLayout,
    /** @internal */ readonly pipeline: bigint,
  ) {}
}

/** The kinds of images a render pass draws into, and how it starts and ends */
export class GpuRenderPass {
  /** @internal */
  constructor(
    readonly colors: GpuFormat[],
    readonly depth: boolean,
    /** @internal */ readonly handle: bigint,
  ) {}
}

/** The images one render pass draws into, at one size */
export class GpuFramebuffer {
  /** @internal */
  constructor(
    readonly pass: GpuRenderPass,
    readonly width: number,
    readonly height: number,
    /** The color images, in the pass's order, then the depth image if it has one */
    readonly images: GpuImage[],
    /** @internal */ readonly handle: bigint,
  ) {}
}

/** How a graphics pipeline blends what it draws into what's there */
export type BlendFactor =
  "zero" | "one" | "source-alpha" | "one-minus-source-alpha";

const BLEND_FACTORS: Record<BlendFactor, number> = {
  zero: VK.BLEND_FACTOR_ZERO,
  one: VK.BLEND_FACTOR_ONE,
  "source-alpha": VK.BLEND_FACTOR_SRC_ALPHA,
  "one-minus-source-alpha": VK.BLEND_FACTOR_ONE_MINUS_SRC_ALPHA,
};

/** What a graphics pipeline does, for {@link Gpu.createGraphicsPipeline} */
export interface GraphicsPipelineOptions {
  /** SPIR-V for the vertex shader, entry point `main` */
  vertex: Uint8Array;
  /** SPIR-V for the fragment shader, entry point `main` */
  fragment: Uint8Array;
  topology: "triangles" | "lines";
  /**
   * When a fragment passes the depth test: `"less"` than what's there,
   * `"less-or-equal"`, or `"always"` (default `"less"`)
   */
  depthCompare?: "less" | "less-or-equal" | "always";
  /** Whether fragments write the depth buffer (default `true`) */
  depthWrite?: boolean;
  /**
   * For each color image of the render pass: whether it's written, and how
   * it's blended (written as is when `blend` is left out). Blending needs
   * the same settings on every image unless the GPU has the
   * `independentBlend` feature ({@link Gpu.independentBlend}).
   */
  colors: {
    write: boolean;
    blend?: {
      color: [BlendFactor, BlendFactor];
      alpha: [BlendFactor, BlendFactor];
    };
  }[];
}

/** A graphics pipeline, used with {@link GpuCommands.setPipeline} */
export class GpuGraphicsPipeline {
  /** @internal */
  constructor(
    readonly layout: GpuLayout,
    /** @internal */ readonly handle: bigint,
  ) {}
}

/** How a compute shader uses one of its bindings */
export type ShaderBindingKind =
  /** A texture it reads (a sampled image) */
  | "texture"
  /** An image it writes, and maybe reads, pixel by pixel */
  | "storage-image"
  /** A sampler, filled in by name: names with "Point" or "Linear" in them */
  | "sampler"
  /** A uniform block of constants */
  | "uniform"
  /** A storage buffer */
  | "storage-buffer";

/** One binding of a compute shader, in descriptor set 0 */
export interface ShaderBinding {
  binding: number;
  kind: ShaderBindingKind;
  /**
   * The variable's name in the shader (a block's type name for uniforms and
   * storage buffers), which says what to bind to it
   */
  name: string;
  /** How many descriptors: more than 1 for arrays */
  count: number;
}

/**
 * A compiled compute shader and what it binds, as `shaders/compile.ts`
 * writes them
 */
export interface ShaderProgram {
  /** SPIR-V, as base64. Its entry point is `main`. */
  spirv: string;
  bindings: ShaderBinding[];
  /** SPIR-V capabilities it needs beyond the basics, like "GroupNonUniformQuad" */
  capabilities: string[];
}

/** A compute shader ready to run with {@link GpuCommands.compute} */
export class GpuProgram {
  /** @internal */
  constructor(
    /** A name for error messages */
    readonly name: string,
    readonly bindings: ShaderBinding[],
    /** @internal */ readonly setLayout: bigint,
    /** @internal */ readonly pipelineLayout: bigint,
    /** @internal */ readonly pipeline: bigint,
  ) {}
}

/** Part of an image, or another way to read it */
export interface GpuImageView {
  image: GpuImage;
  /** One mip level alone */
  mip?: number;
  /**
   * Read an rgba8 render target's bytes as sRGB, so a texture binding gets
   * linear colors
   */
  srgb?: boolean;
}

/**
 * Something to bind to a compute shader's binding: an image (as a texture
 * that's all its mip levels; as a storage image that's mip level 0), a
 * view of one, a storage buffer, or the bytes of a uniform block
 */
export type GpuResource =
  GpuImage | GpuImageView | GpuBuffer | NodeJS.TypedArray | ArrayBuffer;

const DESCRIPTOR_TYPES: Record<ShaderBindingKind, number> = {
  texture: VK.DESCRIPTOR_TYPE_SAMPLED_IMAGE,
  "storage-image": VK.DESCRIPTOR_TYPE_STORAGE_IMAGE,
  sampler: VK.DESCRIPTOR_TYPE_SAMPLER,
  uniform: VK.DESCRIPTOR_TYPE_UNIFORM_BUFFER,
  "storage-buffer": VK.DESCRIPTOR_TYPE_STORAGE_BUFFER,
};

/** The two samplers compute shaders get, both clamping at the edges */
type SamplerKind = "point" | "linear";

/** What {@link GpuCommands} needs from its device to run compute programs */
interface CommandContext {
  device: Pointer;
  /** A descriptor set for one dispatch, valid until the submit finishes */
  allocateSet(setLayout: bigint): bigint;
  /** Copies uniform data into GPU-visible memory for this submit */
  uniform(data: Uint8Array): { buffer: bigint; offset: number };
  sampler(kind: SamplerKind): bigint;
}

/** One shader run in {@link Gpu.run} */
export interface GpuDispatch {
  kernel: GpuKernel;
  /** The storage buffers, in binding order */
  buffers: GpuBuffer[];
  /** The push constants, `kernel.layout.constantsSize` bytes */
  constants?: NodeJS.TypedArray;
  /** How many workgroups to run in x, y and z */
  groups: [number, number?, number?];
}

/**
 * A copy between buffers in {@link Gpu.run}. Shaders that write straight
 * into "download" memory can be very slow, since every write crosses to
 * the CPU's memory on its own. Writing into a "gpu" buffer and copying it
 * over in one go is much faster.
 */
export interface GpuCopy {
  copy: { from: GpuBuffer; to: GpuBuffer; size: number };
}

/** One step of {@link Gpu.run} */
export type GpuStep = GpuDispatch | GpuCopy;

/** The view of `resource` a binding of this kind reads or writes, or null if it isn't an image */
function image_view(
  resource: GpuResource,
  kind: "texture" | "storage-image",
): bigint | null {
  if (resource instanceof GpuImage) {
    return kind === "texture" ? resource.view : resource.mipViews[0];
  }
  if (typeof resource === "object" && "image" in resource) {
    const { image } = resource;
    if (resource.srgb) {
      if (!image.srgbView) {
        throw new GpuError("Only rgba8 render targets can be read as sRGB");
      }
      return image.srgbView;
    }
    if (resource.mip === undefined) {
      return kind === "texture" ? image.view : image.mipViews[0];
    }
    const view = image.mipViews[resource.mip];
    if (view === undefined) {
      throw new GpuError(
        `The image has ${image.mips} mip levels, so it has no level ${resource.mip}`,
      );
    }
    return view;
  }
  return null;
}

/** Which sampler a shader's sampler variable wants, by its name */
function sampler_kind(name: string): SamplerKind | null {
  if (/point/i.test(name)) return "point";
  if (/linear/i.test(name)) return "linear";
  return null;
}

function aspect_of(format: GpuFormat): number {
  return format === "depth32f"
    ? VK.IMAGE_ASPECT_DEPTH_BIT
    : VK.IMAGE_ASPECT_COLOR_BIT;
}

/** Uniform data goes into chunks of this many bytes */
const UNIFORM_CHUNK_SIZE = 64 * 1024;
/** The largest minUniformBufferOffsetAlignment Vulkan allows, so it suits every GPU */
const UNIFORM_ALIGNMENT = 256;

/** SPIR-V capabilities that need subgroup operations, and the operations */
const SUBGROUP_CAPABILITIES: Record<string, number> = {
  GroupNonUniform: VK.SUBGROUP_FEATURE_BASIC_BIT,
  GroupNonUniformVote: VK.SUBGROUP_FEATURE_VOTE_BIT,
  GroupNonUniformArithmetic: VK.SUBGROUP_FEATURE_ARITHMETIC_BIT,
  GroupNonUniformBallot: VK.SUBGROUP_FEATURE_BALLOT_BIT,
  GroupNonUniformShuffle: VK.SUBGROUP_FEATURE_SHUFFLE_BIT,
  GroupNonUniformShuffleRelative: VK.SUBGROUP_FEATURE_SHUFFLE_RELATIVE_BIT,
  GroupNonUniformClustered: VK.SUBGROUP_FEATURE_CLUSTERED_BIT,
  GroupNonUniformQuad: VK.SUBGROUP_FEATURE_QUAD_BIT,
};

/** SPIR-V capabilities that need a device feature, and the feature's offset */
const FEATURE_CAPABILITIES: Record<string, number> = {
  StorageImageReadWithoutFormat: FEATURES_STORAGE_IMAGE_READ_WITHOUT_FORMAT,
  StorageImageWriteWithoutFormat: FEATURES_STORAGE_IMAGE_WRITE_WITHOUT_FORMAT,
};

/** "1.2" for a Vulkan version number */
function version_text(version: number): string {
  return `${version >>> 22}.${(version >>> 12) & 0x3ff}`;
}

// Barriers cover everything: render passes, compute and copies mix freely,
// and one simple rule is easier to get right than exact ones
const ALL_STAGES = VK.PIPELINE_STAGE_ALL_COMMANDS_BIT;
const ALL_WRITES = VK.ACCESS_MEMORY_WRITE_BIT;
const ALL_ACCESS = VK.ACCESS_MEMORY_READ_BIT | VK.ACCESS_MEMORY_WRITE_BIT;

/**
 * Records GPU work, inside {@link Gpu.submit}. Commands run in order on the
 * GPU only after the callback returns. Call {@link barrier} between steps
 * when a later one reads what an earlier one wrote.
 */
export class GpuCommands {
  #vk: Vulkan;
  #commands: Pointer;
  #context: CommandContext;
  #arena = new Arena();
  #set = new BigUint64Array(1);
  #layout: GpuLayout | null = null;

  /** @internal */
  constructor(vk: Vulkan, commands: Pointer, context: CommandContext) {
    this.#vk = vk;
    this.#commands = commands;
    this.#context = context;
  }

  /**
   * Runs a compute program. Each of its bindings gets the resource named
   * like it in `resources` (samplers are filled in by themselves). Call
   * {@link barrier} before a later step reads what this one writes.
   */
  compute(
    program: GpuProgram,
    resources: Record<string, GpuResource | undefined>,
    groups: [number, number?, number?],
  ): void {
    const vk = this.#vk;
    const context = this.#context;
    const arena = this.#arena;
    const set = context.allocateSet(program.setLayout);
    const writes: Values[] = program.bindings.map((binding) => {
      const write: Values = {
        sType: VK.STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET,
        dstSet: set,
        dstBinding: binding.binding,
        descriptorCount: binding.count,
        descriptorType: DESCRIPTOR_TYPES[binding.kind],
      };
      if (binding.kind === "sampler") {
        const kind = sampler_kind(binding.name);
        if (!kind) {
          throw new GpuError(
            `${program.name} has a sampler called ${binding.name}; only names with "Point" or "Linear" in them can be filled in`,
          );
        }
        write.pImageInfo = arena.struct(DescriptorImageInfo, {
          sampler: context.sampler(kind),
        });
        return write;
      }
      const resource = resources[binding.name];
      if (resource === undefined) {
        throw new GpuError(
          `${program.name} needs something bound to ${binding.name}`,
        );
      }
      if (binding.kind === "uniform") {
        const bytes =
          resource instanceof ArrayBuffer
            ? new Uint8Array(resource)
            : ArrayBuffer.isView(resource)
              ? new Uint8Array(
                  resource.buffer,
                  resource.byteOffset,
                  resource.byteLength,
                )
              : null;
        if (!bytes) {
          throw new GpuError(
            `${program.name} needs the bytes of a uniform block for ${binding.name}`,
          );
        }
        const { buffer, offset } = context.uniform(bytes);
        write.pBufferInfo = arena.struct(DescriptorBufferInfo, {
          buffer,
          offset: BigInt(offset),
          range: BigInt(bytes.byteLength),
        });
      } else if (binding.kind === "storage-buffer") {
        if (!(resource instanceof GpuBuffer)) {
          throw new GpuError(
            `${program.name} needs a buffer for ${binding.name}`,
          );
        }
        write.pBufferInfo = arena.struct(DescriptorBufferInfo, {
          buffer: resource.handle,
          range: BigInt(resource.size),
        });
      } else {
        const view = image_view(resource, binding.kind);
        if (view === null) {
          throw new GpuError(
            `${program.name} needs an image for ${binding.name}`,
          );
        }
        write.pImageInfo = arena.array(
          DescriptorImageInfo,
          Array.from({ length: binding.count }, () => ({
            imageView: view,
            imageLayout: VK.IMAGE_LAYOUT_GENERAL,
          })),
        );
      }
      return write;
    });
    vk.vkUpdateDescriptorSets(
      context.device,
      writes.length,
      arena.array(WriteDescriptorSet, writes),
      0,
      null,
    );
    vk.vkCmdBindPipeline(
      this.#commands,
      VK.PIPELINE_BIND_POINT_COMPUTE,
      program.pipeline,
    );
    this.#set[0] = set;
    vk.vkCmdBindDescriptorSets(
      this.#commands,
      VK.PIPELINE_BIND_POINT_COMPUTE,
      program.pipelineLayout,
      0,
      1,
      this.#set,
      0,
      null,
    );
    const [x, y = 1, z = 1] = groups;
    vk.vkCmdDispatch(this.#commands, x, y, z);
  }

  /** Sets every pixel of every mip level of an image to `value` */
  clearImage(image: GpuImage, value: [number, number, number, number]): void {
    const color = FORMATS[image.format].integer
      ? new Uint8Array(Uint32Array.from(value).buffer)
      : new Uint8Array(Float32Array.from(value).buffer);
    this.#vk.vkCmdClearColorImage(
      this.#commands,
      image.handle,
      VK.IMAGE_LAYOUT_GENERAL,
      color,
      1,
      this.#arena.struct(ImageSubresourceRange, {
        aspectMask: VK.IMAGE_ASPECT_COLOR_BIT,
        levelCount: VK.REMAINING_MIP_LEVELS,
        layerCount: 1,
      }),
    );
  }

  /** Fills a buffer with a 32-bit value, 0 by default */
  fillBuffer(buffer: GpuBuffer, value = 0): void {
    this.#vk.vkCmdFillBuffer(
      this.#commands,
      buffer.handle,
      0n,
      BigInt(buffer.size & ~3),
      value,
    );
  }

  /** Copies mip level 0 of one image into another of the same size and format */
  copyImage(from: GpuImage, to: GpuImage): void {
    const layers = {
      aspectMask: aspect_of(from.format),
      layerCount: 1,
    };
    this.#vk.vkCmdCopyImage(
      this.#commands,
      from.handle,
      VK.IMAGE_LAYOUT_GENERAL,
      to.handle,
      VK.IMAGE_LAYOUT_GENERAL,
      1,
      this.#arena.struct(ImageCopy, {
        srcSubresource: layers,
        dstSubresource: layers,
        extent: { width: from.width, height: from.height, depth: 1 },
      }),
    );
  }

  /** Copies tightly packed pixels from a buffer into mip level 0 of an image */
  copyBufferToImage(buffer: GpuBuffer, image: GpuImage): void {
    this.#vk.vkCmdCopyBufferToImage(
      this.#commands,
      buffer.handle,
      image.handle,
      VK.IMAGE_LAYOUT_GENERAL,
      1,
      this.#arena.struct(BufferImageCopy, {
        imageSubresource: {
          aspectMask: aspect_of(image.format),
          layerCount: 1,
        },
        imageExtent: { width: image.width, height: image.height, depth: 1 },
      }),
    );
  }

  /** @internal Moves new images into the `GENERAL` layout they stay in */
  _prepare(images: GpuImage[]): void {
    if (images.length === 0) return;
    const barriers = images.map((image) => ({
      sType: VK.STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER,
      dstAccessMask: ALL_ACCESS,
      oldLayout: VK.IMAGE_LAYOUT_UNDEFINED,
      newLayout: VK.IMAGE_LAYOUT_GENERAL,
      srcQueueFamilyIndex: VK.QUEUE_FAMILY_IGNORED,
      dstQueueFamilyIndex: VK.QUEUE_FAMILY_IGNORED,
      image: image.handle,
      subresourceRange: {
        aspectMask: aspect_of(image.format),
        levelCount: VK.REMAINING_MIP_LEVELS,
        layerCount: 1,
      },
    }));
    this.#vk.vkCmdPipelineBarrier(
      this.#commands,
      VK.PIPELINE_STAGE_TOP_OF_PIPE_BIT,
      ALL_STAGES,
      0,
      0,
      null,
      0,
      null,
      barriers.length,
      this.#arena.array(ImageMemoryBarrier, barriers),
    );
  }

  /** Runs a compute kernel; bind its layout's buffers first with {@link Gpu.bind} */
  dispatch(
    kernel: GpuKernel,
    groups: [number, number?, number?],
    constants?: NodeJS.TypedArray,
  ): void {
    const vk = this.#vk;
    vk.vkCmdBindPipeline(
      this.#commands,
      VK.PIPELINE_BIND_POINT_COMPUTE,
      kernel.pipeline,
    );
    this.#bind_set(kernel.layout, VK.PIPELINE_BIND_POINT_COMPUTE);
    if (constants) this.pushConstants(kernel.layout, constants);
    const [x, y = 1, z = 1] = groups;
    vk.vkCmdDispatch(this.#commands, x, y, z);
  }

  /** Copies `size` bytes from the start of one buffer to the start of another */
  copy(from: GpuBuffer, to: GpuBuffer, size: number): void {
    this.#vk.vkCmdCopyBuffer(
      this.#commands,
      from.handle,
      to.handle,
      1,
      this.#arena.struct(BufferCopy, { size: BigInt(size) }),
    );
  }

  /** Makes what earlier commands wrote visible to later ones */
  barrier(): void {
    this.#barrier(ALL_STAGES, ALL_STAGES, ALL_WRITES, ALL_ACCESS);
  }

  /** @internal Makes everything written visible to the CPU */
  _finish(): void {
    this.#barrier(
      ALL_STAGES,
      VK.PIPELINE_STAGE_HOST_BIT,
      ALL_WRITES,
      VK.ACCESS_HOST_READ_BIT,
    );
  }

  #barrier(from_stage: number, to_stage: number, from: number, to: number) {
    this.#vk.vkCmdPipelineBarrier(
      this.#commands,
      from_stage,
      to_stage,
      0,
      1,
      this.#arena.struct(MemoryBarrier, {
        sType: VK.STRUCTURE_TYPE_MEMORY_BARRIER,
        srcAccessMask: from,
        dstAccessMask: to,
      }),
      0,
      null,
      0,
      null,
    );
  }

  /**
   * Starts drawing into a framebuffer, clearing each image: colors to an
   * `[r, g, b, a]` value, depth to a number. Viewport and scissor cover the
   * whole framebuffer.
   */
  beginRenderPass(
    framebuffer: GpuFramebuffer,
    clear: ([number, number, number, number] | number)[],
  ): void {
    const arena = this.#arena;
    const clear_values = new Float32Array(clear.length * 4);
    clear.forEach((value, i) => {
      if (typeof value === "number") clear_values[i * 4] = value;
      else clear_values.set(value, i * 4);
    });
    const { width, height } = framebuffer;
    this.#vk.vkCmdBeginRenderPass(
      this.#commands,
      arena.struct(RenderPassBeginInfo, {
        sType: VK.STRUCTURE_TYPE_RENDER_PASS_BEGIN_INFO,
        renderPass: framebuffer.pass.handle,
        framebuffer: framebuffer.handle,
        renderArea: { extent: { width, height } },
        clearValueCount: clear.length,
        pClearValues: clear_values,
      }),
      VK.SUBPASS_CONTENTS_INLINE,
    );
    this.#vk.vkCmdSetViewport(
      this.#commands,
      0,
      1,
      arena.struct(Viewport, { width, height, maxDepth: 1 }),
    );
    this.#vk.vkCmdSetScissor(
      this.#commands,
      0,
      1,
      arena.struct(Rect2D, { extent: { width, height } }),
    );
  }

  /** Draws with this pipeline from now on, and binds its layout's buffers */
  setPipeline(pipeline: GpuGraphicsPipeline): void {
    this.#vk.vkCmdBindPipeline(
      this.#commands,
      VK.PIPELINE_BIND_POINT_GRAPHICS,
      pipeline.handle,
    );
    if (this.#layout !== pipeline.layout) {
      this.#bind_set(pipeline.layout, VK.PIPELINE_BIND_POINT_GRAPHICS);
      this.#layout = pipeline.layout;
    }
  }

  /** Sets push constants, from offset 0 */
  pushConstants(layout: GpuLayout, constants: NodeJS.TypedArray): void {
    this.#vk.vkCmdPushConstants(
      this.#commands,
      layout.pipelineLayout,
      layout.stages,
      0,
      Math.min(layout.constantsSize, constants.byteLength),
      // copied: the command buffer keeps the values, not the array
      this.#arena.address(constants.slice()),
    );
  }

  /** Draws `count` vertices; the vertex shader numbers them from 0 */
  draw(count: number): void {
    if (count > 0) this.#vk.vkCmdDraw(this.#commands, count, 1, 0, 0);
  }

  endRenderPass(): void {
    this.#vk.vkCmdEndRenderPass(this.#commands);
    this.#layout = null;
  }

  /** Copies mip level 0 of an image into a buffer, row by row with no gaps */
  copyImageToBuffer(image: GpuImage, buffer: GpuBuffer): void {
    this.#vk.vkCmdCopyImageToBuffer(
      this.#commands,
      image.handle,
      VK.IMAGE_LAYOUT_GENERAL,
      buffer.handle,
      1,
      this.#arena.struct(BufferImageCopy, {
        imageSubresource: {
          aspectMask: aspect_of(image.format),
          layerCount: 1,
        },
        imageExtent: { width: image.width, height: image.height, depth: 1 },
      }),
    );
  }

  #bind_set(layout: GpuLayout, bind_point: number): void {
    this.#set[0] = layout.set;
    this.#vk.vkCmdBindDescriptorSets(
      this.#commands,
      bind_point,
      layout.pipelineLayout,
      0,
      1,
      this.#set,
      0,
      null,
    );
  }
}

// ---------------------------------------------------------------------------
// The device

/** A Vulkan device that runs shaders */
export class Gpu {
  /** The device's name, like "AMD Radeon RX 7800 XT" */
  readonly name: string;
  readonly kind: GpuKind;
  /**
   * Whether graphics pipelines can blend each color image differently. All
   * desktop GPUs can; some phone GPUs can't.
   */
  readonly independentBlend: boolean;

  #vk: Vulkan;
  #instance: Pointer;
  #physical: Pointer;
  #device: Pointer;
  /** The Vulkan version both the instance and the device support */
  #api_version: number;
  /** Which subgroup operations compute shaders can use (Vulkan 1.1 and later) */
  #subgroup_operations = 0;
  /** The optional features that were turned on, by their offset in VkPhysicalDeviceFeatures */
  #features = new Set<number>();
  #format_cache = new Map<GpuFormat, number>();
  #samplers = new Map<SamplerKind, bigint>();
  /** Descriptor pools for compute dispatches; all are reset after each submit */
  #descriptor_pools: bigint[] = [];
  #descriptor_pool = 0;
  /** Memory for uniform blocks; reused after each submit */
  #uniform_chunks: GpuBuffer[] = [];
  #uniform_chunk = 0;
  #uniform_offset = 0;
  #queue: Pointer;
  #command_pool: bigint;
  #commands: Pointer;
  #fence: bigint;
  #memory_types: { flags: number }[];
  #buffers = new Set<GpuBuffer>();
  /** Everything else to destroy on close, by what destroys it */
  #objects = new Map<object, () => void>();
  #closed = false;
  /** Whether submit() is recording, to catch a submit from inside another */
  #recording = false;

  private constructor(
    vk: Vulkan,
    instance: Pointer,
    instance_version: number,
    physical: Pointer,
    queue_family: number,
    name: string,
    kind: GpuKind,
  ) {
    this.#vk = vk;
    this.#instance = instance;
    this.#physical = physical;
    this.name = name;
    this.kind = kind;

    const properties = new Uint8Array(PHYSICAL_DEVICE_PROPERTIES_SIZE);
    vk.vkGetPhysicalDeviceProperties(physical, properties);
    const device_version = new DataView(properties.buffer).getUint32(
      PROPERTIES_API_VERSION,
      true,
    );
    this.#api_version = Math.min(instance_version, device_version);
    if (this.#api_version >= VK.API_VERSION_1_1) {
      const subgroup = new Uint8Array(PhysicalDeviceSubgroupProperties.size);
      const view = new DataView(subgroup.buffer);
      view.setUint32(
        0,
        VK.STRUCTURE_TYPE_PHYSICAL_DEVICE_SUBGROUP_PROPERTIES,
        true,
      );
      const properties2 = new Uint8Array(PROPERTIES_2_SIZE);
      const view2 = new DataView(properties2.buffer);
      view2.setUint32(0, VK.STRUCTURE_TYPE_PHYSICAL_DEVICE_PROPERTIES_2, true);
      view2.setBigUint64(8, BigInt(ptr(subgroup)), true);
      vk.vkGetPhysicalDeviceProperties2(physical, properties2);
      const field = (name: string) =>
        view.getUint32(
          PhysicalDeviceSubgroupProperties.fields.get(name)!.offset,
          true,
        );
      if (field("supportedStages") & VK.SHADER_STAGE_COMPUTE_BIT) {
        this.#subgroup_operations = field("supportedOperations");
      }
    }

    const memory = new Uint8Array(MEMORY_PROPERTIES_SIZE);
    vk.vkGetPhysicalDeviceMemoryProperties(physical, memory);
    const view = new DataView(memory.buffer);
    const count = view.getUint32(0, true);
    this.#memory_types = Array.from({ length: count }, (_, i) => ({
      flags: view.getUint32(MEMORY_TYPES + i * 8, true),
    }));

    // turn on the optional features that are there
    const supported = new Uint32Array(FEATURES_SIZE / 4);
    vk.vkGetPhysicalDeviceFeatures(physical, supported);
    const enabled = new Uint32Array(FEATURES_SIZE / 4);
    for (const offset of OPTIONAL_FEATURES) {
      if (supported[offset / 4] !== 1) continue;
      enabled[offset / 4] = 1;
      this.#features.add(offset);
    }
    this.independentBlend = this.#features.has(FEATURES_INDEPENDENT_BLEND);

    const arena = new Arena();
    const extensions = device_extensions(vk, physical).includes(
      "VK_KHR_portability_subset",
    )
      ? ["VK_KHR_portability_subset"]
      : [];
    const out = new BigUint64Array(1);
    check(
      vk.vkCreateDevice(
        physical,
        arena.struct(DeviceCreateInfo, {
          sType: VK.STRUCTURE_TYPE_DEVICE_CREATE_INFO,
          queueCreateInfoCount: 1,
          pQueueCreateInfos: arena.struct(DeviceQueueCreateInfo, {
            sType: VK.STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO,
            queueFamilyIndex: queue_family,
            queueCount: 1,
            pQueuePriorities: new Float32Array([1]),
          }),
          enabledExtensionCount: extensions.length,
          ppEnabledExtensionNames: arena.texts(extensions),
          pEnabledFeatures: enabled,
        }),
        null,
        out,
      ),
      `open ${name}`,
    );
    this.#device = Number(out[0]) as Pointer;

    vk.vkGetDeviceQueue(this.#device, queue_family, 0, out);
    this.#queue = Number(out[0]) as Pointer;

    check(
      vk.vkCreateCommandPool(
        this.#device,
        arena.struct(CommandPoolCreateInfo, {
          sType: VK.STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO,
          flags: VK.COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT,
          queueFamilyIndex: queue_family,
        }),
        null,
        out,
      ),
      "create a command pool",
    );
    this.#command_pool = out[0];

    check(
      vk.vkAllocateCommandBuffers(
        this.#device,
        arena.struct(CommandBufferAllocateInfo, {
          sType: VK.STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO,
          commandPool: this.#command_pool,
          commandBufferCount: 1,
        }),
        out,
      ),
      "create a command buffer",
    );
    this.#commands = Number(out[0]) as Pointer;

    check(
      vk.vkCreateFence(
        this.#device,
        arena.struct(FenceCreateInfo, {
          sType: VK.STRUCTURE_TYPE_FENCE_CREATE_INFO,
        }),
        null,
        out,
      ),
      "create a fence",
    );
    this.#fence = out[0];
  }

  /**
   * Opens the best Vulkan device: a discrete GPU, then an integrated one,
   * then a software one like Mesa's llvmpipe. Software devices run on the
   * CPU, but they compile shaders to fast multi-core code, so they still
   * beat JavaScript by far; set `software` to `false` to skip them. Only
   * devices that can both draw and compute are used. Throws a
   * {@link GpuError} that says why when there is no usable device.
   */
  static open(options: { software?: boolean } = {}): Gpu {
    const software = options.software ?? true;
    let vk: Vulkan;
    try {
      vk = load_vulkan();
    } catch {
      throw new GpuError(
        `Vulkan isn't installed (couldn't load ${library_name()}). Install your GPU's Vulkan driver to use it.`,
      );
    }

    const arena = new Arena();
    const portability = process.platform === "darwin";
    const extensions = portability ? ["VK_KHR_portability_enumeration"] : [];
    const out = new BigUint64Array(1);
    const create_instance = (version: number) =>
      vk.vkCreateInstance(
        arena.struct(InstanceCreateInfo, {
          sType: VK.STRUCTURE_TYPE_INSTANCE_CREATE_INFO,
          flags: portability
            ? VK.INSTANCE_CREATE_ENUMERATE_PORTABILITY_BIT_KHR
            : 0,
          pApplicationInfo: arena.struct(ApplicationInfo, {
            sType: VK.STRUCTURE_TYPE_APPLICATION_INFO,
            pApplicationName: arena.text("mudui"),
            pEngineName: arena.text("mudui"),
            apiVersion: version,
          }),
          enabledExtensionCount: extensions.length,
          ppEnabledExtensionNames: arena.texts(extensions),
        }),
        null,
        out,
      );
    // Vulkan 1.2 for FSR 3's shaders. Only Vulkan 1.0 drivers refuse to
    // start when asked for a newer version; those get 1.0.
    let instance_version = VK.API_VERSION_1_2;
    let result = create_instance(instance_version);
    if (result === VK.ERROR_INCOMPATIBLE_DRIVER) {
      instance_version = VK.API_VERSION_1_0;
      result = create_instance(instance_version);
    }
    check(result, "start");
    const instance = Number(out[0]) as Pointer;

    try {
      const candidates = list_devices(vk, instance).filter(
        (device) => device.queue_family >= 0,
      );
      const usable = candidates.filter(
        (device) => software || device.kind !== "software",
      );
      usable.sort(
        (a, b) => PREFERENCE.indexOf(a.kind) - PREFERENCE.indexOf(b.kind),
      );
      const best = usable[0];
      if (!best) {
        const found = candidates.map((device) => device.name).join(", ");
        throw new GpuError(
          found
            ? `Vulkan has no hardware GPU, only software ones (${found})`
            : "Vulkan found no GPU that can draw and run compute shaders",
        );
      }
      return new Gpu(
        vk,
        instance,
        instance_version,
        best.handle,
        best.queue_family,
        best.name,
        best.kind,
      );
    } catch (error) {
      vk.vkDestroyInstance(instance, null);
      throw error;
    }
  }

  // -------------------------------------------------------------------------
  // Memory

  /** Makes a storage buffer of `size` bytes */
  createBuffer(size: number, use: BufferUse): GpuBuffer {
    this.#check_open();
    const vk = this.#vk;
    const arena = new Arena();
    const out = new BigUint64Array(1);
    check(
      vk.vkCreateBuffer(
        this.#device,
        arena.struct(BufferCreateInfo, {
          sType: VK.STRUCTURE_TYPE_BUFFER_CREATE_INFO,
          size: BigInt(size),
          usage:
            VK.BUFFER_USAGE_STORAGE_BUFFER_BIT |
            VK.BUFFER_USAGE_UNIFORM_BUFFER_BIT |
            VK.BUFFER_USAGE_TRANSFER_SRC_BIT |
            VK.BUFFER_USAGE_TRANSFER_DST_BIT,
        }),
        null,
        out,
      ),
      "create a buffer",
    );
    const handle = out[0];

    const requirements = new BigUint64Array(MEMORY_REQUIREMENTS_SIZE / 8);
    vk.vkGetBufferMemoryRequirements(this.#device, handle, requirements);
    let memory: bigint;
    let type: number;
    try {
      ({ memory, type } = this.#allocate(requirements, use));
    } catch (error) {
      vk.vkDestroyBuffer(this.#device, handle, null);
      throw error;
    }
    check(
      vk.vkBindBufferMemory(this.#device, handle, memory, 0n),
      "bind buffer memory",
    );

    let bytes: Uint8Array | null = null;
    if (this.#memory_types[type].flags & VK.MEMORY_PROPERTY_HOST_VISIBLE_BIT) {
      check(
        vk.vkMapMemory(this.#device, memory, 0n, BigInt(size), 0, out),
        "map buffer memory",
      );
      bytes = new Uint8Array(toArrayBuffer(Number(out[0]) as Pointer, 0, size));
    }
    const buffer = new GpuBuffer(this, size, handle, memory, bytes);
    this.#buffers.add(buffer);
    return buffer;
  }

  /** Allocates memory for a buffer or image, given its memory requirements */
  #allocate(
    requirements: BigUint64Array,
    use: BufferUse,
  ): { memory: bigint; type: number } {
    const allowed = Number(requirements[2] & 0xffffffffn);
    const type = this.#memory_type(allowed, use);
    if (type < 0)
      throw new GpuError(`${this.name} has no memory for ${use} use`);
    const arena = new Arena();
    const out = new BigUint64Array(1);
    check(
      this.#vk.vkAllocateMemory(
        this.#device,
        arena.struct(MemoryAllocateInfo, {
          sType: VK.STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO,
          allocationSize: requirements[0],
          memoryTypeIndex: type,
        }),
        null,
        out,
      ),
      `get ${requirements[0]} bytes of GPU memory`,
    );
    return { memory: out[0], type };
  }

  /**
   * Picks a memory type. The CPU writes "upload" buffers once per frame, so
   * GPU memory it can see is best. It reads "download" buffers, and reading
   * uncached memory is very slow, so cached memory comes first there.
   */
  #memory_type(allowed: number, use: BufferUse): number {
    const visible =
      VK.MEMORY_PROPERTY_HOST_VISIBLE_BIT |
      VK.MEMORY_PROPERTY_HOST_COHERENT_BIT;
    const wanted =
      use === "upload"
        ? [VK.MEMORY_PROPERTY_DEVICE_LOCAL_BIT | visible, visible]
        : use === "download"
          ? [visible | VK.MEMORY_PROPERTY_HOST_CACHED_BIT, visible]
          : [VK.MEMORY_PROPERTY_DEVICE_LOCAL_BIT, 0];
    for (const flags of wanted) {
      const index = this.#memory_types.findIndex(
        (type, i) => (allowed >> i) & 1 && (type.flags & flags) === flags,
      );
      if (index >= 0) return index;
    }
    return -1;
  }

  /** @internal Frees a buffer; called by {@link GpuBuffer.destroy} */
  _forget(buffer: GpuBuffer): void {
    if (!this.#buffers.delete(buffer) || this.#closed) return;
    // the GPU may still be using it
    this.#vk.vkDeviceWaitIdle(this.#device);
    this.#vk.vkDestroyBuffer(this.#device, buffer.handle, null);
    this.#vk.vkFreeMemory(this.#device, buffer.memory, null);
  }

  /**
   * Frees something made by this device: a layout, kernel, render pass,
   * framebuffer, graphics pipeline, image or program. Buffers have their
   * own `destroy()`.
   */
  destroy(
    object:
      | GpuLayout
      | GpuKernel
      | GpuRenderPass
      | GpuFramebuffer
      | GpuGraphicsPipeline
      | GpuImage
      | GpuProgram,
  ): void {
    const free = this.#objects.get(object);
    if (!free || this.#closed) return;
    this.#objects.delete(object);
    this.#vk.vkDeviceWaitIdle(this.#device);
    free();
  }

  #track(object: object, free: () => void): void {
    this.#objects.set(object, free);
  }

  // -------------------------------------------------------------------------
  // Layouts and compute kernels

  /**
   * Makes a layout of `buffers` storage buffers and `constantsSize` bytes of
   * push constants, for compute shaders or for vertex and fragment shaders.
   */
  createLayout(options: {
    buffers: number;
    constantsSize: number;
    stages: "compute" | "graphics";
  }): GpuLayout {
    this.#check_open();
    const vk = this.#vk;
    const device = this.#device;
    const arena = new Arena();
    const out = new BigUint64Array(1);
    const stages =
      options.stages === "compute"
        ? VK.SHADER_STAGE_COMPUTE_BIT
        : VK.SHADER_STAGE_VERTEX_BIT | VK.SHADER_STAGE_FRAGMENT_BIT;

    const bindings = Array.from({ length: options.buffers }, (_, i) => ({
      binding: i,
      descriptorType: VK.DESCRIPTOR_TYPE_STORAGE_BUFFER,
      descriptorCount: 1,
      stageFlags: stages,
    }));
    check(
      vk.vkCreateDescriptorSetLayout(
        device,
        arena.struct(DescriptorSetLayoutCreateInfo, {
          sType: VK.STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO,
          bindingCount: bindings.length,
          pBindings: arena.array(DescriptorSetLayoutBinding, bindings),
        }),
        null,
        out,
      ),
      "create a descriptor set layout",
    );
    const set_layout = out[0];
    const set_layouts = arena.handles([set_layout]);

    check(
      vk.vkCreatePipelineLayout(
        device,
        arena.struct(PipelineLayoutCreateInfo, {
          sType: VK.STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO,
          setLayoutCount: 1,
          pSetLayouts: set_layouts,
          pushConstantRangeCount: options.constantsSize > 0 ? 1 : 0,
          pPushConstantRanges:
            options.constantsSize > 0
              ? arena.struct(PushConstantRange, {
                  stageFlags: stages,
                  size: options.constantsSize,
                })
              : null,
        }),
        null,
        out,
      ),
      "create a pipeline layout",
    );
    const pipeline_layout = out[0];

    check(
      vk.vkCreateDescriptorPool(
        device,
        arena.struct(DescriptorPoolCreateInfo, {
          sType: VK.STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO,
          maxSets: 1,
          poolSizeCount: 1,
          pPoolSizes: arena.struct(DescriptorPoolSize, {
            type: VK.DESCRIPTOR_TYPE_STORAGE_BUFFER,
            descriptorCount: options.buffers,
          }),
        }),
        null,
        out,
      ),
      "create a descriptor pool",
    );
    const pool = out[0];

    check(
      vk.vkAllocateDescriptorSets(
        device,
        arena.struct(DescriptorSetAllocateInfo, {
          sType: VK.STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO,
          descriptorPool: pool,
          descriptorSetCount: 1,
          pSetLayouts: set_layouts,
        }),
        out,
      ),
      "create a descriptor set",
    );

    const layout = new GpuLayout(
      options.buffers,
      options.constantsSize,
      stages,
      set_layout,
      pipeline_layout,
      pool,
      out[0],
    );
    this.#track(layout, () => {
      vk.vkDestroyPipelineLayout(device, pipeline_layout, null);
      vk.vkDestroyDescriptorPool(device, pool, null);
      vk.vkDestroyDescriptorSetLayout(device, set_layout, null);
    });
    return layout;
  }

  /** Points a layout's bindings at `buffers`, unless they already are */
  bind(layout: GpuLayout, buffers: GpuBuffer[]): void {
    if (buffers.length !== layout.bufferCount) {
      throw new GpuError(
        `This layout takes ${layout.bufferCount} buffers, not ${buffers.length}`,
      );
    }
    if (buffers.every((buffer, i) => layout.bound[i] === buffer)) return;
    const arena = new Arena();
    const writes = buffers.map((buffer, i) => ({
      sType: VK.STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET,
      dstSet: layout.set,
      dstBinding: i,
      descriptorCount: 1,
      descriptorType: VK.DESCRIPTOR_TYPE_STORAGE_BUFFER,
      pBufferInfo: arena.struct(DescriptorBufferInfo, {
        buffer: buffer.handle,
        range: BigInt(buffer.size),
      }),
    }));
    this.#vk.vkUpdateDescriptorSets(
      this.#device,
      writes.length,
      arena.array(WriteDescriptorSet, writes),
      0,
      null,
    );
    layout.bound = [...buffers];
  }

  /** Loads SPIR-V as a shader module, for making a pipeline */
  #shader_module(spirv: Uint8Array): bigint {
    const arena = new Arena();
    const out = new BigUint64Array(1);
    check(
      this.#vk.vkCreateShaderModule(
        this.#device,
        arena.struct(ShaderModuleCreateInfo, {
          sType: VK.STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO,
          codeSize: BigInt(spirv.byteLength),
          pCode: spirv,
        }),
        null,
        out,
      ),
      "load a shader",
    );
    return out[0];
  }

  /**
   * Makes a compute kernel from SPIR-V. Its shader reads `buffers` storage
   * buffers at bindings 0, 1, 2 and so on of set 0, and `constantsSize`
   * bytes of push constants. Its entry point is `main`.
   */
  createKernel(
    spirv: Uint8Array,
    options: { buffers: number; constantsSize: number },
  ): GpuKernel {
    const layout = this.createLayout({ ...options, stages: "compute" });
    const vk = this.#vk;
    const device = this.#device;
    const arena = new Arena();
    const out = new BigUint64Array(1);
    const module = this.#shader_module(spirv);
    const result = vk.vkCreateComputePipelines(
      device,
      0n,
      1,
      arena.struct(ComputePipelineCreateInfo, {
        sType: VK.STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO,
        stage: {
          sType: VK.STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO,
          stage: VK.SHADER_STAGE_COMPUTE_BIT,
          module,
          pName: arena.text("main"),
        },
        layout: layout.pipelineLayout,
      }),
      null,
      out,
    );
    vk.vkDestroyShaderModule(device, module, null);
    if (result < 0) this.destroy(layout);
    check(result, "compile a shader");
    const pipeline = out[0];
    const kernel = new GpuKernel(layout, pipeline);
    this.#track(kernel, () => {
      vk.vkDestroyPipeline(device, pipeline, null);
      this.#objects.get(layout)?.();
      this.#objects.delete(layout);
    });
    return kernel;
  }

  /** Frees a kernel and its layout */
  destroyKernel(kernel: GpuKernel): void {
    this.destroy(kernel);
  }

  // -------------------------------------------------------------------------
  // Compute programs

  /**
   * Why this GPU can't run shaders that need these SPIR-V capabilities and
   * Vulkan 1.2 (like FSR 3's passes), or `null` when it can.
   */
  unsupported(capabilities: string[]): string | null {
    if (this.#api_version < VK.API_VERSION_1_2) {
      return `${this.name} or its driver only has Vulkan ${version_text(this.#api_version)}, and this needs 1.2`;
    }
    for (const capability of capabilities) {
      const subgroup = SUBGROUP_CAPABILITIES[capability];
      if (subgroup !== undefined) {
        if ((this.#subgroup_operations & subgroup) !== subgroup) {
          return `${this.name} can't run subgroup operations of this kind (${capability}) in compute shaders`;
        }
        continue;
      }
      const feature = FEATURE_CAPABILITIES[capability];
      if (feature !== undefined) {
        if (!this.#features.has(feature)) {
          return `${this.name} doesn't have the ${capability} feature`;
        }
        continue;
      }
      return `${this.name} might not have ${capability}, which mudui doesn't know how to check`;
    }
    return null;
  }

  /**
   * Makes a compute program from compiled SPIR-V and its bindings. Throws a
   * {@link GpuError} that says why when the GPU can't run it.
   */
  createProgram(program: ShaderProgram, name: string): GpuProgram {
    this.#check_open();
    const reason = this.unsupported(program.capabilities);
    if (reason) throw new GpuError(`Can't run ${name}: ${reason}`);
    const vk = this.#vk;
    const device = this.#device;
    const arena = new Arena();
    const out = new BigUint64Array(1);
    check(
      vk.vkCreateDescriptorSetLayout(
        device,
        arena.struct(DescriptorSetLayoutCreateInfo, {
          sType: VK.STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO,
          bindingCount: program.bindings.length,
          pBindings: arena.array(
            DescriptorSetLayoutBinding,
            program.bindings.map((binding) => ({
              binding: binding.binding,
              descriptorType: DESCRIPTOR_TYPES[binding.kind],
              descriptorCount: binding.count,
              stageFlags: VK.SHADER_STAGE_COMPUTE_BIT,
            })),
          ),
        }),
        null,
        out,
      ),
      `create the bindings of ${name}`,
    );
    const set_layout = out[0];
    let pipeline_layout = 0n;
    let pipeline = 0n;
    const free = () => {
      if (pipeline) vk.vkDestroyPipeline(device, pipeline, null);
      if (pipeline_layout) {
        vk.vkDestroyPipelineLayout(device, pipeline_layout, null);
      }
      vk.vkDestroyDescriptorSetLayout(device, set_layout, null);
    };
    try {
      check(
        vk.vkCreatePipelineLayout(
          device,
          arena.struct(PipelineLayoutCreateInfo, {
            sType: VK.STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO,
            setLayoutCount: 1,
            pSetLayouts: arena.handles([set_layout]),
          }),
          null,
          out,
        ),
        `create the layout of ${name}`,
      );
      pipeline_layout = out[0];
      const module = this.#shader_module(Uint8Array.fromBase64(program.spirv));
      const result = vk.vkCreateComputePipelines(
        device,
        0n,
        1,
        arena.struct(ComputePipelineCreateInfo, {
          sType: VK.STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO,
          stage: {
            sType: VK.STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO,
            stage: VK.SHADER_STAGE_COMPUTE_BIT,
            module,
            pName: arena.text("main"),
          },
          layout: pipeline_layout,
        }),
        null,
        out,
      );
      vk.vkDestroyShaderModule(device, module, null);
      check(result, `compile ${name}`);
      pipeline = out[0];
    } catch (error) {
      free();
      throw error;
    }
    const made = new GpuProgram(
      name,
      program.bindings,
      set_layout,
      pipeline_layout,
      pipeline,
    );
    this.#track(made, free);
    return made;
  }

  /** What {@link GpuCommands} uses to run programs */
  #command_context(): CommandContext {
    return {
      device: this.#device,
      allocateSet: (set_layout) => this.#allocate_set(set_layout),
      uniform: (data) => this.#uniform(data),
      sampler: (kind) => this.#sampler(kind),
    };
  }

  #allocate_set(set_layout: bigint): bigint {
    const vk = this.#vk;
    const arena = new Arena();
    const out = new BigUint64Array(1);
    for (;;) {
      if (this.#descriptor_pool === this.#descriptor_pools.length) {
        this.#descriptor_pools.push(this.#create_descriptor_pool());
      }
      const result = vk.vkAllocateDescriptorSets(
        this.#device,
        arena.struct(DescriptorSetAllocateInfo, {
          sType: VK.STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO,
          descriptorPool: this.#descriptor_pools[this.#descriptor_pool],
          descriptorSetCount: 1,
          pSetLayouts: arena.handles([set_layout]),
        }),
        out,
      );
      if (
        result === VK.ERROR_OUT_OF_POOL_MEMORY ||
        result === VK.ERROR_FRAGMENTED_POOL
      ) {
        // this pool is full: move on to the next one
        this.#descriptor_pool++;
        continue;
      }
      check(result, "make a descriptor set");
      return out[0];
    }
  }

  #create_descriptor_pool(): bigint {
    const arena = new Arena();
    const out = new BigUint64Array(1);
    // room for a few frames of FSR 3 (about 30 dispatches each)
    const sizes = [
      { type: VK.DESCRIPTOR_TYPE_SAMPLED_IMAGE, descriptorCount: 1024 },
      { type: VK.DESCRIPTOR_TYPE_STORAGE_IMAGE, descriptorCount: 1024 },
      { type: VK.DESCRIPTOR_TYPE_SAMPLER, descriptorCount: 256 },
      { type: VK.DESCRIPTOR_TYPE_UNIFORM_BUFFER, descriptorCount: 256 },
      { type: VK.DESCRIPTOR_TYPE_STORAGE_BUFFER, descriptorCount: 256 },
    ];
    check(
      this.#vk.vkCreateDescriptorPool(
        this.#device,
        arena.struct(DescriptorPoolCreateInfo, {
          sType: VK.STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO,
          maxSets: 128,
          poolSizeCount: sizes.length,
          pPoolSizes: arena.array(DescriptorPoolSize, sizes),
        }),
        null,
        out,
      ),
      "create a descriptor pool",
    );
    return out[0];
  }

  #uniform(data: Uint8Array): { buffer: bigint; offset: number } {
    if (data.byteLength > UNIFORM_CHUNK_SIZE) {
      throw new GpuError(
        `A uniform block of ${data.byteLength} bytes is bigger than the ${UNIFORM_CHUNK_SIZE} mudui allows`,
      );
    }
    if (this.#uniform_offset + data.byteLength > UNIFORM_CHUNK_SIZE) {
      this.#uniform_chunk++;
      this.#uniform_offset = 0;
    }
    if (this.#uniform_chunk === this.#uniform_chunks.length) {
      this.#uniform_chunks.push(
        this.createBuffer(UNIFORM_CHUNK_SIZE, "upload"),
      );
    }
    const chunk = this.#uniform_chunks[this.#uniform_chunk];
    const offset = this.#uniform_offset;
    chunk.bytes.set(data, offset);
    this.#uniform_offset = round_up(
      offset + data.byteLength,
      UNIFORM_ALIGNMENT,
    );
    return { buffer: chunk.handle, offset };
  }

  #sampler(kind: SamplerKind): bigint {
    let sampler = this.#samplers.get(kind);
    if (sampler !== undefined) return sampler;
    const arena = new Arena();
    const out = new BigUint64Array(1);
    const filter = kind === "linear" ? VK.FILTER_LINEAR : VK.FILTER_NEAREST;
    const clamp = VK.SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE;
    check(
      this.#vk.vkCreateSampler(
        this.#device,
        arena.struct(SamplerCreateInfo, {
          sType: VK.STRUCTURE_TYPE_SAMPLER_CREATE_INFO,
          magFilter: filter,
          minFilter: filter,
          mipmapMode:
            kind === "linear"
              ? VK.SAMPLER_MIPMAP_MODE_LINEAR
              : VK.SAMPLER_MIPMAP_MODE_NEAREST,
          addressModeU: clamp,
          addressModeV: clamp,
          addressModeW: clamp,
          maxLod: 1000,
        }),
        null,
        out,
      ),
      "create a sampler",
    );
    sampler = out[0];
    this.#samplers.set(kind, sampler);
    return sampler;
  }

  /** Makes descriptor sets and uniform memory free for the next submit */
  #reset_dispatch_memory(): void {
    for (const pool of this.#descriptor_pools.slice(
      0,
      this.#descriptor_pool + 1,
    )) {
      this.#vk.vkResetDescriptorPool(this.#device, pool, 0);
    }
    this.#descriptor_pool = 0;
    this.#uniform_chunk = 0;
    this.#uniform_offset = 0;
  }

  // -------------------------------------------------------------------------
  // Drawing

  /**
   * Makes a render pass that draws into color images of the given formats,
   * and a depth image if `depth` is true. Each pass clears its images when
   * it starts. Afterwards the color images can be copied into buffers with
   * {@link GpuCommands.copyImageToBuffer}; the depth image is only for
   * depth testing.
   */
  createRenderPass(colors: GpuFormat[], depth: boolean): GpuRenderPass {
    this.#check_open();
    const arena = new Arena();
    const out = new BigUint64Array(1);
    const attachments: Values[] = colors.map((format) => ({
      format: FORMATS[format].vk,
      samples: VK.SAMPLE_COUNT_1_BIT,
      loadOp: VK.ATTACHMENT_LOAD_OP_CLEAR,
      storeOp: VK.ATTACHMENT_STORE_OP_STORE,
      stencilLoadOp: VK.ATTACHMENT_LOAD_OP_DONT_CARE,
      stencilStoreOp: VK.ATTACHMENT_STORE_OP_DONT_CARE,
      initialLayout: VK.IMAGE_LAYOUT_UNDEFINED,
      // images stay in GENERAL between uses (see GpuImage)
      finalLayout: VK.IMAGE_LAYOUT_GENERAL,
    }));
    if (depth) {
      attachments.push({
        format: FORMATS.depth32f.vk,
        samples: VK.SAMPLE_COUNT_1_BIT,
        loadOp: VK.ATTACHMENT_LOAD_OP_CLEAR,
        // kept, for shaders that read depth afterwards (like FSR 3)
        storeOp: VK.ATTACHMENT_STORE_OP_STORE,
        stencilLoadOp: VK.ATTACHMENT_LOAD_OP_DONT_CARE,
        stencilStoreOp: VK.ATTACHMENT_STORE_OP_DONT_CARE,
        initialLayout: VK.IMAGE_LAYOUT_UNDEFINED,
        finalLayout: VK.IMAGE_LAYOUT_GENERAL,
      });
    }
    const color_references = colors.map((_, i) => ({
      attachment: i,
      layout: VK.IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL,
    }));
    const fragment_stages =
      VK.PIPELINE_STAGE_COLOR_ATTACHMENT_OUTPUT_BIT |
      VK.PIPELINE_STAGE_EARLY_FRAGMENT_TESTS_BIT |
      VK.PIPELINE_STAGE_LATE_FRAGMENT_TESTS_BIT;
    const dependencies = [
      // wait for whatever read the images last before drawing over them
      {
        srcSubpass: VK.SUBPASS_EXTERNAL,
        dstSubpass: 0,
        srcStageMask: ALL_STAGES,
        dstStageMask: fragment_stages,
        srcAccessMask: ALL_WRITES,
        dstAccessMask:
          VK.ACCESS_COLOR_ATTACHMENT_WRITE_BIT |
          VK.ACCESS_DEPTH_STENCIL_ATTACHMENT_WRITE_BIT,
      },
      // finish drawing before anything reads the images
      {
        srcSubpass: 0,
        dstSubpass: VK.SUBPASS_EXTERNAL,
        srcStageMask: fragment_stages,
        dstStageMask: ALL_STAGES,
        srcAccessMask:
          VK.ACCESS_COLOR_ATTACHMENT_WRITE_BIT |
          VK.ACCESS_DEPTH_STENCIL_ATTACHMENT_WRITE_BIT,
        dstAccessMask: ALL_ACCESS,
      },
    ];
    check(
      this.#vk.vkCreateRenderPass(
        this.#device,
        arena.struct(RenderPassCreateInfo, {
          sType: VK.STRUCTURE_TYPE_RENDER_PASS_CREATE_INFO,
          attachmentCount: attachments.length,
          pAttachments: arena.array(AttachmentDescription, attachments),
          subpassCount: 1,
          pSubpasses: arena.struct(SubpassDescription, {
            pipelineBindPoint: VK.PIPELINE_BIND_POINT_GRAPHICS,
            colorAttachmentCount: colors.length,
            pColorAttachments: arena.array(
              AttachmentReference,
              color_references,
            ),
            pDepthStencilAttachment: depth
              ? arena.struct(AttachmentReference, {
                  attachment: colors.length,
                  layout: VK.IMAGE_LAYOUT_DEPTH_STENCIL_ATTACHMENT_OPTIMAL,
                })
              : null,
          }),
          dependencyCount: dependencies.length,
          pDependencies: arena.array(SubpassDependency, dependencies),
        }),
        null,
        out,
      ),
      "create a render pass",
    );
    const handle = out[0];
    const pass = new GpuRenderPass([...colors], depth, handle);
    const vk = this.#vk;
    const device = this.#device;
    this.#track(pass, () => vk.vkDestroyRenderPass(device, handle, null));
    return pass;
  }

  /** Makes the images for a render pass at one size, and a framebuffer of them */
  createFramebuffer(
    pass: GpuRenderPass,
    width: number,
    height: number,
  ): GpuFramebuffer {
    this.#check_open();
    const formats: GpuFormat[] = [...pass.colors];
    if (pass.depth) formats.push("depth32f");
    const images: GpuImage[] = [];
    try {
      for (const format of formats) {
        images.push(
          this.#create_image({ width, height, format, renderTarget: true }),
        );
      }
    } catch (error) {
      for (const image of images) this.#free_image(image);
      throw error;
    }

    const arena = new Arena();
    const out = new BigUint64Array(1);
    const result = this.#vk.vkCreateFramebuffer(
      this.#device,
      arena.struct(FramebufferCreateInfo, {
        sType: VK.STRUCTURE_TYPE_FRAMEBUFFER_CREATE_INFO,
        renderPass: pass.handle,
        attachmentCount: images.length,
        pAttachments: arena.handles(images.map((image) => image.view)),
        width,
        height,
        layers: 1,
      }),
      null,
      out,
    );
    if (result < 0) for (const image of images) this.#free_image(image);
    check(result, "create a framebuffer");
    const handle = out[0];
    const framebuffer = new GpuFramebuffer(pass, width, height, images, handle);
    const vk = this.#vk;
    const device = this.#device;
    this.#track(framebuffer, () => {
      vk.vkDestroyFramebuffer(device, handle, null);
      for (const image of images) this.#free_image(image);
    });
    return framebuffer;
  }

  /**
   * Makes an image in GPU memory, in the `GENERAL` layout it always stays
   * in. Shaders can read it as a texture and, when its format allows, write
   * it as a storage image; copies can go in and out. `mips` is how many mip
   * levels it has (default 1), or `"all"` for every level down to 1×1.
   */
  createImage(options: {
    width: number;
    height: number;
    format: GpuFormat;
    mips?: number | "all";
  }): GpuImage {
    this.#check_open();
    const image = this.#create_image(options);
    try {
      this.submit((commands) => commands._prepare([image]));
    } catch (error) {
      this.#free_image(image);
      throw error;
    }
    this.#track(image, () => this.#free_image(image));
    return image;
  }

  #create_image(options: {
    width: number;
    height: number;
    format: GpuFormat;
    mips?: number | "all";
    renderTarget?: boolean;
  }): GpuImage {
    const { width, height, format } = options;
    const vk = this.#vk;
    const device = this.#device;
    const arena = new Arena();
    const out = new BigUint64Array(1);
    const depth = format === "depth32f";
    const mips =
      options.mips === "all"
        ? mip_count(width, height)
        : Math.max(1, Math.min(options.mips ?? 1, mip_count(width, height)));
    const features = this.#format_features(format);
    if (!(features & VK.FORMAT_FEATURE_SAMPLED_IMAGE_BIT)) {
      throw new GpuError(`${this.name} can't use ${format} images`);
    }
    let usage =
      VK.IMAGE_USAGE_SAMPLED_BIT |
      VK.IMAGE_USAGE_TRANSFER_SRC_BIT |
      VK.IMAGE_USAGE_TRANSFER_DST_BIT;
    // Render targets are drawn into, not written by shaders. rgba8 ones can
    // also be read as sRGB, which a storage image couldn't be.
    const srgb = options.renderTarget === true && format === "rgba8";
    if (depth) usage |= VK.IMAGE_USAGE_DEPTH_STENCIL_ATTACHMENT_BIT;
    else if (options.renderTarget) usage |= VK.IMAGE_USAGE_COLOR_ATTACHMENT_BIT;
    else if (features & VK.FORMAT_FEATURE_STORAGE_IMAGE_BIT) {
      usage |= VK.IMAGE_USAGE_STORAGE_BIT;
    }
    check(
      vk.vkCreateImage(
        device,
        arena.struct(ImageCreateInfo, {
          sType: VK.STRUCTURE_TYPE_IMAGE_CREATE_INFO,
          flags: srgb ? VK.IMAGE_CREATE_MUTABLE_FORMAT_BIT : 0,
          imageType: VK.IMAGE_TYPE_2D,
          format: FORMATS[format].vk,
          extent: { width, height, depth: 1 },
          mipLevels: mips,
          arrayLayers: 1,
          samples: VK.SAMPLE_COUNT_1_BIT,
          tiling: VK.IMAGE_TILING_OPTIMAL,
          usage,
          initialLayout: VK.IMAGE_LAYOUT_UNDEFINED,
        }),
        null,
        out,
      ),
      `create a ${width}×${height} ${format} image`,
    );
    const handle = out[0];

    const requirements = new BigUint64Array(MEMORY_REQUIREMENTS_SIZE / 8);
    vk.vkGetImageMemoryRequirements(device, handle, requirements);
    let memory: bigint;
    try {
      ({ memory } = this.#allocate(requirements, "gpu"));
    } catch (error) {
      vk.vkDestroyImage(device, handle, null);
      throw error;
    }
    const views: bigint[] = [];
    const free = () => {
      for (const view of views) vk.vkDestroyImageView(device, view, null);
      vk.vkDestroyImage(device, handle, null);
      vk.vkFreeMemory(device, memory, null);
    };
    try {
      check(
        vk.vkBindImageMemory(device, handle, memory, 0n),
        "bind image memory",
      );
      const view = (vk_format: number, mip: number, count: number) => {
        check(
          vk.vkCreateImageView(
            device,
            arena.struct(ImageViewCreateInfo, {
              sType: VK.STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO,
              image: handle,
              viewType: VK.IMAGE_VIEW_TYPE_2D,
              format: vk_format,
              subresourceRange: {
                aspectMask: aspect_of(format),
                baseMipLevel: mip,
                levelCount: count,
                layerCount: 1,
              },
            }),
            null,
            out,
          ),
          "create an image view",
        );
        views.push(out[0]);
        return out[0];
      };
      // one view of every mip level, then one per level
      const all = view(FORMATS[format].vk, 0, mips);
      const mip_views = Array.from({ length: mips }, (_, mip) =>
        view(FORMATS[format].vk, mip, 1),
      );
      const srgb_view = srgb ? view(VK.FORMAT_R8G8B8A8_SRGB, 0, 1) : null;
      return new GpuImage(
        width,
        height,
        format,
        mips,
        handle,
        all,
        mip_views,
        srgb_view,
        memory,
      );
    } catch (error) {
      free();
      throw error;
    }
  }

  /** What the GPU can do with images of a format, as Vulkan's feature bits */
  #format_features(format: GpuFormat): number {
    let features = this.#format_cache.get(format);
    if (features === undefined) {
      const properties = new Uint32Array(FORMAT_PROPERTIES_SIZE / 4);
      this.#vk.vkGetPhysicalDeviceFormatProperties(
        this.#physical,
        FORMATS[format].vk,
        properties,
      );
      features = properties[FORMAT_OPTIMAL_TILING_FEATURES / 4];
      this.#format_cache.set(format, features);
    }
    return features;
  }

  /** Whether shaders can write images of this format pixel by pixel */
  canStore(format: GpuFormat): boolean {
    return (
      (this.#format_features(format) & VK.FORMAT_FEATURE_STORAGE_IMAGE_BIT) !==
      0
    );
  }

  #free_image(image: GpuImage): void {
    const views = [image.view, ...image.mipViews];
    if (image.srgbView) views.push(image.srgbView);
    for (const view of views) {
      this.#vk.vkDestroyImageView(this.#device, view, null);
    }
    this.#vk.vkDestroyImage(this.#device, image.handle, null);
    this.#vk.vkFreeMemory(this.#device, image.memory, null);
  }

  /**
   * Makes a graphics pipeline for a render pass. Vertices come from the
   * vertex shader alone (it reads storage buffers by `gl_VertexIndex`), so
   * there are no vertex formats to describe. Viewport and scissor are set
   * when a render pass starts, so one pipeline works at every size.
   */
  createGraphicsPipeline(
    pass: GpuRenderPass,
    layout: GpuLayout,
    options: GraphicsPipelineOptions,
  ): GpuGraphicsPipeline {
    this.#check_open();
    if (options.colors.length !== pass.colors.length) {
      throw new GpuError(
        `The render pass has ${pass.colors.length} color images, but the pipeline describes ${options.colors.length}`,
      );
    }
    const vk = this.#vk;
    const device = this.#device;
    const arena = new Arena();
    const out = new BigUint64Array(1);
    const vertex = this.#shader_module(options.vertex);
    let fragment: bigint;
    try {
      fragment = this.#shader_module(options.fragment);
    } catch (error) {
      vk.vkDestroyShaderModule(device, vertex, null);
      throw error;
    }

    const compare = {
      less: VK.COMPARE_OP_LESS,
      "less-or-equal": VK.COMPARE_OP_LESS_OR_EQUAL,
      always: VK.COMPARE_OP_ALWAYS,
    }[options.depthCompare ?? "less"];
    const blends = options.colors.map(({ write, blend }) => ({
      blendEnable: blend ? 1 : 0,
      srcColorBlendFactor: BLEND_FACTORS[blend?.color[0] ?? "one"],
      dstColorBlendFactor: BLEND_FACTORS[blend?.color[1] ?? "zero"],
      colorBlendOp: VK.BLEND_OP_ADD,
      srcAlphaBlendFactor: BLEND_FACTORS[blend?.alpha[0] ?? "one"],
      dstAlphaBlendFactor: BLEND_FACTORS[blend?.alpha[1] ?? "zero"],
      alphaBlendOp: VK.BLEND_OP_ADD,
      colorWriteMask: write ? 0xf : 0,
    }));
    const stages = [
      { stage: VK.SHADER_STAGE_VERTEX_BIT, module: vertex },
      { stage: VK.SHADER_STAGE_FRAGMENT_BIT, module: fragment },
    ].map((stage) => ({
      sType: VK.STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO,
      ...stage,
      pName: arena.text("main"),
    }));

    const result = vk.vkCreateGraphicsPipelines(
      device,
      0n,
      1,
      arena.struct(GraphicsPipelineCreateInfo, {
        sType: VK.STRUCTURE_TYPE_GRAPHICS_PIPELINE_CREATE_INFO,
        stageCount: stages.length,
        pStages: arena.array(PipelineShaderStageCreateInfo, stages),
        pVertexInputState: arena.struct(PipelineVertexInputStateCreateInfo, {
          sType: VK.STRUCTURE_TYPE_PIPELINE_VERTEX_INPUT_STATE_CREATE_INFO,
        }),
        pInputAssemblyState: arena.struct(
          PipelineInputAssemblyStateCreateInfo,
          {
            sType: VK.STRUCTURE_TYPE_PIPELINE_INPUT_ASSEMBLY_STATE_CREATE_INFO,
            topology:
              options.topology === "lines"
                ? VK.PRIMITIVE_TOPOLOGY_LINE_LIST
                : VK.PRIMITIVE_TOPOLOGY_TRIANGLE_LIST,
          },
        ),
        pViewportState: arena.struct(PipelineViewportStateCreateInfo, {
          sType: VK.STRUCTURE_TYPE_PIPELINE_VIEWPORT_STATE_CREATE_INFO,
          viewportCount: 1,
          scissorCount: 1,
        }),
        pRasterizationState: arena.struct(
          PipelineRasterizationStateCreateInfo,
          {
            sType: VK.STRUCTURE_TYPE_PIPELINE_RASTERIZATION_STATE_CREATE_INFO,
            polygonMode: VK.POLYGON_MODE_FILL,
            cullMode: VK.CULL_MODE_NONE,
            frontFace: VK.FRONT_FACE_COUNTER_CLOCKWISE,
            lineWidth: 1,
          },
        ),
        pMultisampleState: arena.struct(PipelineMultisampleStateCreateInfo, {
          sType: VK.STRUCTURE_TYPE_PIPELINE_MULTISAMPLE_STATE_CREATE_INFO,
          rasterizationSamples: VK.SAMPLE_COUNT_1_BIT,
        }),
        pDepthStencilState: pass.depth
          ? arena.struct(PipelineDepthStencilStateCreateInfo, {
              sType: VK.STRUCTURE_TYPE_PIPELINE_DEPTH_STENCIL_STATE_CREATE_INFO,
              depthTestEnable: 1,
              depthWriteEnable: options.depthWrite === false ? 0 : 1,
              depthCompareOp: compare,
              maxDepthBounds: 1,
            })
          : null,
        pColorBlendState: arena.struct(PipelineColorBlendStateCreateInfo, {
          sType: VK.STRUCTURE_TYPE_PIPELINE_COLOR_BLEND_STATE_CREATE_INFO,
          attachmentCount: blends.length,
          pAttachments: arena.array(PipelineColorBlendAttachmentState, blends),
        }),
        pDynamicState: arena.struct(PipelineDynamicStateCreateInfo, {
          sType: VK.STRUCTURE_TYPE_PIPELINE_DYNAMIC_STATE_CREATE_INFO,
          dynamicStateCount: 2,
          pDynamicStates: arena.u32s([
            VK.DYNAMIC_STATE_VIEWPORT,
            VK.DYNAMIC_STATE_SCISSOR,
          ]),
        }),
        layout: layout.pipelineLayout,
        renderPass: pass.handle,
        basePipelineIndex: -1,
      }),
      null,
      out,
    );
    vk.vkDestroyShaderModule(device, vertex, null);
    vk.vkDestroyShaderModule(device, fragment, null);
    check(result, "compile a graphics pipeline");
    const handle = out[0];
    const pipeline = new GpuGraphicsPipeline(layout, handle);
    this.#track(pipeline, () => vk.vkDestroyPipeline(device, handle, null));
    return pipeline;
  }

  // -------------------------------------------------------------------------
  // Running work

  /**
   * Records GPU work with `record`, runs it, and waits until the GPU is
   * done. "download" buffers can be read right after.
   */
  submit(record: (commands: GpuCommands) => void): void {
    this.#check_open();
    if (this.#recording) {
      // there is one command buffer: a second submit would restart it
      throw new GpuError(
        "Can't start GPU work while recording other GPU work. Make images and buffers before calling submit(), not inside it.",
      );
    }
    const vk = this.#vk;
    const commands = this.#commands;
    const arena = new Arena();
    check(
      vk.vkBeginCommandBuffer(
        commands,
        arena.struct(CommandBufferBeginInfo, {
          sType: VK.STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO,
          flags: VK.COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT,
        }),
      ),
      "start recording commands",
    );
    const recorder = new GpuCommands(vk, commands, this.#command_context());
    this.#recording = true;
    try {
      record(recorder);
    } finally {
      this.#recording = false;
      recorder._finish();
      check(vk.vkEndCommandBuffer(commands), "finish recording commands");
    }

    check(
      vk.vkQueueSubmit(
        this.#queue,
        1,
        arena.struct(SubmitInfo, {
          sType: VK.STRUCTURE_TYPE_SUBMIT_INFO,
          commandBufferCount: 1,
          pCommandBuffers: arena.handles([BigInt(commands)]),
        }),
        this.#fence,
      ),
      "start the GPU work",
    );
    const fences = arena.handles([this.#fence]);
    const waited = vk.vkWaitForFences(this.#device, 1, fences, 1, WAIT_TIMEOUT);
    if (waited === VK.TIMEOUT) {
      throw new GpuError(`${this.name} took more than 10 seconds to finish`);
    }
    check(waited, "wait for the GPU");
    check(vk.vkResetFences(this.#device, 1, fences), "reset a fence");
    this.#reset_dispatch_memory();
  }

  /**
   * Runs compute steps in order, each one seeing what the ones before it
   * wrote, and waits until the GPU is done.
   */
  run(steps: GpuStep[]): void {
    for (const step of steps) {
      if (!("copy" in step)) this.bind(step.kernel.layout, step.buffers);
    }
    this.submit((commands) => {
      steps.forEach((step, i) => {
        if (i > 0) commands.barrier();
        if ("copy" in step) {
          commands.copy(step.copy.from, step.copy.to, step.copy.size);
        } else {
          commands.dispatch(step.kernel, step.groups, step.constants);
        }
      });
    });
  }

  #check_open(): void {
    if (this.#closed) throw new GpuError("This GPU was closed");
  }

  /** Frees everything made on this device, then the device itself */
  close(): void {
    if (this.#closed) return;
    const vk = this.#vk;
    vk.vkDeviceWaitIdle(this.#device);
    this.#closed = true;
    for (const buffer of this.#buffers) {
      vk.vkDestroyBuffer(this.#device, buffer.handle, null);
      vk.vkFreeMemory(this.#device, buffer.memory, null);
      buffer.destroy();
    }
    this.#buffers.clear();
    // pipelines before the layouts and render passes they were made with
    const objects = [...this.#objects.entries()].reverse();
    this.#objects.clear();
    for (const [, free] of objects) free();
    for (const sampler of this.#samplers.values()) {
      vk.vkDestroySampler(this.#device, sampler, null);
    }
    for (const pool of this.#descriptor_pools) {
      vk.vkDestroyDescriptorPool(this.#device, pool, null);
    }
    vk.vkDestroyFence(this.#device, this.#fence, null);
    vk.vkDestroyCommandPool(this.#device, this.#command_pool, null);
    vk.vkDestroyDevice(this.#device, null);
    vk.vkDestroyInstance(this.#instance, null);
  }
}

interface DeviceInfo {
  handle: Pointer;
  name: string;
  kind: GpuKind;
  /** The first queue family that can both draw and compute, or -1 */
  queue_family: number;
}

function list_devices(vk: Vulkan, instance: Pointer): DeviceInfo[] {
  const count = new Uint32Array(1);
  check(vk.vkEnumeratePhysicalDevices(instance, count, null), "list GPUs");
  if (count[0] === 0) return [];
  const handles = new BigUint64Array(count[0]);
  check(vk.vkEnumeratePhysicalDevices(instance, count, handles), "list GPUs");

  return [...handles.subarray(0, count[0])].map((raw) => {
    const handle = Number(raw) as Pointer;
    const properties = new Uint8Array(PHYSICAL_DEVICE_PROPERTIES_SIZE);
    vk.vkGetPhysicalDeviceProperties(handle, properties);
    const type = new DataView(properties.buffer).getUint32(
      PROPERTIES_DEVICE_TYPE,
      true,
    );

    const family_count = new Uint32Array(1);
    vk.vkGetPhysicalDeviceQueueFamilyProperties(handle, family_count, null);
    const families = new Uint8Array(
      QUEUE_FAMILY_PROPERTIES_SIZE * family_count[0],
    );
    if (family_count[0] > 0) {
      vk.vkGetPhysicalDeviceQueueFamilyProperties(
        handle,
        family_count,
        families,
      );
    }
    const family_view = new DataView(families.buffer);
    const wanted = VK.QUEUE_GRAPHICS_BIT | VK.QUEUE_COMPUTE_BIT;
    let queue_family = -1;
    for (let i = 0; i < family_count[0]; i++) {
      const flags = family_view.getUint32(
        i * QUEUE_FAMILY_PROPERTIES_SIZE,
        true,
      );
      if ((flags & wanted) === wanted) {
        queue_family = i;
        break;
      }
    }
    return {
      handle,
      name: read_name(properties, PROPERTIES_DEVICE_NAME),
      kind: KINDS[type] ?? "other",
      queue_family,
    };
  });
}

function device_extensions(vk: Vulkan, device: Pointer): string[] {
  const count = new Uint32Array(1);
  if (
    vk.vkEnumerateDeviceExtensionProperties(device, null, count, null) !==
    VK.SUCCESS
  ) {
    return [];
  }
  if (count[0] === 0) return [];
  const list = new Uint8Array(EXTENSION_PROPERTIES_SIZE * count[0]);
  if (vk.vkEnumerateDeviceExtensionProperties(device, null, count, list) < 0)
    return [];
  return Array.from({ length: count[0] }, (_, i) =>
    read_name(list, i * EXTENSION_PROPERTIES_SIZE),
  );
}

// ---------------------------------------------------------------------------
// One device for the whole process

let shared: Gpu | null = null;
let shared_error: GpuError | null = null;

/**
 * The process's GPU, opened the first time it's asked for. Returns `null`
 * when there is none, or when the `MUDUI_GPU` environment variable is `off`;
 * {@link sharedGpuError} says why. Don't close it: other parts of the app
 * may be using it.
 */
export function sharedGpu(): Gpu | null {
  if (shared || shared_error) return shared;
  if (process.env.MUDUI_GPU?.toLowerCase() === "off") {
    shared_error = new GpuError("The GPU is turned off with MUDUI_GPU=off");
    return null;
  }
  try {
    shared = Gpu.open();
  } catch (error) {
    shared_error =
      error instanceof GpuError ? error : new GpuError(String(error));
  }
  return shared;
}

/** Why {@link sharedGpu} returned `null`, if it did */
export function sharedGpuError(): GpuError | null {
  return shared_error;
}
