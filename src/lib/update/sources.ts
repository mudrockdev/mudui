/**
 * Where updates come from. A source lists releases; the updater picks one.
 * mudui has sources for GitHub releases, the npm registry and a JSON file on
 * your own server, and any object with a `releases()` method works too.
 */
import type { Checksum } from "../internal/files.js";
import { parseChecksumList } from "../internal/files.js";
import { isPrerelease, versionFromTag } from "./versions.js";

/** A checksum: `"sha256:<hex>"`, a bare SHA-256 hash, or `{ algorithm, hash }` */
export type ChecksumValue = string | Checksum;

/** One version of the app that a source offers */
export interface Release {
  /** The version number, such as `1.4.0` */
  version: string;
  /**
   * Where to get this machine's executable: a URL, or a function that
   * downloads it and returns the bytes. Leave it out when the source only
   * tells which version is newest, as the npm registry does.
   */
  download?: string | (() => Promise<Uint8Array>);
  /**
   * The download's file name. A name ending in `.zip`, `.tar.gz`, `.tgz` or
   * `.tar` means an archive, which the executable is taken out of.
   */
  fileName?: string;
  /**
   * The download's expected checksum, or a function that finds it (called only
   * when installing). The download is rejected when it doesn't match.
   */
  checksum?: ChecksumValue | (() => Promise<ChecksumValue | undefined>);
  /**
   * For archives: the executable's path inside the archive, or a function
   * that picks it. Default: the only file, or the file named like the app.
   */
  pathInArchive?: string | ((path: string) => boolean);
  /** A web page about the release, shown in messages */
  url?: string;
  /** Release notes */
  notes?: string;
  /** A pre-release, such as `2.0.0-beta.1`. Read from the version when left out. */
  prerelease?: boolean;
}

/** What a source gets to know about the app */
export interface SourceContext {
  /** The app's name */
  name: string;
  /** The version that is running */
  currentVersion: string;
  /** This machine, as in mudui's file names: `linux-x64`, `darwin-arm64`, `windows-x64` */
  target: string;
  /**
   * The executable's file name that `mudui build` gives this machine:
   * `<name>-<target>`, with `.exe` on Windows
   */
  executableName: string;
}

/** Lists the releases of an app. The order doesn't matter. */
export interface UpdateSource {
  releases(context: SourceContext): Promise<Release[]>;
}

export interface GithubReleasesOptions {
  /** The repository, as `owner/name` */
  repo: string;
  /**
   * The file name of this machine's executable in a release, or a function
   * that returns it. Default: the name that `mudui build` gives it
   * (`my-app-linux-x64`), which may also be uploaded as `.zip` or `.tar.gz`.
   */
  asset?: string | ((context: SourceContext) => string | string[]);
  /**
   * The release file with the checksums, in the format of `sha256sum`.
   * Default `SHASUMS256.txt`, which `mudui build` writes. `false` for none.
   */
  checksums?: string | false;
  /**
   * A GitHub token, for a higher rate limit than the 60 requests an hour
   * GitHub allows without one. Default: none. Don't build a token into an
   * app you give to others.
   */
  token?: string;
  /** The GitHub API address, for GitHub Enterprise. Default `https://api.github.com`. */
  apiUrl?: string;
}

/**
 * Releases from a GitHub repository. Each release's tag is its version
 * (`v1.2.3`, `1.2.3` or `my-app@1.2.3`). Drafts are left out.
 *
 * The defaults fit `mudui build`: upload the executables and `SHASUMS256.txt`
 * from `dist/` to the release.
 */
export function githubReleases(options: GithubReleasesOptions): UpdateSource {
  const api = (options.apiUrl ?? "https://api.github.com").replace(/\/$/, "");
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
  };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;

  return {
    async releases(context) {
      const response = await fetch(
        `${api}/repos/${options.repo}/releases?per_page=30`,
        { headers },
      );
      if (!response.ok) {
        throw new Error(
          `Couldn't list the releases of ${options.repo} on GitHub: ${response.status} ${response.statusText}.`,
        );
      }
      const releases = (await response.json()) as GithubRelease[];

      const wanted =
        typeof options.asset === "function"
          ? [options.asset(context)].flat()
          : options.asset
            ? [options.asset]
            : defaultAssetNames(context.executableName);
      const checksumFile =
        options.checksums === false
          ? undefined
          : (options.checksums ?? "SHASUMS256.txt");

      const result: Release[] = [];
      for (const release of releases) {
        const version = versionFromTag(release.tag_name);
        if (release.draft || !version) continue;
        const asset = wanted
          .map((name) => release.assets.find((asset) => asset.name === name))
          .find(Boolean);
        const sums = release.assets.find(
          (asset) => asset.name === checksumFile,
        );
        result.push({
          version,
          download: asset?.browser_download_url,
          fileName: asset?.name,
          checksum:
            asset && sums
              ? () =>
                  checksumFromList(
                    sums.browser_download_url,
                    asset.name,
                    headers,
                  )
              : undefined,
          url: release.html_url,
          notes: release.body ?? undefined,
          prerelease: release.prerelease || isPrerelease(version),
        });
      }
      return result;
    },
  };
}

interface GithubRelease {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  html_url: string;
  body: string | null;
  assets: Array<{ name: string; browser_download_url: string }>;
}

/** The executable itself, or the executable packed in an archive */
function defaultAssetNames(executableName: string): string[] {
  const base = executableName.replace(/\.exe$/, "");
  return [executableName, `${base}.zip`, `${base}.tar.gz`, `${base}.tgz`];
}

async function checksumFromList(
  url: string,
  fileName: string,
  headers: Record<string, string>,
): Promise<string | undefined> {
  const response = await fetch(url, {
    headers: { ...headers, Accept: "application/octet-stream" },
  });
  if (!response.ok) {
    throw new Error(
      `Couldn't download the checksums from ${url}: ${response.status} ${response.statusText}.`,
    );
  }
  const hash = parseChecksumList(await response.text()).get(fileName);
  return hash && `sha256:${hash}`;
}

export interface NpmRegistryOptions {
  /** The package name. Default: the app's name. */
  package?: string;
  /** The registry. Default `https://registry.npmjs.org`. */
  registry?: string;
}

/**
 * Versions published to npm. It only says which version is newest, so the
 * updater tells people how to update instead of installing it. Use it for
 * apps installed with `bun i -g`.
 */
export function npmRegistry(options: NpmRegistryOptions = {}): UpdateSource {
  const registry = (options.registry ?? "https://registry.npmjs.org").replace(
    /\/$/,
    "",
  );
  return {
    async releases(context) {
      const name = options.package ?? context.name;
      // the short form of the package document is much smaller
      const response = await fetch(`${registry}/${name.replace("/", "%2f")}`, {
        headers: { Accept: "application/vnd.npm.install-v1+json" },
      });
      if (!response.ok) {
        throw new Error(
          `Couldn't get ${name} from the npm registry: ${response.status} ${response.statusText}.`,
        );
      }
      const document = (await response.json()) as {
        versions: Record<string, { deprecated?: string }>;
      };
      return Object.entries(document.versions)
        .filter(([, info]) => !info.deprecated)
        .map(([version]) => ({
          version,
          url: `https://www.npmjs.com/package/${name}/v/${version}`,
        }));
    },
  };
}

/**
 * The format of the JSON file that {@link jsonManifest} reads. It holds one
 * release, or several under `releases`:
 *
 * ```json
 * {
 *   "version": "1.4.0",
 *   "url": "https://example.com/my-app/1.4.0",
 *   "files": {
 *     "linux-x64": { "url": "https://example.com/my-app-linux-x64", "checksum": "sha256:9f86d0…" },
 *     "darwin-arm64": { "url": "https://example.com/my-app-darwin-arm64.zip", "checksum": "sha256:3c2a1b…" }
 *   }
 * }
 * ```
 *
 * The keys of `files` are targets as `mudui build` names them. Relative URLs
 * are resolved against the manifest's own URL.
 */
export interface ManifestRelease {
  version: string;
  url?: string;
  notes?: string;
  prerelease?: boolean;
  files?: Record<string, { url: string; checksum?: string }>;
}

export interface JsonManifestOptions {
  /** The manifest's URL */
  url: string;
  /** Extra request headers, such as for authentication */
  headers?: Record<string, string>;
}

/**
 * Releases from a JSON file on your own server, in the format of
 * {@link ManifestRelease}.
 */
export function jsonManifest(options: JsonManifestOptions): UpdateSource {
  return {
    async releases(context) {
      const response = await fetch(options.url, { headers: options.headers });
      if (!response.ok) {
        throw new Error(
          `Couldn't download the update manifest ${options.url}: ${response.status} ${response.statusText}.`,
        );
      }
      const data = (await response.json()) as
        ManifestRelease | { releases: ManifestRelease[] };
      const releases = "releases" in data ? data.releases : [data];
      return releases.map((release) => {
        const file = release.files?.[context.target];
        const url = file && new URL(file.url, options.url).toString();
        return {
          version: release.version,
          download: url,
          fileName:
            url && decodeURIComponent(new URL(url).pathname.split("/").pop()!),
          checksum: file?.checksum,
          url: release.url,
          notes: release.notes,
          prerelease: release.prerelease ?? isPrerelease(release.version),
        };
      });
    },
  };
}
