# Changelog

Player-facing notes, newest first. The version is `settings/record.json` `release`: fixes bump the patch, player-visible features the minor.

## 3.8.0 (2027-01-02)

- **Added:** *HP type* (Bar, General): Horizontal, as always, or Vertical: a tall bar beside the hero, with status effects on its outer side and name, level and HP number above the head. *Bar side* puts it on the left or right. Vertical has its own sliders for length, thickness, gap, position, status effect size, name and HP number; the horizontal ones keep their values. Name, level and HP number grow with the bar when a hero comes close, at most to twice their size, with the ultimate between name and number. Enemy and ally apart, window edition only (slots 292-315, record v26). See [ticket 55](issues/55-hp-type-horizontal-or-vertical.md).
- **Added:** *Status effect layout* (Bar, Size and position; slots 344-345, record v33) for vertical bars, enemy and ally apart. *One line* (default) runs along the bar and shrinks its icons only when they do not fit the bar length. *2 x 2* puts two icons side by side and keeps them larger. The icons stand as close together as in the game, and effects the game hides take no room.
- **Added:** *Stamina tilt* (Indicators, Stamina; slots 342-343, record v32) turns the dash charges, on both HP types.
- **Added:** *Label size* and *Label tilt* (Indicators, Labels; slots 332-333, record v30) for CRITICAL, ASSASSINATE and UNKILLABLE, on both HP types. *Name tilt* and *HP text tilt* are one setting for both HP types: a tilt set for a horizontal bar now also shows on a vertical one.
- **Added:** colors and line opacity per camp size (small, medium, large) and per building type (guardian, walker, base guardian, shrine; enemy and ally apart), each behind *Own colors* on the Units page, and *Neutral color mode* with middle and low colors (slots 234-291, record v25). The patron is not included: it has no floating health bar. See [ticket 54](issues/54-colors-per-unit-type.md).
- **Added:** *Whole HP horizontal position* and *Whole HP vertical position* (Bar, Size and position; slots 226-229, record v24) move a hero's whole HP. Parts pushed past the HP canvas are cut, except in the separate window edition (DX11 and Vulkan). Camps and objectives have the same two settings on the Units page (slots 230-233). See [ticket 53](issues/53-canvas-window-and-whole-hp-position.md).
- Fixed: *Your health bar color* set to Team now uses your own Amber and Sapphire colors instead of always the default ones.
- Fixed: turning on the custom stamina color showed a low bar in its normal color for up to 0.2 seconds.
- Fixed: the health lines and the ends of a wide or tall health bar are sharp instead of blurred.
- Fixed: OLD bars are as wide as V1 bars, so the first box no longer starts under the ultimate icon, and the level and ultimate icons sit at the middle of the boxes for any number of rows.
- Fixed: a custom HP number spot on an objective or camp no longer drops the number when it leaves the game's small unit box.
- Fixed: a tilted name or HP percent row with a large offset now stops at the edge instead of leaving the HP canvas.
- Fixed: a new health bar no longer shows the game's own style for a moment before your settings apply.
- Fixed: when another window changed the same preset or setting, saving stopped with CONFLICT and *REPLACE ALL* did not help. Confirming it now saves your version; the replaced save becomes the backup.
- Fixed: if the newest save cannot be read, the menu now says that it restored the one before it.
- Fixed: a save that did not load at first now loads by itself once the save page answers.
- Fixed: a hero change no longer applies that hero's preset while you are typing in a menu field; it waits until you leave the field.
- Fixed: top bar pickup timers no longer stay up after they end, or show the previous player's timer for more than about a second.
- Fixed: health bar timers keep working after the computer clock is set back.
- Dragging a slider and searching the settings do less work in the game, and changing a setting sends only what differs from the defaults to the health bars.
- Fixed: after the computer clock was set back, new health bars kept the game's look, and reused bars their old colors, for as long as the clock had moved.
- Fixed: with HP Colors open in two places, a save whose answer got lost could bring an old value back over a newer change.
- The PRESETS, NEW and COLORBLIND pages can be opened again (empty in beta 18 and 19 once the HP type or bar style had changed).
- A bar that is switched off does no work at all, and bars drawn small cost the graphics card less in the window edition.
- Rebuilt for Deadlock 6969. The QOLLOCK edition needs QOLLOCK 4.2.1: install its `QOLLOCK.vpk` as `pak03_dir.vpk`.
- **Removed:** HP Colors v2 saves are no longer brought over. Pasting a v2 code (HPCR2 or HPCRP1) shows "This is an HP Colors v2 code; v3 cannot read it." Codes from the web preset builder are v2 codes, so they no longer import.

## 3.7.4 (2026-12-23)

- Rebuilt for Deadlock 6942; the Escape menu keeps the holiday snowfall.
- QOLLOCK edition works with the QOLLOCK 4.1.1 22 December hotfix.
- Fixed: the ShowRank edition builds against ShowRank Barebones 1.1.0 again.
- Includes 3.7.3, which was never published.

## 3.7.2 (2026-11-30)

- Rebuilt for Deadlock 6889. QOLLOCK edition works with QOLLOCK 4.1.1.
- Fixed (QOLLOCK): no more stuck "0/m" souls-per-minute labels on the top bar.
- Fixed: turning off QOLLOCK's Colored Healthbar no longer leaves your health bar with the wrong background.

## 3.7.1 (2026-11-27)

- Rebuilt for Deadlock 6871, keeping the new rejuvenator timer labels and the Low Health tag.
- QOLLOCK edition works with QOLLOCK 4.1.0; closing the menu lets QOLLOCK's Customize editor close first.
- Fixed: turning off QOLLOCK's Colored Healthbar no longer removes your own HUD bar color.

## 3.7.0 (2026-11-13)

- **Added:** HP number format: number, number / percent (200 / 10%) or percent, per side.
- **Added:** size sliders (100 to 250%) for eight stacking status effects above hero bars.
- Resetting a setting also removes its ability condition; UNDO brings both back.
- Less work for every health bar and in the menu.

## 3.6.0 (2026-11-02)

- **Added:** kill bounty pill on enemy hero bars, and a deferred damage color (Shiv's Bloodletting, Nurse Harrow's Vapors).
- **Added:** a "!" beside HP COLORS in the Escape menu when a newer version is out.
- Edits made while a custom preset is applied are saved into it. A preset you apply yourself now stays.
- Settings that do nothing are greyed out. Pickup offsets move the whole status-effect row.
- Pickup size and spacing apply to the top bar only.

## 3.5.0 (2026-10-29)

- **Added:** HP number options for neutral camps and objectives.
- Customized neutral camps and objectives only change color and keep the game's layout.
- The COLORBLIND choice is saved. **Removed:** Customize NPC bars.

## 3.4.0 (2026-10-29)

- **Added:** COLORBLIND tab (protanopia, deuteranopia, tritanopia).
- Settings that need another switch are greyed out, with a tooltip saying which. FEEDBACK moved under the preview.
- Sharper ultimate badge; tooltips open above the row.
- Fixed: neutral damage flash color and half-empty OLD bars on neutral camps and objectives (thanks panicpulsenow).

## 3.3.2 (2026-10-25)

- **Added:** FEEDBACK button that copies the author's Discord name.
- Fixed: the old shield bar no longer hides the heal and damage numbers (thanks Commun4).

## 3.3.1 (2026-10-22)

- Fixed (QOLLOCK): *Your shield bar: Separate (old)* now works.

## 3.3.0 (2026-10-22)

- **Added:** names can take their team's Amber or Sapphire color.

## 3.2.2 (2026-10-21)

- Fixed: Nurse Harrow has her portrait and ability icons in the pickers.

## 3.2.1 (2026-10-21)

- **Added:** NEW tab; team colors; low-stamina color; ally dash charge settings; the old separate shield bar.
- Level, ultimate, pickup and rejuvenator settings moved to a new ICONS tab.
- Fixed (QOLLOCK): hero-name titled bars show ultimate progress and pickup rings.

## 3.1.1 (2026-10-18)

- **Added:** update notice with a DOWNLOAD button.
- Fixed: codes pasted from chat or into the other box import; the preview no longer fails after importing enemy stamina color.

## 3.0.0 (2026-10-17)

- First v3 release: the Escape menu editor with search and live preview, presets per hero, ability conditions, and saves that survive restarts.
