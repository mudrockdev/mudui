// An effect that depends on `count` only through a bare `count;` read
let count = $state(0);
let runs = 0;

export const increment = () => count++;
export const effectRuns = () => runs;

export function trackCount(): () => void {
  return $effect.root(() => {
    $effect(() => {
      count;
      runs++;
    });
  });
}
