"""Smoke test for the bridge: python test/bridge_smoke.py <plus.img> <pro.img>"""
import json, os, subprocess, sys, tempfile, time
HERE = os.path.dirname(os.path.abspath(__file__))
p = subprocess.Popen([sys.executable, os.path.join(HERE, '..', 'backend', 'bridge.py')],
                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding='utf-8')
def call(cmd, args=None, i=[0]):
    i[0] += 1
    p.stdin.write(json.dumps({'id': i[0], 'cmd': cmd, 'args': args or {}}) + '\n'); p.stdin.flush()
    while True:
        o = json.loads(p.stdout.readline())
        if o.get('id') == i[0] and 'event' not in o: return o
print(json.loads(p.stdout.readline()))
m = call('models'); assert m['ok'], m; print('models', len(m['result']), [x['id'] for x in m['result'][:6]])
for img in sys.argv[1:]:
    r = call('open', {'path': img}); assert r['ok'], r; r = r['result']
    mems = [x for x in r['memories'] if not x['empty']]
    print(r['model']['id'], len(mems), [x['name'] for x in mems])
    lo = r['features']['memoryBounds'][0]
    mems[1]['name'] = 'MAINX'
    mems.append(dict(mems[2], number=lo + 20, name='NEWONE', freq=462650000))
    mems.append(dict(mems[2], number=lo + 21, name='BADFREQ', freq=900000000))
    s = call('setMemories', {'memories': mems}); assert s['ok'], s
    print(' problems', s['result']['problems'])
    out = os.path.join(tempfile.gettempdir(), 'rd_roundtrip.img')
    assert call('save', {'path': out})['ok']
    r = call('open', {'path': out})['result']
    names = [x['name'] for x in r['memories'] if not x['empty']]
    assert 'MAINX' in names and 'NEWONE' in names and 'BADFREQ' not in names, names
    print(' roundtrip ok', names)
t = time.time(); d = call('detect', {'port': 'loop://'}); print('detect on loopback', d, round(time.time() - t, 1), 's')
p.stdin.close()
