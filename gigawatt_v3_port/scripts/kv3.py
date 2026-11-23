# Minimal KV3 text reader/writer for decompiled ModelDoc .vmdl files.
# Objects -> dict (key order kept), arrays -> list, strings -> str,
# prefixed values (resource_name:"x") -> Prefixed, numbers -> int/float, booleans -> bool.
import re

class Prefixed:
    def __init__(self, prefix, value): self.prefix, self.value = prefix, value
    def __repr__(self): return f'{self.prefix}:{self.value!r}'

_tok = re.compile(r'''
    (?P<ws>\s+|//[^\n]*|/\*.*?\*/) |
    (?P<str>"(?:[^"\\]|\\.)*") |
    (?P<punct>[{}\[\]=,]) |
    (?P<prefixed>[A-Za-z_][A-Za-z0-9_]*:"(?:[^"\\]|\\.)*") |
    (?P<atom>[^\s{}\[\]=,"]+)
''', re.S | re.X)

def _tokens(text):
    for m in _tok.finditer(text):
        if m.lastgroup != 'ws':
            yield m.lastgroup, m.group()

def _unq(s): return s[1:-1].replace('\\"', '"').replace('\\\\', '\\')

def loads(text):
    header, body = '', text
    if text.startswith('<!--'):
        end = text.index('-->') + 3
        header, body = text[:end], text[end:]
    toks = list(_tokens(body)); pos = 0
    def value():
        nonlocal pos
        kind, t = toks[pos]; pos += 1
        if t == '{':
            d = {}
            while toks[pos][1] != '}':
                k = toks[pos][1]; k = _unq(k) if k.startswith('"') else k
                assert toks[pos+1][1] == '=', toks[pos:pos+3]
                pos += 2
                d[k] = value()
            pos += 1
            return d
        if t == '[':
            a = []
            while toks[pos][1] != ']':
                a.append(value())
                if toks[pos][1] == ',': pos += 1
            pos += 1
            return a
        if kind == 'str': return _unq(t)
        if kind == 'prefixed':
            p, v = t.split(':', 1); return Prefixed(p, _unq(v))
        if t == 'true': return True
        if t == 'false': return False
        try: return int(t)
        except ValueError: pass
        try: return float(t)
        except ValueError: return t
    return header, value()

def _q(s): return '"' + s.replace('\\', '\\\\').replace('"', '\\"') + '"'

def _fmt(v, ind):
    t = '\t' * ind
    if isinstance(v, bool): return 'true' if v else 'false'
    if isinstance(v, (int, float)): return repr(v) if isinstance(v, float) else str(v)
    if isinstance(v, str): return _q(v)
    if isinstance(v, Prefixed): return f'{v.prefix}:{_q(v.value)}'
    if isinstance(v, dict):
        if not v: return '{  }'
        inner = ''.join(f'{t}\t{k if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", k) else _q(k)} = {_fmt(x, ind+1)}\n' for k, x in v.items())
        return '\n' + t + '{\n' + inner + t + '}'
    if isinstance(v, list):
        if not v: return '[  ]'
        if all(not isinstance(x, (dict, list)) for x in v) and len(v) <= 4:
            return '[ ' + ', '.join(_fmt(x, ind) for x in v) + ' ]'
        return '\n' + t + '[\n' + ''.join(f'{t}\t{_fmt(x, ind+1).lstrip()},\n' for x in v) + t + ']'
    raise TypeError(type(v))

def dumps(header, root):
    return (header + '\n' if header else '') + _fmt(root, 0).lstrip('\n') + '\n'

def walk(node, cls=None):
    """Yield every dict node (optionally only those with _class == cls)."""
    if isinstance(node, dict):
        if cls is None or node.get('_class') == cls: yield node
        for v in node.values(): yield from walk(v, cls)
    elif isinstance(node, list):
        for v in node: yield from walk(v, cls)
