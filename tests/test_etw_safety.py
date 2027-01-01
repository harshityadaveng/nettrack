"""Regression tests for native Windows ETW ctypes safety (NT-002)."""

from __future__ import annotations

import ctypes
import sys
import threading
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

if "psutil" not in sys.modules:
    sys.modules["psutil"] = types.ModuleType("psutil")

from app_monitor import (  # noqa: E402
    _WindowsETWCollector,
    _build_event_trace_logfilew_class,
    _configure_etw_advapi32,
)


class _DummyFn:
    def __init__(self) -> None:
        self.argtypes = None
        self.restype = None


class _DummyAdvapi32:
    def __init__(self) -> None:
        for name in ("StartTraceW", "ControlTraceW", "EnableTraceEx2", "OpenTraceW", "ProcessTrace", "CloseTrace"):
            setattr(self, name, _DummyFn())


class EtwCtypesSafetyTests(unittest.TestCase):
    def test_configure_advapi32_sets_exact_64bit_signatures(self) -> None:
        dll = _DummyAdvapi32()
        _configure_etw_advapi32(dll)
        self.assertIs(dll.OpenTraceW.restype, ctypes.c_uint64)
        self.assertEqual(dll.OpenTraceW.argtypes, [ctypes.c_void_p])
        self.assertIs(dll.StartTraceW.restype, ctypes.c_uint32)
        self.assertIs(dll.ControlTraceW.restype, ctypes.c_uint32)
        self.assertIs(dll.EnableTraceEx2.restype, ctypes.c_uint32)
        self.assertIs(dll.ProcessTrace.restype, ctypes.c_uint32)
        self.assertIs(dll.CloseTrace.restype, ctypes.c_uint32)
        self.assertEqual(dll.CloseTrace.argtypes, [ctypes.c_uint64])

    def test_event_trace_logfilew_abi_layout(self) -> None:
        cls = _build_event_trace_logfilew_class()
        if ctypes.sizeof(ctypes.c_void_p) == 8:
            self.assertEqual(ctypes.sizeof(cls), 448)
            self.assertEqual(cls.CurrentEvent.offset, 32)
            self.assertEqual(cls.LogfileHeader.offset, 120)
            self.assertEqual(cls.EventRecordCallback.offset, 424)
            self.assertEqual(cls.Context.offset, 440)
        else:
            self.assertEqual(cls.CurrentEvent.size, 80)
            self.assertEqual(cls.LogfileHeader.size, 264)

    def test_stop_joins_etw_thread(self) -> None:
        collector = _WindowsETWCollector()
        finished = threading.Event()

        def worker() -> None:
            collector._stop_event.wait(timeout=2.0)
            finished.set()

        t = threading.Thread(target=worker, daemon=True)
        t.start()
        collector._thread = t
        collector.stop()
        self.assertTrue(finished.is_set())
        self.assertIsNone(collector._thread)


if __name__ == "__main__":
    unittest.main()
