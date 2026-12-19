// An effect that depends on `count` only through a bare `count;` read
let count = $state(0);
let runs = 0;

export const increment = () => count++;
export const effectRuns = () => runs;

export function trackCount(): () => void {
  return $effect.root(() => {
    $effect(() => {
      // eslint-disable-next-line @typescript-eslint/no-unused-expressions -- a bare read is what this fixture tests
      count;
      runs++;
    });
  });
}
