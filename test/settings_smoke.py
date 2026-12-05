"""Change one setting on each image and check it sticks after save + reopen.
python test/settings_smoke.py a.img b.img"""
import os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bridge_client import Bridge


def flat(items, out=None):
    out = [] if out is None else out
    for it in items:
        if it['kind'] == 'group': flat(it['items'], out)
        else: out.append(it)
    return out


b = Bridge()
for img in sys.argv[1:]:
    assert b.call('open', {'path': img})['ok']
    t = b.call('getSettings'); assert t['ok'], t
    items = flat(t['result'])
    print(os.path.basename(img), [g['name'] for g in t['result']], len(items), 'settings')
    voice = [x for x in items if 'voice' in (x['name'] + x['id']).lower() and x['values'][0]['mutable']]
    v = voice[0]; val = v['values'][0]
    new = [o for o in val['options'] if o != val['value']][0] if val['type'] == 'list' else (not val['value'])
    r = b.call('setSettings', {'changes': [{'id': v['id'], 'index': 0, 'value': new}]}); assert r['ok'], r
    out = os.path.join(tempfile.gettempdir(), 'rd_settings.img')
    assert b.call('save', {'path': out})['ok']
    assert b.call('open', {'path': out})['ok']
    got = [x for x in flat(b.call('getSettings')['result']) if x['id'] == v['id']][0]['values'][0]['value']
    print('  %s: %r -> %r, after reopen %r' % (v['name'], val['value'], new, got))
    assert got == new
b.close()
