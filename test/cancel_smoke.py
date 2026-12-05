"""Start a search on a test port, cancel it, check it stops quickly."""
import json, os, sys, threading, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bridge_client import Bridge
b = Bridge()
b.n += 1
b.p.stdin.write(json.dumps({'id': b.n, 'cmd': 'detect', 'args': {'port': 'loop://'}}) + '\n'); b.p.stdin.flush()
time.sleep(1.5)
t = time.time()
b.p.stdin.write(json.dumps({'id': 999, 'cmd': 'cancel'}) + '\n'); b.p.stdin.flush()
got = {}
while len(got) < 2:
    o = b.q.get(timeout=30)
    if o and 'event' not in o: got[o['id']] = o
print('cancel ack', got[999]['ok'], 'detect result', got[b.n]['result'], 'stopped in %.1fs' % (time.time() - t))
b.close()
