"""Open, edit, save and reopen CHIRP's sample image for every radio it has one
for (vendor/chirp/tests/images), and read each one's settings.
Run: python test/all_radios.py"""
import glob, os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bridge_client import Bridge

IMAGES = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'vendor', 'chirp', 'tests', 'images')
b = Bridge()
models = b.call('models')['result']
bad_prompts = [m['id'] for m in models if not b.call('prompts', {'model': m['id']})['ok']]
print('models', len(models), 'prompt failures', bad_prompts, flush=True)
results = {k: [] for k in ('ok', 'open', 'edit', 'save', 'reopen', 'settings', 'empty', 'timeout')}
tmp = tempfile.mkdtemp()
for img in sorted(glob.glob(os.path.join(IMAGES, '*'))):
    name = os.path.basename(img)
    try:
        r = b.call('open', {'path': os.path.abspath(img)})
        if not r['ok']: results['open'].append((name, r['error'])); continue
        info = r['result']; f = info['features']
        if f['hasSettings']:
            st = b.call('getSettings')
            if not st['ok']: results['settings'].append((name, st['error']))
        mems = [m for m in info['memories'] if not m.get('empty') and not m.get('error')]
        if not mems: results['empty'].append(name); continue
        m = dict(mems[0])
        if f['nameLength']: m['name'] = 'TEST'[:f['nameLength']]
        s = b.call('setMemories', {'memories': [m] + mems[1:]})
        if not s['ok']: results['edit'].append((name, s['error'])); continue
        errs = [x for x in s['result'].get('problems', []) if x['level'] == 'error' and x['number'] == m['number']]
        if errs: results['edit'].append((name, errs[0]['messages'][0])); continue
        out = os.path.join(tmp, name)
        sv = b.call('save', {'path': out})
        if not sv['ok']: results['save'].append((name, sv['error'])); continue
        ro = b.call('open', {'path': out})
        if not ro['ok']: results['reopen'].append((name, ro['error'])); continue
        got = [x for x in ro['result']['memories'] if x['number'] == m['number']][0]
        if f['nameLength'] and got.get('name', '').strip() != m['name']:
            results['reopen'].append((name, 'name not kept: %r' % got.get('name'))); continue
        results['ok'].append(name)
    except Exception as e:
        results['timeout'].append((name, repr(e)))
        b.close(); b = Bridge()
b.close()
for k, v in results.items():
    print(k, len(v))
    if k != 'ok':
        for x in v[:60]: print('   ', x)
