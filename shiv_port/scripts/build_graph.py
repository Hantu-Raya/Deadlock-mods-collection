# Rewrites the "Shiv_Dagger" state of the release graph shiv_abilitymask.vnmgraph so the dagger throw
# picks one of the old animations instead of the single release clip (ability_shiv_dagger_throw_v4):
#   Selector (decided when the throw starts and kept; first match wins)
#     in air     movement_type == in_air      -> shiv_dagger_inair
#     slide      base_action == Sliding       -> shiv_dagger_slide (old crouch throw on the slide pose)
#     crouch     crouch_fraction >= 0.5       -> shiv_dagger_crouch
#     forward / back / left / right (axis speed >= 60) -> shiv_dagger_n / _s / _w / _e
#     otherwise                               -> shiv_dagger (standing)
# Node templates are copied from release graphs, with fresh GUIDs.
import os, sys, copy, uuid
sys.path.insert(0, os.path.dirname(__file__))
import kv3
W = 'D:/shiv_port'; ADDON = 'D:/Reduced_CSDK_13/content/citadel_addons/shiv_port'
GD = 'animgraphs/animgraph2/hero'; CL = 'models/heroes_staging/shiv/clips'
def load(p): return kv3.loads(open(f'{W}/new_decomp/{GD}/{p}', encoding='utf8').read())
def cls(n): return n.get('_class', '').replace('CNmGraphDoc', '')
def first(root, c, pred=lambda n: True): return next(n for n in kv3.walk(root, 'CNmGraphDoc' + c) if pred(n))
uid = lambda: str(uuid.uuid4())
def fresh(node, name=None, pos=(0.0, 0.0)):
    n = copy.deepcopy(node); n['m_ID'] = uid(); n['m_position'] = list(pos)
    if name is not None: n['m_name'] = name
    for p in n.get('m_inputPins', []) + n.get('m_outputPins', []): p['m_ID'] = uid()
    return n
def pin(node, name, side='m_inputPins'): return next(p for p in node[side] if p['m_name'] == name)
def out(node): return node['m_outputPins'][0]
def conn(f, t, tpin): return {'m_ID': uid(), 'm_fromNodeID': f['m_ID'], 'm_outputPinID': out(f)['m_ID'], 'm_toNodeID': t['m_ID'], 'm_inputPinID': tpin['m_ID']}

header, G = load('shiv/shiv_abilitymask.vnmgraph')
_, JI = load('hero_jump_inair.vnmgraph'); _, LE = load('hero_leans.vnmgraph'); _, PC = load('hero_playercontrol.vnmgraph')
T_sel = first(JI, 'SelectorNode'); T_b2 = first(LE, 'Blend2DNode')
T_fref = first(PC, 'FloatParameterReferenceNode'); T_iref = first(PC, 'IDParameterReferenceNode')
T_icmp = first(PC, 'IDComparisonNode'); T_fcmp = first(JI, 'FloatComparisonNode')
param = {n['m_name']: n for n in G['m_pRootGraph']['m_nodes'] if 'ControlParameter' in n['_class']}
def pref(name, pos):
    t = T_fref if 'Float' in param[name]['_class'] else T_iref
    n = fresh(t, name, pos); n['m_parameterUUID'] = param[name]['m_ID']; n['m_parameterName'] = name; return n

state = first(G, 'StateNode', lambda n: n.get('m_name') == 'Shiv_Dagger')
fg = state['m_pChildGraph']
T_clip = next(n for n in fg['m_nodes'] if cls(n) == 'ClipNode'); result = next(n for n in fg['m_nodes'] if cls(n) == 'PoseResultNode')
assert T_clip['m_pDefaultVariationData']['m_clip'] == f'{CL}/shiv_dagger.vnmclip'
def clip(name, pos):
    n = fresh(T_clip, name, pos); n['m_pDefaultVariationData']['m_clip'] = f'{CL}/{name}.vnmclip'; return n
def dynpin(name, typ): return {'m_ID': uid(), 'm_name': name, 'm_type': typ, 'm_bIsDynamicPin': True, 'm_bAllowMultipleOutConnections': False}

# One clip per throw, chosen when the throw starts and kept to its end (a Selector picks on entry only).
# The first version blended stand/n/s/e/w live in a Blend 2D. The old directional throws are different
# animations, not variations of one (the left-strafe one swings the gun overhead), so changing speed or
# direction mid-throw morphed one into another: seen in game as a pop into a gun-up, coat-out pose at the
# end of a standing throw (clip 2026-11-14 06:28), and as a half-pose at walking speeds.
# First match wins; diagonals take the forward/back clip. Axis signs as in the release lean blend space
# (hero_leans.vnmgraph): +forward_speed = forward, +strafe_speed = left.
MOVE = 60.0   # units/s on an axis before the directional clip is used
options = [('in_air', 'shiv_dagger_inair'), ('slide', 'shiv_dagger_slide'), ('crouch', 'shiv_dagger_crouch'),
           ('forward', 'shiv_dagger_n'), ('back', 'shiv_dagger_s'), ('left', 'shiv_dagger_w'), ('right', 'shiv_dagger_e'),
           ('stand', 'shiv_dagger')]
labels = [l for l, _ in options]
clips = [clip(c, (520.0, 140.0 * i)) for i, (_, c) in enumerate(options)]
sel = fresh(T_sel, 'Selector', (1040.0, 0.0)); sel['m_inputPins'] = [dynpin(l, 'Pose') for l in labels]; sel['m_optionLabels'] = labels
sg = sel['m_pSecondaryGraph']; sg['m_ID'] = uid()
cond = fresh(next(n for n in sg['m_nodes'] if cls(n) == 'SelectorConditionNode'), pos=(1040.0, 0.0)); cond['m_inputPins'] = [dynpin(l, 'Bool') for l in labels]
mt, cf, ba = pref('movement_type', (0.0, 0.0)), pref('crouch_fraction', (0.0, 280.0)), pref('base_action', (0.0, 140.0))
fwd, strafe = pref('forward_speed', (0.0, 420.0)), pref('strafe_speed', (0.0, 700.0))
def idcmp(value, y):
    n = fresh(T_icmp, pos=(520.0, y)); n['m_comparison'] = 'Matches'; n['m_values'] = [value]; return n
def fcmp(op, value, y):
    n = fresh(T_fcmp, pos=(520.0, y)); n['m_comparison'] = op; n['m_flComparisonValue'] = value; return n
tests = [(mt, idcmp('in_air', 0.0)), (ba, idcmp('Sliding', 140.0)), (cf, fcmp('GreaterThanEqual', 0.5, 280.0)),
         (fwd, fcmp('GreaterThanEqual', MOVE, 420.0)), (fwd, fcmp('LessThanEqual', -MOVE, 560.0)),
         (strafe, fcmp('GreaterThanEqual', MOVE, 700.0)), (strafe, fcmp('LessThanEqual', -MOVE, 840.0)),
         (cf, fcmp('LessThan', 0.5, 980.0))]   # last one is always true here: the fallback
sg['m_nodes'] = [cond, mt, cf, ba, fwd, strafe] + [c for _, c in tests]
sg['m_connections'] = [conn(src, c, c['m_inputPins'][0]) for src, c in tests] + [conn(c, cond, cond['m_inputPins'][i]) for i, (_, c) in enumerate(tests)]
fg['m_nodes'] = clips + [sel, result]
fg['m_connections'] = [conn(c, sel, sel['m_inputPins'][i]) for i, c in enumerate(clips)] + [conn(sel, result, result['m_inputPins'][0])]

# ---- layer mask: full body, faded out by the clip's own event ----
# The clips are complete full-body animations (convert_anims.py). A build that layered them through the
# 'Throw_UpperBody' mask instead folded the body over in game.
# Leaving the state while the clip pose differs from locomotion turned the body in about 4 frames at
# 60 fps, whatever length (0.2 to 0.45 s), curve or bone-mask share the exit transition had, and clips
# that ended on a baked idle/run did not cure it (the live run is never in that pose). The old game
# crossfades from the held throw pose over about 0.33 s. So the fade is done inside the state, with the
# node chain release graphs use for this (copied from bebop_abilitymask "Uppercut"):
#   ID event FADE_EVENT (in every clip from frame 15) -> Float Switch 0/1 -> Float Ease (0.3 s)
#   -> Bone Mask Blend (weight 1 -> weight 0) -> Layer Mask
# and the exit window opens at frame 25, when the layer already weighs nothing.
FADE_EVENT, FADE_TIME = 'TAG_ShivDagger_FadeOut', 0.3
lg = state['m_pSecondaryGraph']
assert [cls(n) for n in lg['m_nodes']] == ['StateLayerDataNode', 'FixedWeightBoneMaskNode'] and lg['m_nodes'][1]['m_flBoneWeight'] == 1.0
_, BB = load('bebop/bebop_abilitymask.vnmgraph')
tg = next(s['m_pSecondaryGraph'] for s in kv3.walk(BB, 'CNmGraphDocStateNode')
          if s.get('m_pSecondaryGraph') and any(cls(n) == 'FloatEaseNode' for n in s['m_pSecondaryGraph']['m_nodes']))
want = ['StateLayerDataNode', 'BoneMaskBlendNode', 'FloatEaseNode', 'FloatSwitchNode', 'IDEventConditionNode',
        'CnmGraphDocConstFloatNode', 'CnmGraphDocConstFloatNode', 'FixedWeightBoneMaskNode', 'FixedWeightBoneMaskNode']
assert [n['_class'].replace('CNmGraphDoc', '') for n in tg['m_nodes']] == want, [n['_class'] for n in tg['m_nodes']]
new = {}; pins = {}
for i, n in enumerate(tg['m_nodes']):
    c = fresh(n, pos=(-250.0 * i, 60.0 * (i % 3))) if i else lg['m_nodes'][0]   # keep Shiv's own layer data node
    new[n['m_ID']] = c
    for side in ('m_inputPins', 'm_outputPins'):
        for po, pn in zip(n.get(side, []), c.get(side, [])):
            assert po['m_name'] == pn['m_name']; pins[po['m_ID']] = pn['m_ID']
ease = next(n for n in new.values() if cls(n) == 'FloatEaseNode'); ease['m_flEaseTime'] = FADE_TIME; ease['m_easing'] = 'InQuad'   # late, so mask x layer weight stays near linear
next(n for n in new.values() if cls(n) == 'IDEventConditionNode')['m_eventIDs'] = [FADE_EVENT]
bw = sorted(n['m_flBoneWeight'] for n in new.values() if cls(n) == 'FixedWeightBoneMaskNode'); assert bw == [0.0, 1.0], bw
lg['m_nodes'] = list(new.values())
lg['m_connections'] = [{'m_ID': uid(), 'm_fromNodeID': new[c['m_fromNodeID']]['m_ID'], 'm_outputPinID': pins[c['m_outputPinID']],
                        'm_toNodeID': new[c['m_toNodeID']]['m_ID'], 'm_inputPinID': pins[c['m_inputPinID']]} for c in tg['m_connections']]
# The same event also takes the LAYER WEIGHT from 1 to 0 (second Float Switch 1/0 -> Float Ease -> Layer
# Weight). With the mask alone (first build of this), the fade worked but the throw popped back for a
# moment when the state was left: the exit transition blends the state's zero mask towards "no mask" in
# its first third (flBoneMaskBlendInTimePercentage 0.33 x 0.2 s = 4 frames at 60 fps), which showed the
# clip's landing frames again. The layer weight is what a transition carries to the Off state, so with it
# at 0 there is nothing to show; the exit transition is also made instant.
tn = {c: [n for n in tg['m_nodes'] if n['_class'].replace('CNmGraphDoc', '') == c] for c in want}
sw2 = fresh(tn['FloatSwitchNode'][0], 'Float Switch (layer weight)', (-500.0, 300.0)); sw2['m_flTrueValue'] = 0.0; sw2['m_flFalseValue'] = 1.0
ease2 = fresh(tn['FloatEaseNode'][0], 'Float Ease (layer weight)', (-250.0, 300.0)); ease2['m_flEaseTime'] = FADE_TIME; ease2['m_easing'] = 'Linear'
ease2['m_bUseStartValue'] = True; ease2['m_flStartValue'] = 1.0
c_true = fresh(tn['CnmGraphDocConstFloatNode'][0], 'Float', (-750.0, 300.0)); c_true['m_flValue'] = 0.0
c_false = fresh(tn['CnmGraphDocConstFloatNode'][0], 'Float', (-750.0, 360.0)); c_false['m_flValue'] = 1.0
evn = next(n for n in new.values() if cls(n) == 'IDEventConditionNode'); sld = lg['m_nodes'][0]
lg['m_nodes'] += [sw2, ease2, c_true, c_false]
lg['m_connections'] += [conn(evn, sw2, pin(sw2, 'Bool')), conn(c_true, sw2, pin(sw2, 'If True')), conn(c_false, sw2, pin(sw2, 'If False')),
                        conn(sw2, ease2, pin(ease2, 'Value')), conn(ease2, sld, pin(sld, 'Layer Weight'))]
# Blends: 0.15 s in. Out: instant (the layer is already at zero weight when the exit window opens).
smg = next(g for g in kv3.walk(G, 'CNmGraphDocStateMachineGraph') if any(n is state for n in g['m_nodes']))
tin = next(n for n in kv3.walk(smg, 'CNmGraphDocGlobalTransitionNode') if n.get('m_stateID') == state['m_ID'])
tin['m_flDurationSeconds'] = 0.15; tin['m_blendWeightEasing'] = 'Linear'
cdt = next(n for n in smg['m_nodes'] if cls(n) == 'TransitionConduitNode' and n['m_startStateID'] == state['m_ID'])
tout = first(cdt, 'TransitionNode'); tout['m_flDurationSeconds'] = 0.0; tout['m_blendWeightEasing'] = 'Linear'
dst = f'{ADDON}/{GD}/shiv/shiv_abilitymask.vnmgraph'; os.makedirs(os.path.dirname(dst), exist_ok=True)
open(dst, 'w', encoding='utf8').write(kv3.dumps(header, G))
print('GRAPH written', dst, 'clips', sorted({n['m_pDefaultVariationData']['m_clip'].split('/')[-1] for n in kv3.walk(state, 'CNmGraphDocClipNode')}))
