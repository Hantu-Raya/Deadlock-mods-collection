# D3D11 driver benchmark (native, DXVK builds and settings)

`bench.js` compares Direct3D 11 implementations for Deadlock in `dl_hideout`, started with no map, or in a demo replay. Judge on the
replay: the hideout runs at 600 FPS and gave the opposite answer. Needs Node, PresentMon 2.6
(`PRESENTMON`, default `E:/tools/presentmon/`), and `dead.bat` on the Desktop (`DEADLOCK_LAUNCHER`). It launches the game with
`-insecure`. Ask the user before a set, and never repeat an arm that is already measured.

```text
node bench.js arms                                  list the arms in arms.json
node bench.js run --arms native,deadlock --rounds 3 --plan     show order and duration, start nothing
node bench.js run --arms native,deadlock --rounds 3 --tag name
node bench.js report <run folder>                   rebuild REPORT.md from saved runs
node bench.js clear                                 only clear the shader caches
node bench.js restore                               put the installed DLLs back after a crash
```

Options: `--warm`, `--secs`, `--off-secs` (second window with `r_low_latency 0`), `--prime-secs`, `--cache <folder>` (reuse primed
caches), `--demo <name>:<tick>` (play a replay from that tick, for example `replays/155605424:100000`), `--windowed --res 640x360`,
`--cmd "<console command>"`. Use a separate `--cache` folder per scene. A rebuilt DXVK discards an older build's cache, so delete its
primed cache after a rebuild. Runs go to `DXVK_BENCH_RUNS` (default `E:/dxvk-deadlock/runs`).

## What a run does

Hold the installed `d3d11.dll`, `dxgi.dll`, `dxvk.conf` and every `video.txt`; copy the arm's files in; clear the AMD, Direct3D, DXVK
and Deadlock shader caches; start the game; wait for the hideout; warm up; record with PresentMon; quit. At the end the held files
return, checked by SHA-256. It refuses to start while Deadlock runs and only closes the game it started.

An arm's first run is its **cold run**: it starts with empty caches and its leftovers become the arm's primed cache. Measured runs
clear everything and load that cache. `cacheFrom` shares a cache between arms with the same shaders.

## Reading the report

- **PC latency** (`MsPCLatency`): PresentMon's estimate from the game's simulation-start marker to the screen. The game emits the
  marker under every DLL, but PresentMon matches it to frames, and about 2% of rows had no matching simulation interval. It is not
  click-to-photon. In windowed runs the desktop compositor adds about 14 ms, so use fullscreen for latency.
- **FPS** counts presents. **1% low, P99.9 and jitter** use the time between displayed frames, because DXVK calls Present at a later
  point of the frame than the native driver does.
- **Change against the first arm**: pairs within a round, mean ± 95% interval. `*` means the interval excludes zero.
- Check `drift` (second half against first half). Large drift means shaders were still compiling or something else used the PC.
- To drop a bad run, add `"excluded": "reason"` to its `run.json` and run `report`. The reason is printed.
- The hideout is CPU-bound on a 5700X + RX 9070: 640x360 gives the same FPS as 1728x1080. It says nothing about GPU-bound fights.

## Results, 2027-01-02 (client 6968, Adrenalin 26.11.1)

**Match replay (155605424 from tick 100000, about 105 FPS), our DXVK against native, seven pairs over three of our builds:** FPS +1.8%
±1.0, PC latency −2.9% ±2.1, its P95 −8.2% ±3.3, jitter −24% ±5, 1% low no difference.

**Hideout:** native 602 FPS / 4.68 ms; our DXVK 570 / 5.80 (three pairs: −5.3% ±2.6 FPS, +23.9% ±3.0 latency). DXVK-ALL 2.6.10 455 / 6.37
(one run). Cause of the gap: DXVK's CS thread finishes each frame about 0.9 ms after the game's Present (2.2 ms in the replay, where the
faster GPU hand-over makes up for it). Polling before sleep and a higher priority save about 0.1 ms in the hideout and 0.4 ms in the
replay (not paired). Larger submissions, PGO and descriptor heaps did not help.
The low-latency fork's sleep costs about 18% FPS. Descriptor heap, Zen 3 flags, LTO and `maxFrameLatency 1` made no clear difference.
DXVK 3.x needs about 3 minutes to reach full FPS after a cache clear; native and DXVK-ALL about 30 s.
Not tested: live play, a GPU-bound scene, a long session, other PCs. Whether Anti-Lag 2 really initialises is unconfirmed.
Evidence: `E:/dxvk-deadlock/notes/` and `runs/`. Source: `E:/dxvk-deadlock/src`, branch `deadlock`, built with `node build-deadlock.js base`.
