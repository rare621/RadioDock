"""Tiny client for talking to the bridge in tests (with a timeout per call)."""
import json, os, queue, subprocess, sys, threading
HERE = os.path.dirname(os.path.abspath(__file__))


class Bridge:
    def __init__(self):
        self.p = subprocess.Popen([sys.executable, os.path.join(HERE, '..', 'backend', 'bridge.py')],
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=open(os.path.join(HERE, "bridge_stderr.log"), "w"),
                                  text=True, encoding='utf-8')
        self.q = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()
        self.n = 0
        self.ready = self.q.get(timeout=120)

    def _read(self):
        for line in self.p.stdout:
            self.q.put(json.loads(line))
        self.q.put(None)

    def call(self, cmd, args=None, timeout=60):
        self.n += 1
        self.p.stdin.write(json.dumps({'id': self.n, 'cmd': cmd, 'args': args or {}}) + '\n')
        self.p.stdin.flush()
        while True:
            o = self.q.get(timeout=timeout)
            if o is None:
                raise RuntimeError('bridge stopped during %s' % cmd)
            if o.get('id') == self.n and 'event' not in o:
                return o

    def close(self):
        try:
            self.p.stdin.close()
            self.p.wait(10)
        except Exception:
            self.p.kill()
