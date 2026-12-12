/**
 * Wraps one HEVC picture in a HEIF container, which makes a `.heic` file.
 *
 * Encoders such as ffmpeg can make the HEVC picture but cannot write HEIF
 * files, so the sample generator writes the container itself. Only what a
 * still image needs is written: the file type, one image item, its decoder
 * setup (`hvcC`), size (`ispe`) and colours (`colr`), and the picture data.
 * See ISO/IEC 23008-12 (HEIF) and ISO/IEC 14496-15 (the `hvcC` layout).
 */

/** Colour description of the picture, written as an `nclx` colour box. */
export interface HeifColour {
  /** Colour primaries, as numbered in ITU-T H.273 (1 is BT.709) */
  primaries: number;
  /** Transfer characteristics, as in H.273 (13 is sRGB) */
  transfer: number;
  /** Matrix coefficients, as in H.273 (1 is BT.709) */
  matrix: number;
  /** Whether luma and chroma use the full 0-255 range instead of 16-235 */
  fullRange: boolean;
}

const NAL_VPS = 32;
const NAL_SPS = 33;
const NAL_PPS = 34;

/**
 * Builds a `.heic` file from an HEVC stream in Annex B form (NAL units
 * separated by `00 00 01` start codes), as written by `ffmpeg -f hevc`. The
 * stream must hold one intra picture.
 */
export function heicFromHevc(
  stream: Uint8Array,
  colour: HeifColour,
): Uint8Array {
  const units = split_annex_b(stream);
  const of_type = (type: number) =>
    units.filter((unit) => nal_type(unit) === type);
  const vps = of_type(NAL_VPS);
  const sps = of_type(NAL_SPS);
  const pps = of_type(NAL_PPS);
  // the picture itself: the coded slices (types 0 to 31)
  const slices = units.filter((unit) => nal_type(unit) < 32);
  if (!vps.length || !sps.length || !pps.length || !slices.length)
    throw new Error(
      "The HEVC stream needs a VPS, an SPS, a PPS and at least one slice. Encode one frame with the encoder writing raw HEVC (ffmpeg -f hevc).",
    );

  const info = read_sps(sps[0]);
  const hvcc = box("hvcC", hvcc_body(info, vps, sps, pps));
  const ispe = full_box("ispe", 0, 0, [u32(info.width), u32(info.height)]);
  const colr = box("colr", [
    ascii("nclx"),
    u16(colour.primaries),
    u16(colour.transfer),
    u16(colour.matrix),
    u8(colour.fullRange ? 0x80 : 0),
  ]);

  const picture = concat(slices.flatMap((unit) => [u32(unit.length), unit]));

  const ftyp = box("ftyp", [
    ascii("heic"),
    u32(0),
    ascii("mif1"),
    ascii("heic"),
  ]);
  const meta = (picture_offset: number) =>
    full_box("meta", 0, 0, [
      full_box("hdlr", 0, 0, [
        u32(0),
        ascii("pict"),
        u32(0),
        u32(0),
        u32(0),
        u8(0),
      ]),
      full_box("pitm", 0, 0, [u16(1)]),
      full_box("iinf", 0, 0, [
        u16(1),
        full_box("infe", 2, 0, [u16(1), u16(0), ascii("hvc1"), u8(0)]),
      ]),
      box("iprp", [
        box("ipco", [hvcc, ispe, colr]),
        // item 1 uses properties 1 (hvcC, which decoders must understand),
        // 2 (ispe) and 3 (colr)
        full_box("ipma", 0, 0, [
          u32(1),
          u16(1),
          u8(3),
          u8(0x81),
          u8(0x02),
          u8(0x03),
        ]),
      ]),
      // one extent: where the picture starts in the file and how long it is
      full_box("iloc", 0, 0, [
        u8(0x44),
        u8(0x00),
        u16(1),
        u16(1),
        u16(0),
        u16(1),
        u32(picture_offset),
        u32(picture.length),
      ]),
    ]);

  // the meta box has the same length whatever offset it holds, so measure it
  // once with a placeholder, then write the real offset
  const header_length = ftyp.length + meta(0).length + 8;
  return concat([ftyp, meta(header_length), box("mdat", [picture])]);
}

// ── HEVC ─────────────────────────────────────────────────────────────────────

function split_annex_b(stream: Uint8Array): Uint8Array[] {
  const starts: number[] = [];
  for (let i = 0; i + 2 < stream.length; i++) {
    if (stream[i] === 0 && stream[i + 1] === 0 && stream[i + 2] === 1) {
      starts.push(i + 3);
      i += 2;
    }
  }
  return starts.map((start, k) => {
    let end = k + 1 < starts.length ? starts[k + 1] - 3 : stream.length;
    // a four-byte start code leaves one extra zero before the next unit
    while (end > start && stream[end - 1] === 0) end--;
    return stream.subarray(start, end);
  });
}

const nal_type = (unit: Uint8Array) => (unit[0] >> 1) & 0x3f;

interface SpsInfo {
  /** profile_tier_level: 12 bytes, copied into hvcC as they are */
  profile: Uint8Array;
  chromaFormat: number;
  bitDepthLuma: number;
  bitDepthChroma: number;
  /** Picture size after the conformance window crop */
  width: number;
  height: number;
}

/** Reads what hvcC and ispe need from a sequence parameter set. */
function read_sps(unit: Uint8Array): SpsInfo {
  const rbsp = remove_emulation_prevention(unit.subarray(2));
  const max_sub_layers = ((rbsp[0] >> 1) & 0x07) + 1;
  if (max_sub_layers !== 1)
    throw new Error(
      "The HEVC stream has temporal sub-layers. Encode a single still picture instead.",
    );
  const profile = rbsp.slice(1, 13);
  const bits = new BitReader(rbsp, 13 * 8);
  bits.ue(); // sps_seq_parameter_set_id
  const chroma_format = bits.ue();
  if (chroma_format === 3) bits.bit(); // separate_colour_plane_flag
  let width = bits.ue();
  let height = bits.ue();
  if (bits.bit()) {
    // the conformance window is counted in chroma samples
    const step_x = chroma_format === 1 || chroma_format === 2 ? 2 : 1;
    const step_y = chroma_format === 1 ? 2 : 1;
    const left = bits.ue();
    const right = bits.ue();
    const top = bits.ue();
    const bottom = bits.ue();
    width -= (left + right) * step_x;
    height -= (top + bottom) * step_y;
  }
  return {
    profile,
    chromaFormat: chroma_format,
    bitDepthLuma: bits.ue() + 8,
    bitDepthChroma: bits.ue() + 8,
    width,
    height,
  };
}

function hvcc_body(
  info: SpsInfo,
  vps: Uint8Array[],
  sps: Uint8Array[],
  pps: Uint8Array[],
): Uint8Array[] {
  const array = (type: number, units: Uint8Array[]) => [
    // array_completeness = 1: every parameter set is here, none in the picture
    u8(0x80 | type),
    u16(units.length),
    ...units.flatMap((unit) => [u16(unit.length), unit]),
  ];
  return [
    u8(1), // configurationVersion
    info.profile, // profile space, tier, profile, compatibility, constraints, level
    u16(0xf000), // min_spatial_segmentation_idc = 0
    u8(0xfc), // parallelismType = 0 (unknown)
    u8(0xfc | info.chromaFormat),
    u8(0xf8 | (info.bitDepthLuma - 8)),
    u8(0xf8 | (info.bitDepthChroma - 8)),
    u16(0), // avgFrameRate
    // constantFrameRate 0, one temporal layer, temporal id nested, 4-byte lengths
    u8((1 << 3) | (1 << 2) | 3),
    u8(3), // numOfArrays
    ...array(NAL_VPS, vps),
    ...array(NAL_SPS, sps),
    ...array(NAL_PPS, pps),
  ];
}

/** Drops the 0x03 bytes that encoders insert after two zero bytes. */
function remove_emulation_prevention(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let zeros = 0;
  for (const byte of data) {
    if (zeros >= 2 && byte === 3) {
      zeros = 0;
      continue;
    }
    zeros = byte === 0 ? zeros + 1 : 0;
    out.push(byte);
  }
  return Uint8Array.from(out);
}

class BitReader {
  constructor(
    private data: Uint8Array,
    private position = 0,
  ) {}

  bit(): number {
    const byte = this.data[this.position >> 3];
    if (byte === undefined)
      throw new Error("The HEVC sequence parameter set ended too early.");
    const value = (byte >> (7 - (this.position & 7))) & 1;
    this.position++;
    return value;
  }

  /** An unsigned Exp-Golomb number */
  ue(): number {
    let zeros = 0;
    while (this.bit() === 0) zeros++;
    let value = 1;
    for (let i = 0; i < zeros; i++) value = value * 2 + this.bit();
    return value - 1;
  }
}

// ── boxes ────────────────────────────────────────────────────────────────────

type Part = Uint8Array;

function box(type: string, parts: Part[]): Uint8Array {
  const body = concat(parts);
  return concat([u32(body.length + 8), ascii(type), body]);
}

function full_box(
  type: string,
  version: number,
  flags: number,
  parts: Part[],
): Uint8Array {
  return box(type, [u32((version << 24) | flags), ...parts]);
}

function concat(parts: Part[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const u8 = (value: number) => Uint8Array.of(value);
const u16 = (value: number) => Uint8Array.of(value >> 8, value & 0xff);
const u32 = (value: number) =>
  Uint8Array.of(
    value >>> 24,
    (value >> 16) & 0xff,
    (value >> 8) & 0xff,
    value & 0xff,
  );
const ascii = (text: string) => new TextEncoder().encode(text);
