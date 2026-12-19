/**
 * File helpers shared by `mudui/build` and `mudui/update`: the cache
 * directory, downloads, checksums and pulling one file out of an archive.
 */
import { homedir } from "os";
import { join } from "path";

/**
 * The directory where `tool` keeps cached files. It may not exist yet:
 *
 * - `$MUDUI_CACHE_DIR/<tool>` when that variable is set
 * - Linux and other Unix systems: `$XDG_CACHE_HOME/<tool>`, or `~/.cache/<tool>`
 * - macOS: `~/Library/Caches/<tool>`
 * - Windows: `%LOCALAPPDATA%\<tool>\cache`
 */
export function cacheDirectory(tool: string): string {
  const env = process.env;
  if (env.MUDUI_CACHE_DIR) return join(env.MUDUI_CACHE_DIR, tool);
  if (process.platform === "win32") {
    const local = env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
    return join(local, tool, "cache");
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Caches", tool);
  }
  return join(env.XDG_CACHE_HOME || join(homedir(), ".cache"), tool);
}

/** Hash algorithms that checksums can use */
export type ChecksumAlgorithm = "sha256" | "sha512" | "sha1" | "blake2b256";

/** A checksum: the algorithm and the expected hash, as hexadecimal */
export interface Checksum {
  algorithm: ChecksumAlgorithm;
  hash: string;
}

/** The hash of `bytes`, as lowercase hexadecimal */
export function hashBytes(
  bytes: Uint8Array,
  algorithm: ChecksumAlgorithm,
): string {
  return new Bun.CryptoHasher(algorithm).update(bytes).digest("hex");
}

/**
 * Reads a checksum written as `"<algorithm>:<hash>"` (`"sha256:9f86d0…"`) or
 * as a bare SHA-256 hash.
 */
export function parseChecksum(value: string | Checksum): Checksum {
  if (typeof value !== "string") {
    return { algorithm: value.algorithm, hash: value.hash.toLowerCase() };
  }
  const match = /^(?:(sha256|sha512|sha1|blake2b256):)?([0-9a-f]+)$/i.exec(
    value.trim(),
  );
  if (!match) {
    throw new Error(
      `"${value}" is not a checksum. Write it as "sha256:<hex>" or as a bare SHA-256 hash.`,
    );
  }
  const algorithm = (match[1]?.toLowerCase() ?? "sha256") as ChecksumAlgorithm;
  return { algorithm, hash: match[2]!.toLowerCase() };
}

/** Throws if `bytes` doesn't match `expected`. `what` names the file in the error. */
export function verifyChecksum(
  bytes: Uint8Array,
  expected: string | Checksum,
  what: string,
): void {
  const { algorithm, hash } = parseChecksum(expected);
  const actual = hashBytes(bytes, algorithm);
  if (actual !== hash) {
    throw new Error(
      `The ${algorithm} checksum of ${what} is wrong: expected ${hash}, got ${actual}. ` +
        `The download may be damaged or tampered with, so it was not used.`,
    );
  }
}

/**
 * Reads a checksum list in the format of `sha256sum` and Bun's own
 * `SHASUMS256.txt`: one `<hash>  <file name>` per line. Returns hashes by file name.
 */
export function parseChecksumList(text: string): Map<string, string> {
  const hashes = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    // the "*" marks binary mode in sha256sum's output
    const match = /^([0-9a-f]+)\s+\*?(.+?)\s*$/i.exec(line);
    if (match) hashes.set(match[2]!, match[1]!.toLowerCase());
  }
  return hashes;
}

/** Writes a checksum list in the format that {@link parseChecksumList} reads */
export function formatChecksumList(hashes: Map<string, string>): string {
  return [...hashes]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, hash]) => `${hash}  ${name}\n`)
    .join("");
}

export interface DownloadOptions {
  headers?: Record<string, string>;
  /** Called as data arrives. `total` is `undefined` when the server doesn't say. */
  onProgress?: (received: number, total: number | undefined) => void;
}

/** Downloads `url` into memory, following redirects. Throws with the HTTP status on failure. */
export async function download(
  url: string,
  options: DownloadOptions = {},
): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetch(url, { headers: options.headers });
  } catch (error) {
    throw new Error(
      `Couldn't download ${url}: ${(error as Error).message}. Check the internet connection.`,
      { cause: error },
    );
  }
  if (!response.ok) {
    throw new Error(
      `Couldn't download ${url}: the server answered ${response.status} ${response.statusText}.`,
    );
  }

  const length = Number(response.headers.get("content-length"));
  const total = Number.isFinite(length) && length > 0 ? length : undefined;
  if (!options.onProgress || !response.body) {
    return new Uint8Array(await response.arrayBuffer());
  }

  const chunks: Uint8Array[] = [];
  let received = 0;
  for await (const chunk of response.body) {
    chunks.push(chunk);
    received += chunk.length;
    options.onProgress(received, total);
  }
  return Bun.concatArrayBuffers(chunks, Infinity, true);
}

/** Archive formats that {@link extractFile} reads */
export type ArchiveFormat = "zip" | "tar" | "tar.gz";

/** The archive format of a file, from its name. `undefined` for anything else. */
export function archiveFormat(fileName: string): ArchiveFormat | undefined {
  const name = fileName.toLowerCase();
  if (name.endsWith(".zip")) return "zip";
  if (name.endsWith(".tar.gz") || name.endsWith(".tgz")) return "tar.gz";
  if (name.endsWith(".tar")) return "tar";
  return undefined;
}

/**
 * Takes one file out of a zip, tar or tar.gz archive with `Bun.Archive`,
 * which tells the formats apart by itself. `pick` chooses the file by its
 * path inside the archive (with `/` separators). Throws, listing the files,
 * when `pick` matches none of them or more than one.
 */
export async function extractFile(
  archive: Uint8Array,
  pick: (path: string) => boolean,
): Promise<Uint8Array> {
  const files = await new Bun.Archive(archive).files();

  const matches = [...files].filter(([path]) => pick(path));
  if (matches.length === 0) {
    throw new Error(
      `The archive doesn't have the file that was asked for. It has: ${[...files.keys()].join(", ") || "no files"}.`,
    );
  }
  if (matches.length > 1) {
    throw new Error(
      `The archive has more than one matching file: ${matches.map(([path]) => path).join(", ")}.`,
    );
  }
  return await matches[0]![1].bytes();
}
