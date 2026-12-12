import type { CatalogEntry } from "./types.ts";

export const feedbackComponents: CatalogEntry[] = [
  {
    name: "ProgressBar",
    group: "Feedback",
    description:
      "A bar that fills from `value` towards `max` (1 by default), with an optional `label` before it and a percentage after it with `showPercent`. It takes the free width in its row, or a fixed `width`.",
    demo: "ProgressBar",
    width: 60,
    height: 9,
    tryIt: "Press Enter or click Restart to run the download again.",
  },
  {
    name: "Spinner",
    group: "Feedback",
    description:
      "An animated character that shows something is running, with an optional `label` after it. Pick the animation with `type`, or pass your own `frames`; `interval` sets the speed in milliseconds.",
    demo: "Spinner",
    width: 60,
    height: 9,
    tryIt: "Press Enter or click Build again to restart the build.",
  },
  {
    name: "Badge",
    group: "Feedback",
    description:
      "A short label on a coloured background, for statuses and counts. Set the background with `color` and the text with `textColor`.",
    demo: "Badge",
    width: 60,
    height: 9,
    tryIt:
      "Tab to a Redeploy button and press Enter, or click it, to watch the badge change.",
  },
  {
    name: "Toaster",
    group: "Feedback",
    description:
      "Shows the notifications you send with `useToast()`, stacked in a corner of the screen. Place one `Toaster` directly inside your root `<box>`, or `useToast()` shows nothing. Toasts close after 3 seconds unless you pass a different `duration`, and a click dismisses them.",
    demo: "Toaster",
    width: 72,
    height: 14,
    tryIt:
      "Tab between the buttons and press Enter, or click them, to show toasts.",
  },
];
