# Shiv dash camera, dash only: rewrites the camera distance of citadel_ability_shiv_dash's cast-start
# sequence (the 0.25 s wind-up before the dash moves) and, optionally, the camera lag after it.
# Text transform, idempotent, exact record match.
#
#   python shiv_dash_camera.py <abilities.vdata> stock|zoom|swoop [nolag | lag=<seconds>] [keep]
#
# nolag removes the lag; lag=0.1 keeps it but lets the camera trail for 0.1 s instead of stock 0.3 s
# (m_flLagTime: "how long to let the value lag behind before springing to the default value").
# keep sets m_bIncreaseSpringStrengthToKeepTargetOnScreen true ("the spring strength will scale up to try to
# keep the target on screen"); Valve set it false for this dash on 2025-01-17.
#
# Release: distance lerps from Shiv's normal camera (111) to 75 over 0.25 s, then springs back.
# The old game did the same lerp from a camera that sat at 160 behind a model 1.2481x smaller, so the dash
# pulled in to under half the distance (75/160) and the move was much bigger. The normal camera is left alone:
#   zoom   same 0.25 s lerp, in to 52 (111 * 75/160): the old pull-in ratio from the release camera
#   swoop  out to 200 (the old distance at release size, 160 * 1.2481) in 0.1 s, then in to 94
#          (75 * 1.2481, the old framing during the dash) in 0.15 s
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'abilities' / 'scripts'))
from active import iter_record_spans, get_record_name  # noqa: E402

RECORD = 'citadel_ability_shiv_dash'


def lerp(end, duration):
    return ('\t\t\t\t{\n'
            '\t\t\t\t\tm_bLerpEndAtDefault = false\n'
            f'\t\t\t\t\tm_flLerpEnd = {end:.1f}\n'
            f'\t\t\t\t\tm_flLerpDuration = {duration}\n'
            '\t\t\t\t\tm_flLerpBias = 0.784\n'
            '\t\t\t\t\tm_eCameraOperation = "k_ECameraOp_Lerp"\n'
            '\t\t\t\t},\n')


SPRING = '\t\t\t\t{\n\t\t\t\t\tm_eCameraOperation = "k_ECameraOp_Spring"\n\t\t\t\t},\n'
VARIANTS = {
    'stock': lerp(75.0, 0.25) + SPRING,
    'zoom': lerp(52.0, 0.25) + SPRING,
    'swoop': lerp(200.0, 0.1) + lerp(94.0, 0.15) + SPRING,
}
# nolag: the cast-complete sequence's only operation is a Lag on the camera target (0.3 s, max speed 20,
# spring 10): the camera trails behind Shiv while he dashes and then catches up. Same in the May 2024 build.
# With the list emptied the camera stays at its normal place on Shiv the whole dash.
LAG = re.compile(r'(\t\tm_cameraSequenceCastComplete = \n\t\t\{\n\t\t\tm_vecTargetPosOperations = )'
                 r'(?:\n\t\t\t\[\n.*?\n\t\t\t\]|\[  \])(\n)', re.S)
# the distance list inside m_cameraSequenceCastStart (FOV list first, as in stock)
DIST = re.compile(r'(\t\tm_cameraSequenceCastStart = \n\t\t\{\n\t\t\tm_vecFOVOperations = \n\t\t\t\[\n.*?\n\t\t\t\]\n'
                  r'\t\t\tm_vecDistanceOperations = \n\t\t\t\[\n)(.*?)(\t\t\t\]\n\t\t\})', re.S)


LAG_TIME = re.compile(r'(\t\tm_cameraSequenceCastComplete = \n\t\t\{\n\t\t\tm_vecTargetPosOperations = \n\t\t\t\[\n\t\t\t\t\{\n'
                      r'(?:\t\t\t\t\t[^\n]*\n)*?\t\t\t\t\tm_flLagTime = )[\d.]+(\n)')


def apply(path, variant, nolag=False, lag_time=None, keep=False):
    raw = Path(path).read_bytes().decode('utf8')
    crlf = '\r\n' in raw
    text = raw.replace('\r\n', '\n')
    hits = [(s, e, b) for s, e, b in iter_record_spans(text) if get_record_name(b) == RECORD]
    assert len(hits) == 1, f'{RECORD}: {len(hits)} records'
    s, e, block = hits[0]
    new, n = DIST.subn(lambda m: m.group(1) + VARIANTS[variant] + m.group(3), block)
    assert n == 1, f'{RECORD}: cast-start distance list not found'
    note = ''
    if nolag:
        new, n = LAG.subn(lambda m: m.group(1) + '[  ]' + m.group(2), new)
        assert n == 1, f'{RECORD}: cast-complete target list not found'
        note = ', cast-complete lag removed'
    elif lag_time is not None:
        new, n = LAG_TIME.subn(lambda m: m.group(1) + f'{lag_time}' + m.group(2), new)
        assert n == 1, f'{RECORD}: cast-complete m_flLagTime not found'
        note = f', cast-complete lag time {lag_time} s'
    if keep:
        assert not nolag, 'keep needs the lag'
        new, n = re.subn(r'(\t\t\t\t\tm_bIncreaseSpringStrengthToKeepTargetOnScreen = )\w+', r'\1true', new)
        assert n == 1, f'{RECORD}: keep-on-screen field not found'
        note += ', keep target on screen'
    text = text[:s] + new + text[e:]
    out = text.replace('\n', '\r\n') if crlf else text
    Path(path).write_bytes(out.encode('utf8'))
    print(f'[shiv] {RECORD} cast-start distance -> {variant}{note}')


if __name__ == '__main__':
    args = sys.argv[1:]
    nolag = 'nolag' in args
    keep = 'keep' in args
    lag = [a for a in args if a.startswith('lag=')]
    lag_time = float(lag[0][4:]) if lag else None
    args = [a for a in args if a not in ('nolag', 'keep') and not a.startswith('lag=')]
    if len(args) != 2 or args[1] not in VARIANTS or (nolag and (lag or keep)):
        sys.exit('usage: shiv_dash_camera.py <abilities.vdata> stock|zoom|swoop [nolag | lag=<seconds>] [keep]')
    apply(args[0], args[1], nolag, lag_time, keep)
