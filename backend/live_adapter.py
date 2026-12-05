# RadioDock - an easy radio programmer built on CHIRP's drivers
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Adapted from LiveAdapter in CHIRP's chirp/wxui/common.py
# (copyright Dan Smith and the CHIRP contributors, GPLv3), changed by
# RadioDock contributors in 2026 to work without wxPython and to include the
# last memory slot.
"""Makes a "live" radio (one that is edited channel by channel over the
cable, such as many Icom and Kenwood radios) behave like a clone radio, so it
can be read, edited offline and sent back like the others."""
import logging

from chirp import chirp_common, errors
from chirp.drivers import generic_csv

LOG = logging.getLogger(__name__)


class LiveAdapter(generic_csv.CSVRadio):
    FILE_EXTENSION = 'img'

    def __init__(self, liveradio):
        generic_csv.CSVRadio.__init__(self, None)
        self._liveradio = liveradio
        self.VENDOR = liveradio.VENDOR
        self.MODEL = liveradio.MODEL
        self.VARIANT = liveradio.VARIANT
        self.BAUD_RATE = liveradio.BAUD_RATE
        self.HARDWARE_FLOW = liveradio.HARDWARE_FLOW
        self.WANTS_RTS = getattr(liveradio, 'WANTS_RTS', True)
        self.WANTS_DTR = getattr(liveradio, 'WANTS_DTR', True)
        self.pipe = liveradio.pipe
        self._features = self._liveradio.get_features()
        self.live_class = type(liveradio)

    def get_features(self):
        return self._features

    def set_pipe(self, pipe):
        self.pipe = pipe
        self._liveradio.pipe = pipe

    def _slots(self):
        lo, hi = self._features.memory_bounds
        return range(lo, hi + 1)

    def _status(self, i, label):
        status = chirp_common.Status()
        status.max = self._features.memory_bounds[1]
        status.cur = i
        status.msg = label
        if getattr(self, 'status_fn', None):
            self.status_fn(status)

    def sync_in(self):
        for i in self._slots():
            self.set_memory(self._liveradio.get_memory(i))
            self._status(i, 'Reading')

    def sync_out(self):
        for i in self._slots():
            mem = self.get_memory(i)
            try:
                if mem.freq == 0 or mem.empty:
                    self._liveradio.erase_memory(i)
                else:
                    self._liveradio.set_memory(mem)
            except errors.RadioError as e:
                LOG.error('memory %s: %s', i, e)
            self._status(i, 'Sending')
