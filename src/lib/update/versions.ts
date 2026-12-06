/**
 * Version numbers: reading them out of release tags, comparing them, and
 * deciding which updates count as major.
 */

const SEMVER =
  /(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * The version number in a release tag or name: `v1.2.3`, `my-app@1.2.3` and
 * `my-app-v1.2.3` all give `1.2.3`. `undefined` when there is none.
 */
export function versionFromTag(tag: string): string | undefined {
  return SEMVER.exec(tag.trim())?.[0];
}

/** Whether `version` is a pre-release, such as `2.0.0-beta.1` */
export function isPrerelease(version: string): boolean {
  return !!SEMVER.exec(version)?.[4];
}

/** Whether `candidate` is newer than `current` */
export function isNewer(candidate: string, current: string): boolean {
  return Bun.semver.order(candidate, current) > 0;
}

/**
 * Whether going from `current` to `next` is a major update: one that may
 * change how the app works. As in npm's `^` ranges, that's a change of the
 * first number (1.4.2 to 2.0.0), or, before 1.0, of the second (0.3.1 to 0.4.0).
 */
export function isMajorUpdate(current: string, next: string): boolean {
  if (!isNewer(next, current)) return false;
  return !Bun.semver.satisfies(
    next.replace(/-.*$/, ""),
    `^${current.replace(/-.*$/, "")}`,
  );
}
