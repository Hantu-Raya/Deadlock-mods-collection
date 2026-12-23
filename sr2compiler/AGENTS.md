# AGENTS: sr2compiler

## OVERVIEW
`Src2QuickCompiler` (shipped as `New folder.exe`) is a custom C# wrapper around the Valve Source 2 `resourcecompiler.exe`. It addresses the lack of a standalone compiler for Deadlock by leveraging the Dota 2 Workshop Tools environment to process Panorama UI assets (XML, JS, CSS).

## USAGE
The tool is primarily invoked via CLI and requires a valid `pref.json` pointing to a Dota 2 installation.
This checkout contains shipped binaries/config only: keep `New folder.exe`, the
paired `.dll`, `.deps.json`, `.runtimeconfig.json`, PDBs, and `pref.json`
together. Do not expect compiler C# source in this folder.

### CLI Arguments
```powershell
.\sr2compiler\"New folder.exe" "<absolute_path_to_mod_folder>"
```

### Workflow
1. **Target**: Pass the folder containing raw `panorama/` assets.
2. **Execution**: The tool stages files, compiles them, and monitors for completion.
3. **Output**: Resulting compiled files (`.vxml_c`, `.vjs_c`, `.vcss_c`) are moved to a `<mod_folder>_compiled` directory adjacent to the source.

## ARCHITECTURE
The compiler operates by "hijacking" the Dota 2 content/game flow to bypass Deadlock's lack of public SDK tools.

1. **Staging**: Source files are copied from the mod directory to the Dota 2 `content/dota_addons/` workspace.
2. **Compilation**: `resourcecompiler.exe` is spawned with `-f -v -p` flags, targeting the staged files. It generates binary-ready chunks for the Source 2 engine.
3. **Regurgitation**: Once `resourcecompiler` finishes, the tool scrapes the `game/dota_addons/` output folder for the compiled binaries.
4. **Cleanup**: Staged files are removed from the Dota 2 installation to prevent workspace pollution.

## LIMITATIONS
### Console.ReadKey() Bug
The tool contains an unhandled exception when executed in environments where standard input is redirected (e.g., CI/CD pipelines, VS Code Task runner, or wrapper scripts).
- **Cause**: The code calls `Console.ReadKey()` at the end of execution to keep the window open.
- **Effect**: If `stdin` is not an interactive terminal, it throws `InvalidOperationException`.
- **How builds handle it**: they start the compiler through `tools/source2/` (Node builds with `compile`/`buildVpk`, PowerShell builds with `Invoke-Source2Compiler`, which calls `tools/source2/compile.js`). It gets no stdin, so it ends by itself with exit `0xe0434352` (-532462766). That exit counts as success only when the required outputs exist and every summary says `0 failed`.
- **Crash box**: started directly from a normal desktop session, that exception opens a modal "New folder.exe - Application Error" box, and the compiler hangs until OK is clicked. Node turns the box off for the programs it starts.

### One Compile At A Time
The compiler works in `<Dota>/content/dota_addons/<name of the source folder>`. Two runs at once with the same folder name mix up or lose each other's files. `tools/source2/lock.js` makes the second run wait, across every build on the PC. A run you start by hand is not covered.

### Asset Scope
Currently strictly limited to Panorama UI assets. VData and SoundEvent compilation are handled by separate Python scripts or manual workflows.
