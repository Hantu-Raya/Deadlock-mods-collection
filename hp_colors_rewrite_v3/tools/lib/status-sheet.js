'use strict';
// The source of panorama/styles/hp_colors_v3_status.css (generated: edit here, then run tools/generate.js). The sizing
// and column rules are written out; only the size steps are built, one rule per effect and percent.

// Root class letter, effect name, the panel class the stock status effect carries.
const EFFECTS = [
  ['A', 'Fixation', 'fixated'],
  ['B', 'Malice', 'blood_shard'],
  ['C', 'Screwjab Dagger', 'modifier_viper_debuffdagger'],
  ['D', 'Djinn\'s Mark', 'sand_phantom_passive_victim'],
  ['E', 'Serrated Knives', 'shiv_dagger'],
  ['F', 'Barrage', 'pocket_damage_amp'],
  ['G', 'Pulse Grenade', 'chrono_pulse_grenade'],
  ['H', 'Arctic Beam', 'freezing_buildup'],
];
const PERCENTS = Array.from({ length: 15 }, (_, step) => 110 + step * 10);

const sizeRules = () => EFFECTS.map(([letter, name, panel]) => '/* ' + letter + ': ' + name + ' */\n' +
  PERCENTS.map(percent => '.HPColorsV3Fx' + letter + percent + ' .' + panel + '\n{\n\tui-scale: ' + percent + '%;\n}\n').join('')).join('');

const statusSheet = () => `/* CitadelStatusEffect takes rules only from its own layout (world.css cannot reach it). Root classes
   HPColorsV3Fx<letter><percent> + FxOn size icons; rows then fit the tallest (min 32px). 100% adds no class.
   The Escape menu includes this sheet too: the preview canvas carries the same root classes. */
.WindowRoot.HPColorsV3FxOn #StatusEffects,
.WindowRoot.HPColorsV3FxOn #StatusEffectContainer
{
	height: fit-children;
	min-height: 32px;
}
${sizeRules()}/* Vertical: the row becomes a column, or rows of two (FxGrid), filled from the bar. The renderer puts HPColorsV3FxColumn
   (+ FxColumnRight, FxGrid) on #StatusEffects, sets its ui-scale, width and place and reads its height. After the FxOn rules. */
.WindowRoot #StatusEffects.HPColorsV3FxColumn
{
	horizontal-align: left;
	vertical-align: top;
	margin: 0px;
	width: 30px;
	height: fit-children;
	min-height: 0px;
	overflow: noclip;
}
.WindowRoot #StatusEffects.HPColorsV3FxColumn #StatusEffectContainer
{
	flow-children: down;
	vertical-align: top;
	width: 100%;
	height: fit-children;
	min-height: 0px;
	overflow: noclip;
}
.WindowRoot #StatusEffects.HPColorsV3FxColumn.HPColorsV3FxGrid #StatusEffectContainer
{
	flow-children: left-wrap;
}
.WindowRoot #StatusEffects.HPColorsV3FxColumn.HPColorsV3FxGrid.HPColorsV3FxColumnRight #StatusEffectContainer
{
	flow-children: right-wrap;
}
.WindowRoot #StatusEffects.HPColorsV3FxColumn .statusEffect
{
	vertical-align: top;
	horizontal-align: right;
}
.WindowRoot #StatusEffects.HPColorsV3FxColumn.HPColorsV3FxColumnRight .statusEffect
{
	horizontal-align: left;
}
`;

module.exports = { statusSheet };
