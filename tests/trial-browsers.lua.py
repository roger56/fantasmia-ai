"""Esegue il Lua reale di trialBrowsers.ts con liblua5.4 locale e Redis simulato.
Nessuna connessione Redis/Neon. Python 3 + libreria di sistema liblua5.4.
La serializzazione delle chiamate riproduce l'esecuzione atomica di Redis EVAL.
"""
import ctypes as C
import ctypes.util
import datetime as dt
import hashlib
import json
from pathlib import Path

lib = C.CDLL(ctypes.util.find_library('lua5.4'))
ptr = C.c_void_p
def api(name, result, *args):
    fn = getattr(lib, name); fn.restype = result; fn.argtypes = args; return fn
new = api('luaL_newstate', ptr); close = api('lua_close', None, ptr)
openlibs = api('luaL_openlibs', None, ptr)
top = api('lua_gettop', C.c_int, ptr); settop = api('lua_settop', None, ptr, C.c_int)
kind = api('lua_type', C.c_int, ptr, C.c_int)
text = api('lua_tolstring', C.c_char_p, ptr, C.c_int, ptr)
number = api('lua_tonumberx', C.c_double, ptr, C.c_int, ptr)
boolean = api('lua_toboolean', C.c_int, ptr, C.c_int)
pushnil = api('lua_pushnil', None, ptr)
pushstr = api('lua_pushstring', C.c_char_p, ptr, C.c_char_p)
pushnum = api('lua_pushnumber', None, ptr, C.c_double)
pushbool = api('lua_pushboolean', None, ptr, C.c_int)
table = api('lua_createtable', None, ptr, C.c_int, C.c_int)
field = api('lua_setfield', None, ptr, C.c_int, C.c_char_p)
rawset = api('lua_rawseti', None, ptr, C.c_int, C.c_longlong)
globalset = api('lua_setglobal', None, ptr, C.c_char_p)
nextitem = api('lua_next', C.c_int, ptr, C.c_int)
callback = C.CFUNCTYPE(C.c_int, ptr)
closure = api('lua_pushcclosure', None, ptr, callback, C.c_int)
load = api('luaL_loadstring', C.c_int, ptr, C.c_char_p)
pcall = api('lua_pcallk', C.c_int, ptr, C.c_int, C.c_int, C.c_int, C.c_longlong, ptr)
state = new(); openlibs(state)
records = {}; failures = []

def push(s, value):
    if value is None: pushnil(s)
    elif isinstance(value, bool): pushbool(s, value)
    elif isinstance(value, (int, float)): pushnum(s, value)
    elif isinstance(value, str): pushstr(s, value.encode())
    else:
        table(s, 0, 0)
        if isinstance(value, list):
            for i, v in enumerate(value, 1): push(s, v); rawset(s, -2, i)
        else:
            for k, v in value.items(): push(s, v); field(s, -2, k.encode())

def read(s, idx):
    t = kind(s, idx)
    if t == 0: return None
    if t == 1: return bool(boolean(s, idx))
    if t == 3:
        n = number(s, idx, None); return int(n) if n.is_integer() else n
    if t == 4: return text(s, idx, None).decode()
    if t == 5:
        idx = idx if idx > 0 else top(s) + idx + 1
        values = {}; pushnil(s)
        while nextitem(s, idx):
            values[read(s, -2)] = read(s, -1); settop(s, top(s) - 1)
        if values and set(values) == set(range(1, len(values) + 1)):
            return [values[i] for i in range(1, len(values) + 1)]
        return values
    raise ValueError(t)

def wrap(fn):
    @callback
    def call(s):
        try: push(s, fn(s)); return 1
        except Exception as error: failures.append(str(error)); pushnil(s); return 1
    return call

def redis_call(s):
    op = read(s, 1); key = read(s, 2)
    if op == 'GET': return records.get(key)
    if op == 'SET': records[key] = read(s, 3); return 'OK'
    raise ValueError(op)

decode = wrap(lambda s: json.loads(read(s, 1)))
encode = wrap(lambda s: json.dumps(read(s, 1)))
redis = wrap(redis_call)
for name, functions in [('cjson', [('decode', decode), ('encode', encode)]), ('redis', [('call', redis)])]:
    table(state, 0, len(functions))
    for key, fn in functions: closure(state, fn, 0); field(state, -2, key.encode())
    globalset(state, name.encode())
script = (Path(__file__).parent.parent / 'lib/trialBrowsers.ts').read_text().split('>(`', 1)[1].split('`,[', 1)[0]
now = 1796990400000
iso = lambda n: dt.datetime.fromtimestamp(n / 1000, dt.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
key = 'ot_access:test'
records[key] = json.dumps({'source': 'free-trial', 'username': 'Livia', 'su_name': 'ghost', 'revoked': False, 'trial_password_hash': 'untouched'})

def run(browser, release=False, at=now, opening=True):
    push(state, [key]); globalset(state, b'KEYS')
    push(state, ['Livia', 'ghost', hashlib.sha256(browser.encode()).hexdigest(), 'release' if release else 'claim', str(at), iso(at), iso(at + 86400000), str(now + 3600000), '1' if opening else '0'])
    globalset(state, b'ARGV')
    assert load(state, script.encode()) == 0, read(state, -1)
    assert pcall(state, 0, 1, 0, 0, None) == 0, read(state, -1)
    result = read(state, -1); settop(state, 0)
    assert not failures, failures
    return result

try:
    a = run('a'); b = run('b'); c = run('c')
    assert [a[0], b[0], c[0]] == [200, 200, 409]
    assert [a[2], b[2]] == [1, 2]
    assert json.loads(a[1])['expires_at'] == json.loads(b[1])['expires_at']
    assert run('a')[3] == 2
    assert run('unknown', True)[3] == 2
    assert run('a', True)[3] == 1
    assert run('a', opening=False)[0] == 428
    c = run('c', at=now + 60000); assert c[0] == 200 and c[3] == 2
    assert json.loads(c[1])['expires_at'] == json.loads(a[1])['expires_at']
    assert json.loads(c[1])['trial_password_hash'] == 'untouched'
    assert run('b', at=now + 86400000)[0] == 410
    r = json.loads(records[key]); r['revoked'] = True; records[key] = json.dumps(r)
    assert run('b')[0] == 403
    print('PASS Lua reale: capienza due, terzo bloccato, rientro, rilascio, scadenza immutata e revoca atomica.')
finally:
    close(state)
