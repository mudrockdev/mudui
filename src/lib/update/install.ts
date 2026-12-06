/**
 * Replaces the running executable with a new version.
 *
 * The new file is written next to the old one and renamed over it, so the
 * swap is all or nothing: if anything fails, the old version stays. A running
 * program keeps its old file open, so the new version runs from the next start.
 *
 * Windows doesn't let a running executable be replaced, but it does let it be
 * renamed. So there the old file is renamed to `<name>.old-<time>` first, and
 * those leftovers are deleted on a later start by {@link removeOldExecutables}.
 */
import { chmod, readdir, realpath, rename, rm, stat } from "fs/promises";
import { basename, dirname, join } from "path";

const isWindows = process.platform === "win32";

/** Writes `bytes` as the new executable at `path` */
export async function replaceExecutable(
  path: string,
  bytes: Uint8Array,
): Promise<void> {
  // An executable started through a symbolic link is replaced where it really is
  const target = await realpath(path);
  const mode = (await stat(target)).mode & 0o777;
  const temporary = join(
    dirname(target),
    `.${basename(target)}.update-${process.pid}`,
  );

  try {
    await Bun.write(temporary, bytes);
    await chmod(temporary, mode | 0o755);

    if (!isWindows) {
      await rename(temporary, target);
      return;
    }

    const old = `${target}.old-${Date.now()}`;
    await rename(target, old);
    try {
      await rename(temporary, target);
    } catch (error) {
      await rename(old, target); // put the old version back
      throw error;
    }
  } catch (error) {
    await rm(temporary, { force: true });
    throw explain(error as NodeJS.ErrnoException, target);
  }
}

function explain(error: NodeJS.ErrnoException, target: string): Error {
  if (error.code === "EACCES" || error.code === "EPERM") {
    return new Error(
      `Can't replace ${target}: no permission to write there. ` +
        (isWindows
          ? "Run the update as an administrator, "
          : "Run the update with sudo, ") +
        "or install the app in a folder you own.",
    );
  }
  if (error.code === "EBUSY" || error.code === "ETXTBSY") {
    return new Error(
      `Can't replace ${target} because it is in use. Close other copies of the app and try again.`,
    );
  }
  return error;
}

/**
 * Deletes the `.old-<time>` files that updates on Windows leave next to the
 * executable. Files that are still in use stay until a later start.
 */
export async function removeOldExecutables(path: string): Promise<void> {
  if (!isWindows) return;
  try {
    const target = await realpath(path);
    const prefix = `${basename(target)}.old-`;
    for (const file of await readdir(dirname(target))) {
      if (file.startsWith(prefix)) {
        await rm(join(dirname(target), file), { force: true }).catch(() => {});
      }
    }
  } catch {
    // nothing to clean up, or no permission to look: neither matters
  }
}
