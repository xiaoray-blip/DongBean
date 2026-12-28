"""No microphone access in these tests. Native functions are replaced before capture."""
import contextlib
import ctypes
from io import StringIO
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import voice22


class FakeDriver:
    def __init__(self, rc=0):
        self.calls = []
        self.rc = rc
        self.header = None

    def __getattr__(self, name):
        def function(*args):
            self.calls.append(name)
            if name == "waveInOpen":
                return self.rc
            if name == "waveInAddBuffer":
                self.header = args[1]._obj
            if name == "PeekNamedPipe":
                args[4]._obj.value = 1  # simulated stop from trusted parent
            if name == "waveInReset":
                self.header.used = 32000
            return 1 if name == "PeekNamedPipe" else 0

        return function


@unittest.skipUnless(os.name == "nt", "WinMM is Windows-only")
class Voice(unittest.TestCase):
    def test_driver_release_and_bounded_recording(self):
        driver = FakeDriver()
        output = StringIO()
        with patch.object(ctypes, "WinDLL", return_value=driver), contextlib.redirect_stdout(output):
            self.assertEqual(len(voice22.capture()), 32000)
        self.assertEqual(len(output.getvalue().splitlines()), 2)
        self.assertEqual(driver.calls[-3:], ["waveInReset", "waveInUnprepareHeader", "waveInClose"])
        self.assertEqual(driver.header.size, 16000 * 2 * 8)
        self.assertEqual(ctypes.sizeof(voice22.Format), 18)
        self.assertEqual(ctypes.sizeof(voice22.WaveHeader), 48 if ctypes.sizeof(ctypes.c_void_p) == 8 else 32)

    def test_failed_open_does_not_start_capture(self):
        driver = FakeDriver(1)
        with patch.object(ctypes, "WinDLL", return_value=driver), self.assertRaises(voice22.VoiceError):
            voice22.capture()
        self.assertEqual(driver.calls, ["waveInOpen"])

    def test_no_grant(self):
        out = StringIO()
        with patch.object(os, "read", return_value=b""), patch.object(voice22, "capture") as capture:
            with contextlib.redirect_stdout(out):
                voice22.main()
        self.assertIn("error", json.loads(out.getvalue()))
        capture.assert_not_called()


if __name__ == "__main__":
    unittest.main()
