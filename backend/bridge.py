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

"""Bridge between the RadioDock window and CHIRP's radio drivers.

The app talks to this process over stdin/stdout, one JSON object per line:
  request   {"id": 1, "cmd": "download", "args": {...}}
  reply     {"id": 1, "ok": true, "result": ...}  /  {"id": 1, "ok": false, "error": "..."}
  progress  {"id": 1, "event": "progress", "pct": 40, "msg": "..."}
"""
import copy
import inspect
import json
import queue
import logging
import os
import sys
import threading
import time
import traceback

# CHIRP's logger sends stdout/stderr to its debug.log when it is not run from a
# console. RadioDock needs stdout for its messages, so keep them where they are.
os.environ.setdefault('CHIRP_TESTENV', '1')
OUT = sys.stdout
# Some drivers print(); keep that off the message channel.
sys.stdout = sys.stderr

HERE = os.path.dirname(os.path.abspath(__file__))
CHIRP_DIR = os.environ.get('RADIODOCK_CHIRP') or os.path.join(HERE, '..', 'vendor', 'chirp')
sys.path.insert(0, os.path.abspath(CHIRP_DIR))
sys.path.insert(0, HERE)

import builtins  # noqa: E402
if not hasattr(builtins, '_'):
    builtins._ = lambda s: s  # CHIRP's drivers expect gettext's _()

import serial  # noqa: E402
from serial.tools import list_ports  # noqa: E402
from chirp import chirp_common, directory, errors, serialtrace  # noqa: E402
from chirp import settings as rs  # noqa: E402
from chirp.drivers import baofeng_common  # noqa: E402

logging.basicConfig(stream=sys.stderr, level=logging.WARNING,
                    format='%(levelname)s %(name)s: %(message)s')
LOG = logging.getLogger('radiodock')

directory.import_drivers()

from fixes import uv5gplus_retry  # noqa: E402
from live_adapter import LiveAdapter  # noqa: E402
uv5gplus_retry.apply()

_out_lock = threading.Lock()
CANCEL = threading.Event()  # set by a "cancel" message to stop a search


def emit(obj):
    with _out_lock:
        OUT.write(json.dumps(obj) + '\n')
        OUT.flush()


# --- Radio models -----------------------------------------------------------

# Radios people most often plug in: tried first when detecting.
POPULAR = [
    'Radioddity_UV-5G_Plus', 'Baofeng_UV-5G_Pro', 'Baofeng_UV-5R',
    'Baofeng_UV-17Pro', 'Baofeng_UV-5RM', 'Baofeng_BF-F8HP', 'Baofeng_UV-82',
    'Baofeng_GM-5RH', 'Quansheng_UV-K5', 'TIDRADIO_TD-H8', 'BTECH_GMRS-V2',
    'Baofeng_UV-5G', 'Radioddity_UV-5G', 'Retevis_H777', 'Radioddity_GA-510',
]


def class_id(cls):
    return directory.radio_class_id(cls)


def model_info(cls):
    return {
        'id': class_id(cls),
        'vendor': cls.VENDOR,
        'model': cls.MODEL,
        'variant': getattr(cls, 'VARIANT', '') or '',
        'clone': issubclass(cls, chirp_common.CloneModeRadio),
        'popular': class_id(cls) in POPULAR,
    }


def get_class(ident):
    try:
        return directory.get_radio(ident)
    except Exception:
        raise errors.RadioError('Unknown radio model: %s' % ident)


def cmd_models(args):
    out = []
    for ident, cls in directory.DRV_TO_RADIO.items():
        if (not issubclass(cls, chirp_common.Radio) or
                getattr(cls, '_DETECTED_BY', None) or
                getattr(cls, '_MINOR_VARIANT', False)):
            continue
        out.append(model_info(cls))
    out.sort(key=lambda m: (not m['popular'], m['vendor'].lower(),
                            m['model'].lower()))
    return out


# --- Serial ports ----------------------------------------------------------

CABLE_CHIPS = {
    (0x1A86, 0x7523): 'CH340', (0x1A86, 0x5523): 'CH341',
    (0x067B, 0x2303): 'Prolific', (0x0403, 0x6001): 'FTDI',
    (0x10C4, 0xEA60): 'CP210x',
}


def cmd_ports(args):
    out = []
    for p in sorted(list_ports.comports(), key=lambda p: p.device):
        chip = CABLE_CHIPS.get((p.vid, p.pid)) if p.vid else None
        out.append({
            'device': p.device,
            'description': p.description or p.device,
            'chip': chip,
            'usb': p.vid is not None,
            'likelyCable': chip is not None,
        })
    return out


def open_pipe(port, cls):
    if '://' in port:  # test doubles such as loop://
        pipe = serial.serial_for_url(port, baudrate=cls.BAUD_RATE,
                                     timeout=0.25, write_timeout=2)
        if not hasattr(pipe, 'log'):
            pipe.log = lambda message: None
        return pipe
    # CHIRP's own serial class: same as pyserial plus .log(), which some
    # drivers call (the UV-17Pro family does), and a trace file for debugging.
    pipe = serialtrace.SerialTrace(baudrate=cls.BAUD_RATE,
                                   rtscts=cls.HARDWARE_FLOW,
                                   timeout=0.25, write_timeout=2)
    pipe.rts = cls.WANTS_RTS
    pipe.dtr = cls.WANTS_DTR
    pipe.port = port
    pipe.open()
    return pipe


# --- Auto-detect ------------------------------------------------------------

def _probe_for(cls):
    """Return (key, fn) to say hello to this kind of radio, or None.

    fn(pipe) returns True when the radio answered as this kind. It only uses
    the driver's own handshake (no memory is read or written).
    """
    mod = sys.modules.get(cls.__module__)
    if 'detect_from_serial' in vars(cls):
        def fn(pipe, cls=cls):
            try:
                found = cls.detect_from_serial(pipe)
            except NotImplementedError:
                return None
            return found or cls
        return ('dfs', cls.__module__, class_id(cls)), fn

    idents = getattr(cls, '_idents', None) or getattr(cls, '_magic', None)
    if not isinstance(idents, (list, tuple)) or not idents or \
            not isinstance(idents[0], bytes):
        return None
    ident_fn = getattr(mod, '_do_ident', None)
    if ident_fn is None and issubclass(cls, baofeng_common.BaofengCommonHT):
        ident_fn = baofeng_common._do_ident
    if ident_fn is None:
        return None
    params = list(inspect.signature(ident_fn).parameters)
    key = (cls.__module__, cls.BAUD_RATE, tuple(idents),
           getattr(cls, '_fingerprint', None))

    def fn(pipe, cls=cls):
        radio = cls(None)
        radio.set_pipe(pipe) if hasattr(radio, 'set_pipe') else None
        radio.pipe = pipe
        if len(params) == 1:
            ident_fn(radio)
            return cls
        target = pipe if params[0] in ('serial', 'pipe', 'ser') else radio
        for magic in idents:
            try:
                ident_fn(target, magic)
                return cls
            except errors.RadioError:
                continue
        return None
    return key, fn


def cmd_detect(args, rid):
    port = args['port']
    groups = {}
    order = []
    for ident, cls in directory.DRV_TO_RADIO.items():
        if not issubclass(cls, chirp_common.CloneModeRadio):
            continue
        if getattr(cls, '_DETECTED_BY', None):
            continue
        try:
            probe = _probe_for(cls)
        except Exception:
            probe = None
        if not probe:
            continue
        key, fn = probe
        if key not in groups:
            groups[key] = {'fn': fn, 'classes': [], 'cls': cls}
            order.append(key)
        groups[key]['classes'].append(cls)

    def rank(key):
        ids = [class_id(c) for c in groups[key]['classes']]
        best = min([POPULAR.index(i) for i in ids if i in POPULAR] or [999])
        return best
    order.sort(key=rank)

    weak = None
    CANCEL.clear()
    for n, key in enumerate(order):
        if CANCEL.is_set():
            return {'found': False, 'cancelled': True, 'candidates': []}
        g = groups[key]
        label = '%s %s' % (g['cls'].VENDOR, g['cls'].MODEL)
        emit({'id': rid, 'event': 'progress',
              'pct': int(100 * n / len(order)),
              'msg': 'Asking: are you a %s?' % label})
        pipe = None
        try:
            pipe = open_pipe(port, g['cls'])
            found = g['fn'](pipe)
        except serial.SerialException as e:
            raise errors.RadioError('Could not open %s: %s' % (port, e))
        except Exception as e:
            LOG.debug('probe %s failed: %s', label, e)
            found = None
        finally:
            if pipe:
                try:
                    pipe.close()
                except Exception:
                    pass
        if found and _is_weak(found):
            # e.g. "UV-K5 (unsupported firmware)": any reply at all gives
            # this, so only use it if nothing better answers.
            weak = weak or (found, g)
            found = None
        if found:
            classes = g['classes']
            if found not in classes:
                classes = [found] + classes
            else:
                classes = [found] + [c for c in classes if c is not found]
            # Same handshake can mean several models: popular first.
            classes.sort(key=lambda c: (
                c is not found and class_id(c) not in POPULAR,
                POPULAR.index(class_id(c)) if class_id(c) in POPULAR else 999))
            return {'found': True,
                    'candidates': [model_info(c) for c in classes]}
        time.sleep(0.3)
    if weak:
        found, g = weak
        return {'found': True, 'unsure': True,
                'candidates': [model_info(c) for c in [found] + [
                    c for c in g['classes'] if c is not found]]}
    return {'found': False, 'candidates': []}


def _is_weak(cls):
    text = ('%s %s' % (getattr(cls, 'VARIANT', ''), cls.__name__)).lower()
    return 'unsupported' in text or 'restricted' in text


def _clean(text):
    return ' '.join(str(text).split()) if text else None


def cmd_prompts(args):
    cls = get_class(args['model'])
    try:
        p = cls.get_prompts()
    except Exception:
        p = chirp_common.RadioPrompts()
    return {
        'info': _clean(p.info),
        'experimental': _clean(p.experimental),
        'preDownload': _clean(p.pre_download),
        'preUpload': _clean(p.pre_upload),
        'live': issubclass(cls, chirp_common.LiveRadio),
    }


# --- The open radio ---------------------------------------------------------

STATE = {'radio': None, 'path': None}


def features(radio):
    rf = radio.get_features()
    lo, hi = rf.memory_bounds
    return {
        'memoryBounds': [lo, hi],
        'nameLength': rf.valid_name_length if rf.has_name else 0,
        'nameChars': rf.valid_characters,
        'bands': [[int(a), int(b)] for a, b in rf.valid_bands],
        'modes': list(rf.valid_modes),
        'tmodes': list(rf.valid_tmodes),
        'duplexes': list(rf.valid_duplexes),
        'power': [str(p) for p in rf.valid_power_levels],
        'tones': list(rf.valid_tones),
        'dtcsCodes': list(rf.valid_dtcs_codes),
        'hasCtone': rf.has_ctone,
        'hasDtcs': rf.has_dtcs,
        'hasSettings': rf.has_settings,
    }


def mem_to_dict(m):
    return {
        'number': m.number,
        'empty': bool(m.empty),
        'name': (m.name or '').rstrip(),
        'freq': int(m.freq or 0),
        'duplex': m.duplex,
        'offset': int(m.offset or 0),
        'tmode': m.tmode,
        'rtone': m.rtone,
        'ctone': m.ctone,
        'dtcs': m.dtcs,
        'rxDtcs': m.rx_dtcs,
        'dtcsPolarity': m.dtcs_polarity,
        'crossMode': m.cross_mode,
        'mode': m.mode,
        'power': str(m.power) if m.power is not None else None,
        'skip': m.skip,
        'comment': getattr(m, 'comment', '') or '',
        'immutable': list(getattr(m, 'immutable', []) or []),
    }


def radio_info():
    radio = STATE['radio']
    if radio is None:
        return None
    rf = radio.get_features()
    lo, hi = rf.memory_bounds
    mems = []
    for n in range(lo, hi + 1):
        try:
            mems.append(mem_to_dict(radio.get_memory(n)))
        except Exception as e:
            LOG.warning('memory %s: %s', n, e)
            mems.append({'number': n, 'empty': True, 'error': str(e)})
    return {
        'model': model_info(type(radio)),
        'path': STATE['path'],
        'features': features(radio),
        'memories': mems,
    }


def _status_cb(rid, label):
    def cb(status):
        pct = int(100 * status.cur / status.max) if status.max else 0
        emit({'id': rid, 'event': 'progress', 'pct': pct,
              'msg': label})
    return cb


def cmd_download(args, rid):
    cls = get_class(args['model'])
    pipe = open_pipe(args['port'], cls)
    try:
        try:
            cls = cls.detect_from_serial(pipe)
        except NotImplementedError:
            pass
        radio = cls(pipe)
        if isinstance(radio, chirp_common.LiveRadio):
            # Edited channel by channel: copy it all into an offline copy.
            radio = LiveAdapter(radio)
        radio.status_fn = _status_cb(rid, 'Reading from radio')
        radio.sync_in()
    finally:
        try:
            pipe.close()
        except Exception:
            pass
    STATE['radio'] = radio
    STATE['path'] = None
    backup = None
    if args.get('backupDir'):
        os.makedirs(args['backupDir'], exist_ok=True)
        name = '%s_%s_%s.%s' % (radio.VENDOR, radio.MODEL,
                                time.strftime('%Y%m%d-%H%M%S'),
                                radio.FILE_EXTENSION)
        backup = os.path.join(args['backupDir'], name.replace(' ', '-'))
        radio.save(backup)
    info = radio_info()
    info['backup'] = backup
    return info


def cmd_upload(args, rid):
    radio = STATE['radio']
    if radio is None:
        raise errors.RadioError('Nothing is open to send')
    if not hasattr(radio, 'sync_out') or (
            not isinstance(radio, (chirp_common.CloneModeRadio, LiveAdapter))):
        raise errors.RadioError('This file can be edited and saved, but not '
                                'sent to a radio. Read the radio first.')
    old = getattr(radio, 'pipe', None)
    baud = getattr(old, 'baudrate', None) or radio.BAUD_RATE
    pipe = open_pipe(args['port'], radio)
    try:
        radio.set_pipe(pipe)
        # Radios that switch speed while cloning want the speed they ended
        # on (same as CHIRP does).
        try:
            radio.pipe.baudrate = baud
        except Exception:
            pass
        radio.status_fn = _status_cb(rid, 'Sending to radio')
        radio.sync_out()
    finally:
        try:
            pipe.close()
        except Exception:
            pass
    return {'done': True}


def cmd_open(args):
    radio = directory.get_radio_by_image(args['path'])
    STATE['radio'] = radio
    STATE['path'] = args['path']
    return radio_info()


def cmd_save(args):
    radio = STATE['radio']
    if radio is None:
        raise errors.RadioError('Nothing is open to save')
    radio.save(args['path'])
    STATE['path'] = args['path']
    return {'path': args['path']}


def cmd_info(args):
    return radio_info()


def _apply(radio, m, d):
    """Copy the window's channel onto a CHIRP memory, leaving alone any field
    the radio locks (fixed GMRS/FRS channels, fixed offsets...)."""
    rf = radio.get_features()
    locked = set(getattr(m, 'immutable', []) or [])

    def put(field, value):
        if field not in locked and getattr(m, field, None) != value:
            setattr(m, field, value)

    put('empty', False)
    put('freq', int(d['freq']))
    if 'name' in d and rf.has_name:
        put('name', d['name'])
    for src, dst in (('duplex', 'duplex'), ('tmode', 'tmode'),
                     ('mode', 'mode'), ('skip', 'skip'),
                     ('crossMode', 'cross_mode'),
                     ('dtcsPolarity', 'dtcs_polarity')):
        if src in d and d[src] is not None:
            put(dst, d[src])
    for src, dst in (('rtone', 'rtone'), ('ctone', 'ctone')):
        if d.get(src) is not None:
            put(dst, float(d[src]))
    for src, dst in (('dtcs', 'dtcs'), ('rxDtcs', 'rx_dtcs'),
                     ('offset', 'offset')):
        if d.get(src) is not None:
            put(dst, int(d[src]))
    if d.get('power') and rf.valid_power_levels:
        for p in rf.valid_power_levels:
            if str(p) == d['power']:
                put('power', p)
                break
    if 'comment' in d and hasattr(m, 'comment'):
        put('comment', d['comment'])


def cmd_set_memories(args):
    """Replace the channel list: args.memories is the whole list in order."""
    radio = STATE['radio']
    if radio is None:
        raise errors.RadioError('Nothing is open')
    rf = radio.get_features()
    lo, hi = rf.memory_bounds
    wanted = {int(d['number']): d for d in args['memories']}
    problems = []
    for n in range(lo, hi + 1):
        d = wanted.get(n)
        cur = radio.get_memory(n)
        if not d or d.get('empty'):
            if not cur.empty:
                radio.erase_memory(n)
            continue
        before = mem_to_dict(cur)
        if all(before.get(k) == v for k, v in d.items() if k in before):
            continue  # unchanged: leave it exactly as the radio had it
        m = cur.dupe() if hasattr(cur, 'dupe') else cur
        m.number = n
        _apply(radio, m, d)
        msgs = radio.validate_memory(m)
        errs = [str(x) for x in msgs
                if isinstance(x, chirp_common.ValidationError)]
        warns = [str(x) for x in msgs
                 if not isinstance(x, chirp_common.ValidationError)]
        if errs:
            problems.append({'number': n, 'level': 'error',
                             'messages': errs})
            continue
        if warns:
            problems.append({'number': n, 'level': 'warning',
                             'messages': warns})
        radio.set_memory(m)
    info = radio_info()
    info['problems'] = problems
    return info


def cmd_check(args):
    """Validate one channel without changing anything."""
    radio = STATE['radio']
    if radio is None:
        return []
    m = radio.get_memory(int(args['number']))
    m = m.dupe() if hasattr(m, 'dupe') else m
    _apply(radio, m, args)
    return [{'level': 'error' if isinstance(x, chirp_common.ValidationError)
             else 'warning', 'message': str(x)}
            for x in radio.validate_memory(m)]


# --- Radio settings (everything besides channels) ---------------------------

def _value_dict(v, index):
    d = {'index': index, 'mutable': bool(v.get_mutable())}
    try:
        cur = v.get_value()
    except Exception:
        cur = None
    if isinstance(v, rs.RadioSettingValueBoolean):
        d.update(type='bool', value=bool(cur))
    elif isinstance(v, rs.RadioSettingValueList):
        d.update(type='list', value=str(cur), options=[str(o) for o in v.get_options()])
    elif isinstance(v, rs.RadioSettingValueInteger):
        d.update(type='int', value=int(cur) if cur is not None else None,
                 min=v.get_min(), max=v.get_max(), step=v.get_step())
    elif isinstance(v, rs.RadioSettingValueFloat):
        d.update(type='float', value=float(cur) if cur is not None else None,
                 min=v.get_min(), max=v.get_max())
    elif isinstance(v, rs.RadioSettingValueString):
        d.update(type='text', value='' if cur is None else str(cur),
                 maxlength=getattr(v, '_maxlength', None))
    else:
        d.update(type='text', value='' if cur is None else str(cur), mutable=False)
    return d


def _walk_settings(group, prefix, index):
    out = []
    for el in group.values():
        sid = prefix + '/' + el.get_name()
        if isinstance(el, rs.RadioSetting):
            index[sid] = el
            values = list(el) if len(el) > 1 else [el.value]
            item = {'kind': 'setting', 'id': sid,
                    'name': el.get_shortname() or el.get_name(),
                    'doc': ' '.join((el.__doc__ or '').split()) or None,
                    'values': [_value_dict(v, i) for i, v in enumerate(values)]}
            if getattr(el, '_warning_text', None):
                item['warning'] = ' '.join(str(el._warning_text).split())
                item['safeValue'] = el._safe_value
            out.append(item)
        elif isinstance(el, rs.RadioSettingGroup):
            out.append({'kind': 'group', 'id': sid,
                        'name': el.get_shortname() or el.get_name(),
                        'items': _walk_settings(el, sid, index)})
    return out


def _settings_tree(radio):
    if not radio.get_features().has_settings:
        return []
    settings = radio.get_settings()
    STATE['settings'] = settings
    STATE['settingIndex'] = index = {}
    tree = []
    for g in settings:
        sid = g.get_name()
        tree.append({'kind': 'group', 'id': sid,
                     'name': g.get_shortname() or g.get_name(),
                     'items': _walk_settings(g, sid, index)})
    return tree


def cmd_get_settings(args):
    radio = STATE['radio']
    if radio is None:
        raise errors.RadioError('Nothing is open')
    return _settings_tree(radio)


def _remove_dead(root):
    for e in list(root.values()):
        if isinstance(e, rs.RadioSetting):
            for v in e:
                if not v.get_mutable() or not getattr(v, 'initialized', True):
                    del root[e]
                    break
        elif isinstance(e, rs.RadioSettingGroup):
            _remove_dead(e)


def cmd_set_settings(args):
    """args.changes: [{id, index, value}]. Applies them and returns the tree
    again (one setting can change the choices of another)."""
    radio = STATE['radio']
    if radio is None or not STATE.get('settings'):
        raise errors.RadioError('Nothing is open')
    for ch in args['changes']:
        el = STATE['settingIndex'].get(ch['id'])
        if el is None:
            raise errors.RadioError('Unknown setting %s' % ch['id'])
        values = list(el) if len(el) > 1 else [el.value]
        v = values[int(ch.get('index', 0))]
        val = ch['value']
        if isinstance(v, rs.RadioSettingValueBoolean):
            val = bool(val)
        elif isinstance(v, rs.RadioSettingValueList):
            val = str(val)
        elif isinstance(v, rs.RadioSettingValueInteger):
            val = int(val)
        elif isinstance(v, rs.RadioSettingValueFloat):
            val = float(val)
        else:
            val = str(val)
        try:
            v.set_value(val)
        except Exception as e:
            raise errors.RadioError('%s: %s' % (el.get_shortname() or el.get_name(), e))
    settings = copy.deepcopy(STATE['settings'])
    for g in settings:
        _remove_dead(g)
    radio.set_settings(settings)
    return _settings_tree(radio)


COMMANDS = {
    'models': cmd_models, 'ports': cmd_ports, 'open': cmd_open,
    'save': cmd_save, 'info': cmd_info, 'setMemories': cmd_set_memories,
    'check': cmd_check, 'prompts': cmd_prompts,
    'getSettings': cmd_get_settings, 'setSettings': cmd_set_settings,
}
WITH_ID = {'detect': cmd_detect, 'download': cmd_download,
           'upload': cmd_upload}


def friendly(e):
    msg = str(e) or e.__class__.__name__
    if isinstance(e, serial.SerialException):
        if 'PermissionError' in msg or 'Access is denied' in msg:
            return ('The cable is busy. Close CHIRP or any other radio '
                    'program and try again.')
        return 'Could not open the cable port (%s).' % msg
    if isinstance(e, errors.RadioNoContactLikelyK1) or \
            'No response' in msg or 'did not respond' in msg.lower():
        return ('The radio did not answer. Check that it is turned on, the '
                'cable is pushed all the way in, and the volume knob is up.')
    return msg


def handle(line):
    try:
        req = json.loads(line)
    except ValueError:
        return
    rid = req.get('id')
    cmd = req.get('cmd')
    args = req.get('args') or {}
    try:
        if cmd in COMMANDS:
            result = COMMANDS[cmd](args)
        elif cmd in WITH_ID:
            result = WITH_ID[cmd](args, rid)
        elif cmd == 'ping':
            result = {'pong': True, 'drivers': len(directory.DRV_TO_RADIO)}
        else:
            raise ValueError('Unknown command %r' % cmd)
        emit({'id': rid, 'ok': True, 'result': result})
    except Exception as e:
        LOG.error(traceback.format_exc())
        emit({'id': rid, 'ok': False, 'error': friendly(e)})


def main():
    OUT.reconfigure(encoding='utf-8')
    sys.stdin.reconfigure(encoding='utf-8')
    emit({'event': 'ready', 'drivers': len(directory.DRV_TO_RADIO)})
    # Messages are read on their own thread so "cancel" gets through while
    # a long job (like finding the radio) is running.
    jobs = queue.Queue()

    def reader():
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                req = json.loads(line)
            except ValueError:
                continue
            if req.get('cmd') == 'cancel':
                CANCEL.set()
                emit({'id': req.get('id'), 'ok': True, 'result': True})
            else:
                jobs.put(line)
        jobs.put(None)
    threading.Thread(target=reader, daemon=True).start()
    while True:
        line = jobs.get()
        if line is None:
            break
        handle(line)


if __name__ == '__main__':
    main()
