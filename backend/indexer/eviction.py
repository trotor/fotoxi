import asyncio
import logging
from pathlib import Path

logger = logging.getLogger(__name__)


def is_cloud_path(path: Path) -> bool:
    """Check if a path is stored in a macOS File Provider cloud service.

    Args:
        path: The file path to check.

    Returns:
        True if the path contains 'Library/CloudStorage', False otherwise.
    """
    return "Library/CloudStorage" in str(path)


def is_icloud_path(path: Path) -> bool:
    """Check if a path is an iCloud Drive (Apple CloudDocs) file.

    Only iCloud Drive files can be evicted with ``brctl``. Third-party File
    Provider services (OneDrive, Google Drive, Dropbox) under
    ``~/Library/CloudStorage`` are *not* CloudDocs libraries and ``brctl evict``
    will always fail for them with "Path is outside of any CloudDocs app
    library, will never sync".

    Args:
        path: The file path to check.

    Returns:
        True if the path is an iCloud Drive file, False otherwise.
    """
    s = str(path)
    return "Mobile Documents/com~apple~CloudDocs" in s or "CloudStorage/iCloud" in s


async def evict_file(path: Path) -> bool:
    """Evict an iCloud Drive file to free local disk space using brctl.

    ``brctl`` only manages Apple CloudDocs (iCloud Drive). For any other path —
    a local file or a third-party cloud provider — this is a no-op that returns
    False, because there is nothing brctl can evict.

    Args:
        path: The file path to evict.

    Returns:
        True only if the file was actually evicted via brctl, False otherwise.
    """
    if not is_icloud_path(path):
        return False

    try:
        args = ["brctl", "evict", str(path)]
        proc = await asyncio.create_subprocess_exec(
            *args,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
        )
        await proc.wait()
        if proc.returncode == 0:
            return True
        else:
            logger.warning("brctl evict failed for %s (returncode=%d)", path, proc.returncode)
            return False
    except Exception as exc:
        logger.warning("Failed to evict %s: %s", path, exc)
        return False


# macOS I/O policy that decides whether reading a dataless File Provider file
# (OneDrive, Google Drive, iCloud "online only") downloads it. A process started
# by launchd gets OFF, so every read fails with EDEADLK ("Resource deadlock
# avoided"); an interactive shell gets ON. See setiopolicy_np(3).
_IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES = 3
_IOPOL_SCOPE_PROCESS = 0
_IOPOL_MATERIALIZE_DATALESS_FILES_ON = 2


def enable_cloud_downloads() -> bool:
    """Let this process download cloud-only files on read. Returns True if set.

    Without it, fotoxi running as a launchd service cannot read photos that
    OneDrive or another File Provider has moved to the cloud.
    """
    import sys
    if sys.platform != "darwin":
        return False
    try:
        import ctypes
        libc = ctypes.CDLL(None, use_errno=True)
        rc = libc.setiopolicy_np(
            _IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES,
            _IOPOL_SCOPE_PROCESS,
            _IOPOL_MATERIALIZE_DATALESS_FILES_ON,
        )
    except (OSError, AttributeError) as exc:
        logger.warning("enable_cloud_downloads: setiopolicy_np unavailable: %s", exc)
        return False
    if rc != 0:
        logger.warning("enable_cloud_downloads: setiopolicy_np failed (errno %d)", ctypes.get_errno())
        return False
    return True
