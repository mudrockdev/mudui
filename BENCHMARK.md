# Benchmarks

`bun run bench` renders a set of scenes in a virtual terminal and reports:

- **Frames**: time for one update plus a full render (mean, p50, p99), the resulting `max fps` (1000 / mean), mount time and bytes written per frame.
- **Where frame time goes**: Svelte's update, layout, paint, diff, and the runtime's own per-frame work.
- **Resize**: frames that follow a size change, with the size swept one cell at a time like a drag. A resize _storm_ resizes every 4 ms through the 60 fps scheduler. It reports how stale frames are, how long the screen stays blank after the clear each resize writes, and whether the final frame matches a fresh render at that size.
- **Scheduler**: the refresh rate an app actually gets at `fps` caps of 30, 60, 120 and uncapped, while state changes every millisecond, with frame spacing and CPU use.
- **Images**: `loadImage` on each file in `tests/fixtures/images` (formats this platform can't decode are listed as such), and a picture viewer that shows the next picture every frame, drawn with half blocks and with the sixel, kitty and iTerm2 protocols (`image/` scenarios, plus `resize/image`). Run only these with `--filter image`.
- **3D**: each step of `ThreeView`'s pipeline on its own (drawing the scene on the CPU and on the GPU at the sizes a view uses, FSR 1 on the CPU and on the GPU, FSR 3 with and without its frame generation, bilinear upscaling, mudui's frame generation), and a `ThreeView` running as fast as it can in an app, with different render scales, upscalers and frame generation, on the GPU and on the CPU. Run only these with `--filter three`.

Use `--quick` for shorter runs and `--filter <name>` to pick scenarios. To track regressions, save a run with `--json base.json`, then compare later runs with `--compare base.json`. Terminal emulator speed isn't measured; `bytes/frame` is the proxy for it. The scenes are in `bench/scenes`.

## Results

From one machine, on 2026-12-12. Frame times depend on the CPU and GPU, so only compare runs from the same machine:

```text
mudui benchmarks · bun 1.4.5 · AMD Ryzen 7 9700X 8-Core Processor · Intel(R) Arc(tm) B580 Graphics (BMG G21) · linux-x64

Frames (one update + full render; time in ms)

scenario        size    mount   mean    p50    p99   max  max fps  bytes/frame
──────────────  ──────  ─────  ─────  ─────  ─────  ────  ───────  ───────────
counter         80x24   0.377  0.019  0.017  0.034  1.32   53,034           21
dashboard/idle  160x48   3.07  0.195  0.181  0.438  1.08    5,132            0
dashboard       160x48   2.18  0.379  0.362  0.653  1.74    2,639          841
typing          80x24   0.259  0.041  0.038  0.073  1.49   24,502           38
log/10k         120x40   1.67  0.145  0.139  0.256  1.43    6,911         2.0K
list/1k         120x40   10.8   2.24   2.07   5.09  7.35      446         1.7K
grid/full       200x60   5.28   4.42   4.16   10.5  19.7      226        53.6K
image/blocks    120x40   1.18  0.868  0.807   1.57  4.94    1,152        69.1K
image/sixel     120x40   35.3   32.1   31.8   38.7  38.7       31       645.5K
image/kitty     120x40  0.843  0.843  0.807   2.45  2.90    1,186        91.5K
image/iterm     120x40   3.17   2.37   2.32   4.00  4.25      421       114.7K

Where frame time goes (mean ms, share of frame)

scenario            svelte      layout       paint        diff     runtime
──────────────  ──────────  ──────────  ──────────  ──────────  ──────────
counter         0.001   3%  0.003  14%  0.005  26%  0.009  49%  0.001   7%
dashboard/idle  0.000   0%  0.056  29%  0.084  43%  0.034  18%  0.020  10%
dashboard       0.056  15%  0.099  26%  0.103  27%  0.041  11%  0.080  21%
log/10k         0.037  25%  0.028  19%  0.038  26%  0.040  27%  0.003   2%
list/1k         0.013   1%   1.86  83%  0.189   8%  0.051   2%  0.124   6%
grid/full       0.993  22%   2.73  60%  0.222   5%  0.570  13%  0.000   0%
image/blocks    0.002   0%  0.006   1%  0.358  41%  0.495  57%  0.008   1%

Resize (one size change + full render, sweeping the size like a drag; time in ms)

scenario          size            mean    p50    p99    max  max fps  bytes/frame  passes
────────────────  ─────────────  ─────  ─────  ─────  ─────  ───────  ───────────  ──────
resize/counter    40x12–80x24    0.015  0.015  0.028  0.377   65,305         1.3K     1.0
resize/dashboard  120x36–160x48  0.500  0.488  0.714   2.59    2,000         8.4K     2.0
resize/log        80x28–120x40   0.122  0.088  0.259   2.37    8,166         4.7K     1.3
resize/list       80x28–120x40    1.63   1.52   3.17   4.53      614         4.3K     1.0
resize/grid       160x48–200x60  0.819  0.714   1.75   2.80    1,221        44.0K     1.2
resize/image      80x28–120x40   0.874  0.883   1.45   3.57    1,144        45.0K     1.0

Image decoding (loadImage from bytes in memory to RGBA pixels; time in ms)

file              file size  pixels                mean    p50   p99   max  megapixels/s
────────────────  ─────────  ───────────────────  ─────  ─────  ────  ────  ────────────
sample.avif            4.6K  no decoder on linux
sample.bmp           288.1K  384x256              0.974  0.886  1.70  2.32         100.9
sample.gif            23.7K  384x256               1.00  0.951  1.74  2.30          98.3
sample.heic            7.5K  no decoder on linux
sample.jpg            15.5K  384x256              0.908  0.861  1.67  1.91         108.3
sample.png            40.3K  384x256              0.960  0.906  1.71  5.06         102.4
sample.tiff           36.5K  no decoder on linux
sample.webp            9.4K  384x256               1.21   1.15  1.95  2.11          81.1
transparent.png       41.6K  384x256              0.980  0.919  1.78  4.93         100.3
transparent.webp      11.4K  384x256               1.62   1.55  2.38  2.52          60.7

3D pipeline (each step on its own; time in ms)

step                                                        size                mean    p50    p99   max  max fps  megapixels/s
──────────────────────────────────────────────────────────  ─────────────────  ─────  ─────  ─────  ────  ───────  ────────────
render on the CPU (half blocks)                             120x78              1.19   1.08   2.69  3.23      841           7.9
render on the CPU (scale 0.5)                               320x200             2.65   2.59   3.72  3.80      378          24.2
render on the CPU (scale 0.75)                              480x300             4.33   4.28   5.54  5.59      231          33.3
render on the CPU (full size)                               640x400             6.45   6.38   7.72  7.72      155          39.7
render on the GPU (half blocks)                             120x78             0.127  0.113  0.449  2.94    7,862          73.6
render on the GPU (scale 0.5)                               320x200            0.230  0.210  0.575  2.58    4,349         278.3
render on the GPU (full size)                               640x400            0.581  0.548   1.07  1.14    1,722         440.9
FSR 1 upscale on the CPU                                    320x200 → 640x400   28.1   28.2   36.5  36.5       36           9.1
FSR 1 upscale on the CPU                                    480x300 → 640x400   29.2   29.6   34.9  34.9       34           8.8
FSR 1 upscale on the GPU                                    320x200 → 640x400  0.283  0.251   1.00  1.88    3,539         906.1
FSR 1 upscale on the GPU                                    480x300 → 640x400  0.308  0.278   1.04  1.27    3,242         829.9
bilinear upscale                                            320x200 → 640x400   3.90   3.19   10.2  26.7      257          65.7
render on the GPU + FSR 3 upscale                           320x200 → 640x400  0.600  0.531   2.15  2.60    1,667         426.8
render on the GPU + FSR 3 upscale + FSR 3 frame generation  320x200 → 640x400   1.83   1.64   4.26  4.59      548         140.2
render on the GPU + FSR 3 frame generation                  640x400             1.75   1.55   4.46  8.03      571         146.1
frame generation (one frame between two)                    320x200             4.24   4.09   7.10  7.26      236          15.1
frame generation (one frame between two)                    640x400             17.2   16.7   20.3  20.3       58          14.9

3D in an app (ThreeView in a 120x40 terminal, no frame cap; drawn and upscaled on Intel(R) Arc(tm) B580 Graphics (BMG G21) unless a row says CPU)

view                                        ran                   rendered at  shown at  frames/s  renders/s    render  cpu  bytes/frame
──────────────────────────────────────────  ────────────────────  ───────────  ────────  ────────  ─────────  ────────  ───  ───────────
half blocks                                 —                     120x78       120x78       461.0      460.5  0.274 ms  32%         9.1K
sixel, scale 0.5 + FSR, frame generation    FSR 3 + FSR 3 frames  314x204      628x408       27.0       13.5  0.587 ms  97%       651.4K
kitty                                       —                     628x408      628x408      238.4      238.4   1.22 ms  55%        83.1K
kitty, scale 0.5 + FSR                      FSR 3                 314x204      628x408      224.3      224.3  0.274 ms  62%       165.0K
kitty, scale 0.5 + FSR 1                    FSR 1                 314x204      628x408      142.9      142.9  0.327 ms  40%       133.3K
kitty, on the CPU                           —                     628x408      628x408      101.2      101.2   6.71 ms  94%        80.7K
kitty, scale 0.5 + FSR, on the CPU          FSR 1                 314x204      628x408       30.2       30.2   2.76 ms  99%       126.2K
kitty, scale 0.5 + bilinear                 bilinear              314x204      628x408      145.4      145.4  0.502 ms  84%        96.6K
kitty, frame generation                     FSR 3 frames          628x408      628x408      219.5      109.5  0.414 ms  56%        85.7K
kitty, scale 0.5 + FSR, frame generation    FSR 3 + FSR 3 frames  314x204      628x408      198.9       99.4  0.392 ms  61%       173.6K
kitty, scale 0.5 + FSR 1, frame generation  FSR 1 + mudui frames  314x204      628x408      110.6       55.3  0.393 ms  57%       133.3K

frames/s: frames written to the terminal, generated ones included. renders/s: frames the renderer drew. ran: what upscaled and generated frames ("FSR" is FSR 3 where it can run).

Resize storm (resize every 4ms through the 60fps scheduler, like dragging a window)

scene      sizes          events/s  frames/s  staleness p50      p99  blank p50      max  blank %  cpu  bytes/frame  settled
─────────  ─────────────  ────────  ────────  ─────────────  ───────  ─────────  ───────  ───────  ───  ───────────  ───────
dashboard  120x36–160x48       235      59.0        16.9 ms  17.8 ms    16.4 ms  17.4 ms      96%   9%         8.7K  ok
list       80x28–120x40        204      51.0        19.4 ms  21.2 ms    19.2 ms  21.3 ms      98%  24%         4.3K  ok
grid       160x48–200x60       226      56.5        17.6 ms  18.8 ms    16.7 ms  18.2 ms      94%  14%        43.8K  ok

staleness: oldest unrendered resize → frame. blank: the clear a resize writes → next frame.

Scheduler (dashboard 160x48, state changes every 1ms)

fps cap  achieved fps  frame interval p50      p99      max  cpu  bytes/frame
───────  ────────────  ──────────────────  ───────  ───────  ───  ───────────
     30          30.2             33.7 ms  33.9 ms  33.9 ms  21%         1.6K
     60          60.3             16.7 ms  17.0 ms  17.1 ms  20%         1.7K
    120         117.5             8.54 ms  9.04 ms  9.38 ms  21%         1.6K
    max         468.2             2.11 ms  3.26 ms  7.52 ms  33%         1.1K
```
