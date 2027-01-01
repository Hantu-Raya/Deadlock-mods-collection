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
${sizeRules()}/* Vertical: the row becomes a column. The renderer puts HPColorsV3FxColumn (+ FxColumnRight) on
   #StatusEffects and sets its ui-scale, size and place. After the FxOn rules so it wins over them. */
.WindowRoot #StatusEffects.HPColorsV3FxColumn
{
	horizontal-align: left;
	vertical-align: top;
	margin: 0px;
	width: 62px;
	height: 100px;
	min-height: 0px;
	overflow: noclip;
}
.WindowRoot #StatusEffects.HPColorsV3FxColumn #StatusEffectContainer
{
	flow-children: down-wrap-left;
	horizontal-align: right;
	vertical-align: top;
	width: fit-children;
	height: 100%;
	min-height: 0px;
	overflow: noclip;
}
.WindowRoot #StatusEffects.HPColorsV3FxColumn.HPColorsV3FxColumnRight #StatusEffectContainer
{
	flow-children: down-wrap;
	horizontal-align: left;
}
/* 4.6px is 3px at the default 65% */
.WindowRoot #StatusEffects.HPColorsV3FxColumn .statusEffect
{
	vertical-align: top;
	margin: 0px 0px 4.6px 4.6px;
}
.WindowRoot #StatusEffects.HPColorsV3FxColumn.HPColorsV3FxColumnRight .statusEffect
{
	margin: 0px 4.6px 4.6px 0px;
}
`;

module.exports = { statusSheet };
