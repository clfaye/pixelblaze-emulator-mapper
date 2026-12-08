"""WiFi passwords the user asked to remember, kept in Windows Credential Manager (the encrypted store Windows uses for
its own saved passwords), never in this app's files, logs or backups.

Only the Python side reads them, to send to a Pixelblaze; the page only learns whether one is saved for a network.
On other systems nothing is remembered (``available()`` is False).
"""

from __future__ import annotations

import ctypes
import sys
from ctypes import wintypes
from typing import Any

_WIN: Any = ctypes  # WinDLL and WinError exist on Windows only (typed that way, so mypy on Linux would object)
_PREFIX = "PixelblazeEmulatorMapper/wifi/"
_CRED_TYPE_GENERIC = 1
_CRED_PERSIST_LOCAL_MACHINE = 2


class _CREDENTIAL(ctypes.Structure):
    _fields_ = [
        ("Flags", wintypes.DWORD),
        ("Type", wintypes.DWORD),
        ("TargetName", wintypes.LPWSTR),
        ("Comment", wintypes.LPWSTR),
        ("LastWritten", wintypes.FILETIME),
        ("CredentialBlobSize", wintypes.DWORD),
        ("CredentialBlob", ctypes.POINTER(ctypes.c_ubyte)),
        ("Persist", wintypes.DWORD),
        ("AttributeCount", wintypes.DWORD),
        ("Attributes", ctypes.c_void_p),
        ("TargetAlias", wintypes.LPWSTR),
        ("UserName", wintypes.LPWSTR),
    ]


def available() -> bool:
    return sys.platform == "win32"


def _api() -> Any:
    return _WIN.WinDLL("advapi32", use_last_error=True)


def _target(ssid: str) -> str:
    return _PREFIX + ssid


def save(ssid: str, password: str) -> None:
    """Remember ``password`` for the network ``ssid`` (replacing any saved one)."""
    if not available():
        raise OSError("Remembering passwords needs Windows Credential Manager.")
    blob = password.encode("utf-8")
    buf = (ctypes.c_ubyte * len(blob)).from_buffer_copy(blob)
    cred = _CREDENTIAL()
    cred.Type = _CRED_TYPE_GENERIC
    cred.TargetName = _target(ssid)
    cred.Comment = "WiFi password for Pixelblazes (Pixelblaze Emulator Mapper)"
    cred.CredentialBlobSize = len(blob)
    cred.CredentialBlob = ctypes.cast(buf, ctypes.POINTER(ctypes.c_ubyte))
    cred.Persist = _CRED_PERSIST_LOCAL_MACHINE
    cred.UserName = ssid
    if not _api().CredWriteW(ctypes.byref(cred), 0):
        raise _WIN.WinError(_WIN.get_last_error())


def load(ssid: str) -> str | None:
    """The remembered password for ``ssid``, or None."""
    if not available():
        return None
    api = _api()
    ptr = ctypes.POINTER(_CREDENTIAL)()
    if not api.CredReadW(_target(ssid), _CRED_TYPE_GENERIC, 0, ctypes.byref(ptr)):
        return None
    try:
        c = ptr.contents
        return bytes(c.CredentialBlob[: c.CredentialBlobSize]).decode("utf-8")
    finally:
        api.CredFree(ptr)


def has(ssid: str) -> bool:
    return load(ssid) is not None


def forget(ssid: str) -> None:
    if available():
        _api().CredDeleteW(_target(ssid), _CRED_TYPE_GENERIC, 0)
