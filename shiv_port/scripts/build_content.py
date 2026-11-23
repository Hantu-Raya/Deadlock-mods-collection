# Writes the CSDK13 addon content for the Shiv port: old materials, the merged shiv.vmdl and the source
# DMX files it references. Base is the RELEASE vmdl (AnimGraph 2, attachments, hitboxes, physics, cloth
# ropes); only the render meshes, body groups and LODs are replaced by the old shiv1 model.
import os, re, shutil, glob, sys
sys.path.insert(0, os.path.dirname(__file__))
import kv3
ROOT = 'D:/shiv_port'; CSDK = 'D:/Reduced_CSDK_13'
ADDON = f'{CSDK}/content/citadel_addons/shiv_port'
HERO = 'models/heroes_staging/shiv'; MATDIR = f'{HERO}/materials/old'

# ---------- materials ----------
shutil.rmtree(f'{ADDON}/{MATDIR}', ignore_errors=True); os.makedirs(f'{ADDON}/{MATDIR}')
OC = f'{ROOT}/old_decomp/models/heroes_custom'
srcmats = [f'{OC}/shiv/materials/npshiv_{n}.vmat' for n in ('body', 'hair', 'head', 'jacket', 'legs')]
srcmats += [f'{OC}/astro/materials/black_metal.vmat', f'{OC}/astro/materials/white_metal.vmat',
            f'{OC}/ballista/materials/ballista_metal.vmat', f'{OC}/inferno_np/draft_mats/white.vmat']
# ...and the old game build's own materials the old model used (the release versions changed since)
OG = f'{ROOT}/oldgame_decomp'
srcmats += [f'{OG}/models/heroes_staging/shiv/materials/shiv_{n}.vmat' for n in ('gun', 'mods', 'glasses')]
srcmats += [f'{OG}/models/heroes_staging/viscous/materials/black.vmat', f'{OG}/materials/rubber/rubber_trim_01.vmat']
RENAMED_KEYS = {'TextureEdgeMask1': 'TextureRimLightMask1'}  # current pbr.vfx name
missing = []
def in_csdk(p): return os.path.exists(f'{CSDK}/content/core/{p}') or os.path.exists(f'{CSDK}/content/citadel/{p}')
# ---- texture size (the pak is almost all textures: 2048x2048 = 5.6 MB each once compiled) ----
# Nothing here may cost quality: a texture is only shrunk when the smaller copy scales back up to the SAME
# image (no pixel off by more than 1/255). In practice that is the constant masks stored at 2048.
from PIL import Image
import numpy as np
ALIAS = {}
shrunk = {}
def lossless_size(im, floor=8):
    a = np.asarray(im).astype(np.int16); s = best = im.size[0]
    while s > floor:
        s //= 2
        e = np.abs(np.asarray(im.resize((s, s), Image.LANCZOS).resize(im.size, Image.BICUBIC)).astype(np.int16) - a)
        if e.max() > 1: break
        best = s
    return best
def put_texture(src, dst, cap):
    if not src.lower().endswith('.png'): shutil.copy(src, dst); return
    im = Image.open(src)
    if im.mode == 'P': im = im.convert('RGBA')
    if im.size[0] != im.size[1] or im.size[0] < 16: shutil.copy(src, dst); return
    size = min(lossless_size(im), cap or im.size[0])
    if size == im.size[0]: shutil.copy(src, dst); return
    im.resize((size, size), Image.LANCZOS).save(dst); shrunk[os.path.basename(dst)] = (im.size[0], size)
cap = None
def relocate(m):
    p = m.group(1)
    if in_csdk(p): return f'"{p}"'
    if os.path.basename(p) in ALIAS and os.path.exists(f'{ROOT}/old_decomp/{ALIAS[os.path.basename(p)]}'): p = ALIAS[os.path.basename(p)]
    src = f'{ROOT}/old_decomp/{p}'; newp = f'{MATDIR}/{os.path.basename(p)}'
    if not os.path.exists(src): src = f'{ROOT}/oldgame_decomp/{p}'
    if os.path.exists(src): put_texture(src, f'{ADDON}/{newp}', cap)
    else: missing.append(p)
    return f'"{newp}"'
# ---- textures the current game already ships ----
# Old Shiv and release Shiv share most of their art. Where the release game's compiled texture is the same
# picture as the old one (all four channels; measured against the old original: 99.9 % of pixels within
# 4/255, under 0.05 % off by more than 8/255, which is the level of our own recompression), the material
# points at the game's file and nothing is shipped. Body/legs AO, body normal, hair colour, the gun colour
# and normal differ in the release game and stay ours.
# How: a compiled texture cannot be named in a .vmat without a source, so a stub .vtex is written at the
# game's path; the material compiler then references that path, and build.ps1 leaves the stub's output
# out of the pak. Packed partners (metalness in the colour alpha, roughness in the normal alpha) are in
# the game's texture already, so their own inputs are dropped.
GAME_TEX = 'models/heroes_staging/shiv/materials'
REUSE = {'npshiv_body': {'Color1': 'shiv_body_color_psd_2efbbeb1'},
         'npshiv_legs': {'Color1': 'shiv_legs_color_psd_aed0aae3', 'Normal1': 'shiv_legs_normal_psd_dd3f0859'},
         'npshiv_jacket': {'AmbientOcclusion1': 'shiv_jacket_ao_psd_4cb5ddc3', 'Normal1': 'shiv_jacket_normal_psd_8894e2ec'},
         'npshiv_hair': {'AmbientOcclusion1': 'shiv_hair_ao_psd_34792835', 'Normal1': 'shiv_hair_normal_psd_b1170937'},
         'npshiv_head': {'AmbientOcclusion1': 'shiv_head_ao_psd_b9fced41', 'Normal1': 'shiv_head_normal_psd_5419b64'},
         'shiv_glasses': {'AmbientOcclusion1': 'shiv_hair_ao_psd_34792835'},
         'shiv_gun': {'AmbientOcclusion1': 'shiv_gun_ao_psd_6029282d'},
         'shiv_mods': {'Color1': 'shiv_mods_color_png_a17a306b'}}
PARTNER = {'Color1': 'Metalness1', 'Normal1': 'Roughness1'}
STUB = """<!-- dmx encoding keyvalues2_noids 1 format vtex 1 -->
"CDmeVtex"
{
	"m_inputTextureArray" "element_array"
	[
		"CDmeInputTexture"
		{
			"m_name" "string" "0"
			"m_fileName" "string" "%s"
			"m_colorSpace" "string" "srgb"
			"m_typeString" "string" "2D"
		}
	]
	"m_outputTypeString" "string" "2D"
	"m_outputFormat" "string" "BC7"
	"m_textureOutputChannelArray" "element_array"
	[
		"CDmeTextureOutputChannel"
		{
			"m_inputTextureArray" "string_array" [ "0" ]
			"m_srcChannels" "string" "rgba"
			"m_dstChannels" "string" "rgba"
			"m_mipAlgorithm" "CDmeImageProcessor"
			{
				"m_algorithm" "string" "Box"
				"m_stringArg" "string" ""
				"m_vFloat4Arg" "vector4" "0 0 0 0"
			}
			"m_outputColorSpace" "string" "srgb"
		}
	]
}
"""
Image.new('RGBA', (8, 8), (128, 128, 128, 255)).save(f'{ADDON}/{MATDIR}/_stub.png')
for old_stub in glob.glob(f'{ADDON}/{GAME_TEX}/*.vtex'): os.remove(old_stub)
def reuse(name, t):
    for slot, tex in REUSE.get(name, {}).items():
        t, n = re.subn(r'("Texture%s"\t)"[^"]*"' % slot, r'\1"%s/%s.vtex"' % (GAME_TEX, tex), t); assert n == 1, (name, slot)
        if slot in PARTNER:
            t, n = re.subn(r'\n\t"Texture%s"\t"[^"]*"' % PARTNER[slot], '', t); assert n == 1, (name, PARTNER[slot])
        open(f'{ADDON}/{GAME_TEX}/{tex}.vtex', 'w', encoding='utf8').write(STUB % f'{MATDIR}/_stub.png')
    return t
def float_param(m):  # whole floats must keep a decimal point or CSDK13 stores them as ints
    return f'"{m.group(1)}"\t"{float(m.group(2)):.6f}"'
for vm in srcmats:
    t = open(vm, encoding='utf8').read()
    t = re.sub(r'\n\t"Compiled Textures"\n\t\{.*?\n\t\}', '', t, flags=re.S)
    t = reuse(os.path.basename(vm)[:-5], t)
    t = re.sub(r'"((?:models|materials)/[^"]+\.(?:png|tga|jpg|psd))"', relocate, t)
    t = re.sub(r'"(g_fl?[A-Z][A-Za-z0-9_]*)"\t"(-?\d+(?:\.\d+)?)"', float_param, t)
    for a, b in RENAMED_KEYS.items(): t = t.replace(f'"{a}"', f'"{b}"')
    open(f'{ADDON}/{MATDIR}/{os.path.basename(vm)}', 'w', encoding='utf8').write(t)
print('VMATS', len(srcmats), 'MISSING', sorted(set(missing)))
print('TEXTURES shrunk', shrunk)

# ---------- vmdl ----------
header, N = kv3.loads(open(f'{ROOT}/new_decomp/{HERO}/shiv.vmdl', encoding='utf8').read())
nodes = N['rootNode']['children']
def replace(cls, new): nodes[[c['_class'] for c in nodes].index(cls)] = new
D = f'{HERO}/dmx/old'
replace('RenderMeshList', {'_class': 'RenderMeshList', 'children': [
    {'_class': 'RenderMeshFile', 'name': n, 'filename': f'{D}/old_{n}.dmx'} for n in ('body', 'body_lod1', 'body_lod2', 'glasses', 'reliquary')]})
replace('BodyGroupList', {'_class': 'BodyGroupList', 'children': [
    {'_class': 'BodyGroup', 'name': 'default', 'children': [
        {'_class': 'BodyGroupChoice', 'name': 'body', 'meshes': ['body', 'body_lod1', 'body_lod2', 'reliquary']}]},
    {'_class': 'BodyGroup', 'name': 'glasses', 'children': [
        {'_class': 'BodyGroupChoice', 'name': 'empty', 'meshes': []},
        {'_class': 'BodyGroupChoice', 'name': 'glasses', 'meshes': ['glasses']}]}]})
# release switch distances; the glasses and the reliquary have one LOD and show at every distance
replace('LODGroupList', {'_class': 'LODGroupList', 'children': [
    {'_class': 'LODGroup', 'switch_threshold': s, 'mesh_references': [{'mesh_name': m}, {'mesh_name': 'glasses'}, {'mesh_name': 'reliquary'}]}
    for s, m in ((0.0, 'body'), (14.0, 'body_lod1'), (30.0, 'body_lod2'))]})
# ModelDoc preview sequences of the dagger-throw clips (the game plays the .vnmclip versions through the
# graph; these are the same animations in the model hierarchy, so they can be looked at in the CSDK viewer).
THROWS = ['shiv_dagger', 'shiv_dagger_n', 'shiv_dagger_s', 'shiv_dagger_e', 'shiv_dagger_w', 'shiv_dagger_crouch', 'shiv_dagger_slide', 'shiv_dagger_inair']
al = next(c for c in nodes if c['_class'] == 'AnimationList')
al['children'].append({'_class': 'Folder', 'name': 'old_dagger_throw', 'children': [
    {'_class': 'AnimFile', 'name': f'old_{n}', 'source_filename': f'{HERO}/dmx/preview/{n}.dmx', 'fade_in_time': 0.2,
     'fade_out_time': 0.2, 'looping': False, 'delta': False, 'worldSpace': False, 'hidden': False} for n in THROWS]})
# the Bloodletting clips (bloodletting.py): the two cast clips as built, and bloodletting_ingame = what the game
# shows (the clips blended over the standing idle through the Cast_UpperBody mask, model space)
al['children'].append({'_class': 'Folder', 'name': 'bloodletting', 'children': [
    {'_class': 'AnimFile', 'name': n, 'source_filename': f'{HERO}/dmx/preview/{n}.dmx', 'fade_in_time': 0.2,
     'fade_out_time': 0.2, 'looping': False, 'delta': False, 'worldSpace': False, 'hidden': False}
    for n in ('bloodletting_cast_start', 'bloodletting_cast_end', 'bloodletting_ingame')]})
# Camera. The dash camera (abilities.vdata: FOV to 90, distance to 75 over 0.25 s, then lag) is the same
# in the old and the release game; what made the old dash feel different is Shiv's base camera, set by the
# model: further back and lower (old camera_settings: side -35, back 160, aiming 80, height 73, crouched 53;
# release: -36 / 111 / 65 / 85 / 73). SHIV_CAMERA picks:
#   release    release values (no change)
#   old        the old numbers as they were (world distance as in the old game)
#   old_scaled the old numbers x1.2481: the old model was that much smaller than release Shiv (83 vs 96
#              units), so this frames our release-size model the way the old game framed the old one
CAMERA = os.environ.get('SHIV_CAMERA', 'release')
OLD_CAM = {'m_flCameraSideOffset': -35.0, 'm_flCameraBackOffset': 160.0, 'm_flCameraBackOffsetAiming': 80.0,
           'm_flCameraHeightStanding': 73.0, 'm_flCameraHeightCrouching': 53.0}
if CAMERA != 'release':
    k = {'old': 1.0, 'old_scaled': 1.2481}[CAMERA]
    def find_cam(x):
        if isinstance(x, dict):
            if x.get('game_class') == 'CitadelCameraSettings_t': return x
            x = list(x.values())
        if isinstance(x, list):
            for y in x:
                r = find_cam(y)
                if r: return r
    cam = find_cam(N)['game_keys']
    for key, v in OLD_CAM.items():
        assert key in cam, key
        cam[key] = round(v * k, 1)
    print('CAMERA', CAMERA, {key: cam[key] for key in OLD_CAM})
open(f'{ADDON}/{HERO}/shiv.vmdl', 'w', encoding='utf8').write(kv3.dumps(header, N))
# source files the release vmdl still references (animation DMX for the ModelDoc preview sequences, etc.)
need = set(re.findall(r'"(models/[^"]+\.(?:dmx|fbx|vmdl_prefab|vsmart))"', kv3.dumps(header, N)))
miss = []
for f in need:
    if f.startswith(D) or '/dmx/preview/' in f: continue
    src = f'{ROOT}/new_decomp/{f}'
    if os.path.exists(src): os.makedirs(os.path.dirname(f'{ADDON}/{f}'), exist_ok=True); shutil.copy(src, f'{ADDON}/{f}')
    else: miss.append(f)
print('VMDL written; copied', len(need) - len(miss), 'missing', miss[:10])
