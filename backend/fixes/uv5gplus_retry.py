# RadioDock - an easy radio programmer built on CHIRP's drivers
# Copyright (C) 2026 RadioDock contributors
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

"""Retry fix for the Baofeng UV-17Pro driver family (UV-5G Plus, GM-5RH...).

Some of these radios drop bytes from a 68-byte block reply, and CHIRP then
fails with "not the amount of data we want". This wraps the driver's serial
pipe so each block request is retried when the reply comes back short.

CHIRP's driver files are not changed: the patch is applied at runtime, in
this app only.
"""
import logging
import time

from chirp.drivers import baofeng_uv17Pro as _drv

LOG = logging.getLogger(__name__)

REQUEST_DELAY = 0.015   # pause before each block request/write
RETRIES = 8


class RetryPipe:
    def __init__(self, pipe):
        object.__setattr__(self, '_p', pipe)
        object.__setattr__(self, '_buf', b'')
        object.__setattr__(self, 'retries', 0)

    def __getattr__(self, name):
        return getattr(self._p, name)

    def __setattr__(self, name, value):
        setattr(self._p, name, value)

    def _flush(self):
        for meth in ('reset_input_buffer', 'flushInput'):
            f = getattr(self._p, meth, None)
            if f:
                try:
                    f()
                except Exception:
                    pass
                return

    def _read_exact(self, n, timeout):
        end = time.time() + timeout
        out = b''
        while len(out) < n and time.time() < end:
            chunk = self._p.read(n - len(out))
            if chunk:
                out += chunk
        return out

    def write(self, data):
        data = bytes(data)
        # Block read request: b'R' + addr(2) + length(1); the reply echoes the
        # 4-byte header followed by `length` bytes of data.
        if len(data) == 4 and data[:1] == b'R':
            want = 4 + data[3]
            resp = b''
            for attempt in range(RETRIES):
                if attempt:
                    object.__setattr__(self, 'retries', self.retries + 1)
                    LOG.warning('Short reply for %s (%d/%d bytes), retry %d',
                                data.hex(), len(resp), want, attempt)
                    time.sleep(0.4)
                    self._flush()
                time.sleep(REQUEST_DELAY)
                self._p.write(data)
                resp = self._read_exact(want, 1.0)
                if len(resp) == want and resp[:4] == data:
                    break
            object.__setattr__(self, '_buf', self._buf + resp)
            return len(data)
        if data[:1] == b'W' and len(data) > 4:
            time.sleep(REQUEST_DELAY)
        return self._p.write(data)

    def read(self, n=1):
        if self._buf:
            out = self._buf[:n]
            object.__setattr__(self, '_buf', self._buf[n:])
            if len(out) < n:
                out += self._p.read(n - len(out))
            return out
        return self._p.read(n)


def _wrap(orig, label):
    if getattr(orig, '_retry_patched', False):
        return orig

    def wrapped(radio, *args, **kwargs):
        real = radio.pipe
        if isinstance(real, RetryPipe):
            return orig(radio, *args, **kwargs)
        radio.pipe = RetryPipe(real)
        try:
            return orig(radio, *args, **kwargs)
        finally:
            radio.pipe = real
    wrapped._retry_patched = True
    wrapped.__name__ = getattr(orig, '__name__', label)
    return wrapped


def apply():
    for name in ('_download', '_upload'):
        if hasattr(_drv, name):
            setattr(_drv, name, _wrap(getattr(_drv, name), name))
    for cls in list(vars(_drv).values()):
        if (isinstance(cls, type) and hasattr(cls, 'sync_in') and
                getattr(cls, '__module__', '') == _drv.__name__):
            for meth in ('sync_in', 'sync_out'):
                if meth in vars(cls):
                    setattr(cls, meth, _wrap(vars(cls)[meth],
                                             cls.__name__ + '.' + meth))
