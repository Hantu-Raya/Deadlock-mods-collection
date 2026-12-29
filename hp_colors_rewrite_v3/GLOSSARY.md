# HP Colors v3: glossary

One name per thing, for healthbar settings, preset routing and local saves.

## Settings and records

**Setting**: A named customization choice, such as bar width or health-text color. A side-aware setting has an enemy value and an ally value.

**Side**: The enemy or ally relation used for a setting's value, not an absolute Amber/Sapphire team.

**Team**: The absolute Amber (`team1`) or Sapphire (`team2`) team of a bar, read from its carrier classes. Team colors are editable shared settings; an unknown team falls back to the non-team color.
_Avoid_: Side, relation.

**Shared**: A setting value common to both sides.

**Setting cell**: One setting's value on one side, or its single shared value.

**Slot**: The stable number of a setting cell in a record. An **ability slot** instead means one of the local hero's four signature abilities; it is not a setting slot.

**Record**: The versioned form of settings or a bundle, used for saving or sharing.

**Record version**: How a record's values, omissions and upgrades are read. It is not the mod's release version or the store page's protocol version.

**Sparse record**: A record that leaves out values its record version implies.

**Bundle**: Active authored settings and rules together with the preset library and bundle metadata, including hero routing and the active source.
_Avoid_: Preset, settings-only code.

**Preset**: A named, reusable set of authored settings and rules with a stable identity. A preset is not the whole bundle.

**Built-in default**: The shipped default preset. It is not a user preset and not the chosen hero default.
_Avoid_: Base, frozen baseline.

**Active settings**: The selected or edited authored settings, whether or not they still equal their source preset.

**Authored settings**: The values the player edits, saves and shares, before ability conditions are evaluated.

**Effective settings**: The values the mod shows after matching ability rules override authored values.

**Bundle metadata**: Bundle information other than active settings, active rules and the preset list, such as routing choices or preset-name overrides.

## Heroes and conditions

**Local player**: The player whose own HUD supplies hero identity and signature tiers, not the enemy whose bar is drawn.

**Hero map**: The explicit association from known heroes to presets.
_Avoid_: Per-preset scope mode.

**Hero default**: The optional fallback preset for heroes without a map entry. It can be the built-in default but is not the same thing.

**Source preset**: The preset the active settings last came from (the applied preset). Edits are saved into a custom source preset; the built-in default never changes.

**Selected preset**: The library tile chosen on the Presets page as the target of the toolbar. Selecting never applies; it is separate from the source preset and the hero default.

**Routing**: Automatic choice of the active source from the local hero's map entry or the hero default.

**Condition / rule**: An override of one setting cell: an ability slot, a minimum signature tier and a replacement value. "Condition" is the editor word; "rule" is the data.

**Signature tier**: The local hero's upgrade tier for a signature ability, 0 (not upgraded) to 3. Unavailable is not tier 0.

## Rendering and publication

**Carrier**: A panel that supplies unit kind, relation or presentation facts for a world healthbar.

**Lineage**: The parent/child chain that shows which panels belong to the primary healthbar rather than a duplicate or retired tree.

**Facts**: What is read from a bar: unit identity, presentation and geometry.

**Placement**: Where the settings ask a part of the hero bar to be, before anything holds it back. The plan and the window read the same placement.

**Drawing surface**: What an edition draws on, and so how far a part may go: the stock canvas (default edition) or the shader window (window edition).

**Plan**: The owned styles and classes derived from facts and effective settings.

**Bar part**: One thing a bar shows (bar, name, HP number, level, ultimate, status effects, tags, kill bounty and so on). Each has its own function in the plan.

**Header** and **column** (vertical bar): the header is the text over the head (name, level, HP number, stamina, tags) and stays upright; the column is the bar, the ultimate and the status effects beside it. Both are one group: they hang on the head, grow by the same scale and stay upright, so the distances between their parts never change.

**Apply**: Making the owned panel properties and classes match the plan.

**Lease**: The renderer's temporary ownership of a panel style, class or adopted panel, including the duty to restore it.

**Ledger**: The set of leases and the captured state needed to give them back.

**Release**: Giving back renderer ownership and restoring the game's control. A **mod release** is a published package, not this.

**Publisher epoch**: The identity of one configuration publisher instance. It is not a hero-watch lifecycle epoch.

**Revision**: The order of effective-configuration changes within a publisher epoch. It is not a record version.

**Settings message**: What the menu sends to the world bars and the top bar: only the settings that differ from the shipped defaults.

**Relay**: The intermediary through which world bars ask the editor for configuration.

**Whole HP position**: The two sliders that move a hero's bar, name, numbers and icons together.

**Stage**: `#HPColorsV3Stage`, the owned panel holding the stock world root's children.

**Canvas window**: The parts of the logical plane the HP canvas shows, one scale and up to eight regions, chosen from settings and side. Coordinates stay those of the stock 200 x 210 canvas.

**Region**: A rectangle of the HP canvas that the window shader draws at its own place on the screen; up to eight per bar.

**Marker**: Small blocks at the bottom of the canvas that tell the window shader the scale and the regions.

**Window edition**: The build with the window shader, for DX11 and Vulkan (`build.js --canvas-window`). The default edition has no shader.

**Status-effect row**: The game's `#StatusEffects` row of effect icons (debuffs and pickups) at the top of a world bar's canvas. The renderer moves the whole row with the bar and pickup offsets; icons keep their native size and place in it.
_Avoid_: Pickup row, buff row.

**Kill bounty**: The souls the local player's solo kill on an enemy hero pays now, the number on the game's kill popup. It is not a team total.

**Update badge**: The "!" beside HP COLORS in the Escape menu while a newer release exists. The **update notice** is the editor's once-per-session dialog for the same check.

## Storage and transfer

**Store page**: The hosted HTTPS page whose local storage holds this PC's save. It is not a server account or cloud save.

**Storage bridge**: The connection between the editor and the store page.

**CAS**: Compare-at-commit: a write is refused if the save changed since it was read.

**Acknowledged baseline**: The last loaded or acknowledged bundle, against which local edits are told apart from remote changes.

**CONFLICT**: A refused save with overlapping local and remote changes. The remote save and the complete local draft are both kept.

**UNAVAILABLE**: Saving does not work now; the draft lasts only this session unless a later save is acknowledged.

**REPLACE ALL**: Confirmed replacement of active settings, rules, metadata and the preset library with a bundle code, with normal save conflict protection.

**IMPORT**: In the bundle box, adding preset copies with new ids, without changing active settings or metadata. Settings-code IMPORT instead applies settings and rules; it does not restore a bundle.

**v3 code**: A share code starting with `HPC3.`.

**v2 code**: A code from HP Colors v2 (`HPCR2` or `HPCRP1`). v3 refuses it.

## Packages

**Lane**: A source and build boundary: v3, QOLLOCK or ShowRank (`tools/lib/projects.js`).

**Variant**: An alternative pak02 built from the same v3 runtime, not a second pak02 to install beside it.

**QOLLOCK variant**: The build for players who also run QOLLOCK's pak03, which keeps its own HUD and settings.

**ShowRank variant**: The build for players who also run ShowRank Barebones as pak89.
