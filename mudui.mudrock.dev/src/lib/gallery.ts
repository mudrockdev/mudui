/**
 * Projects shown on the gallery page (`/gallery`).
 *
 * To add a project, add an entry to `gallery` below. A picture is optional;
 * without one, the card shows the `install` command instead. For a picture:
 *
 * - `screen`: a frame captured from the app. Add a scene to
 *   `screens/capture.ts`, run `bun run screens`, then list the new file in
 *   `src/lib/screens.ts`. This looks the sharpest and matches the site colours.
 * - `image`: a screenshot. Put the file in `static/gallery/` and use a path
 *   like `/gallery/my-app.png`.
 */
import { screens, type ScreenData } from "./screens.ts";

export interface GalleryItem {
  /** Project name */
  title: string;
  /** One or two sentences about what it does */
  description: string;
  /** Where to read the code or try it */
  href: string;
  /** A frame captured from the app */
  screen?: ScreenData;
  /** Screenshot path, relative to `static/` (for example `/gallery/my-app.png`) */
  image?: string;
  /** The command that installs it, shown when there's no picture */
  install?: string;
  /** Short labels, such as the components it uses */
  tags?: string[];
}

export const gallery: GalleryItem[] = [
  {
    title: "mudtasks",
    description:
      "A task manager with lists, filtering, an editor, stats and settings. It is the example app in the mudui repository.",
    href: "https://github.com/mudrockdev/mudui/tree/main/examples/taskboard",
    screen: screens.taskboard,
    tags: ["Panel", "Tabs", "TextInput", "Modal", "KeyHints"],
  },
  {
    title: "unisql",
    description: "A terminal UI for SQL databases.",
    href: "https://github.com/mudrockdev/unisql",
    install: "bun i -g unisql",
  },
  {
    title: "otelreader",
    description:
      "A terminal viewer for OpenTelemetry traces. It has a built-in OTLP/HTTP receiver and shows a trace list, a span waterfall and the details of each span as traces arrive.",
    href: "https://github.com/mudrockdev/otelreader",
    install: "bun i -g otelreader",
  },
];
