"""Owner email preferences, independent of browser notification settings."""

from contextlib import contextmanager, nullcontext
import hashlib

STATE_FILE = "email_preferences.json"
DEFAULTS = {"lead_reminder_emails": True, "birthday_greeting_emails": False}


def _preferences(record):
    if record is None:
        return DEFAULTS.copy()
    if not isinstance(record, dict):
        raise ValueError("Email preference state is invalid.")
    result = {key: record.get(key, default) for key, default in DEFAULTS.items()}
    if any(not isinstance(value, bool) for value in result.values()):
        raise ValueError("Email preference state is invalid.")
    return result


def lead_reminders_enabled_record(record):
    return _preferences(record)["lead_reminder_emails"]


def valid_changes(changes):
    return (isinstance(changes, dict) and bool(changes) and changes.keys() <= DEFAULTS.keys()
            and all(isinstance(value, bool) for value in changes.values()))


def lead_reminders_enabled(path, workspace):
    from value_receipt import _locked, _read
    with _locked(path):
        return lead_reminders_enabled_record(_read(path).get(workspace))


def get_preferences(path, authorize):
    from value_receipt import _locked, _read
    with _locked(path):
        workspace = authorize()  # Fresh owner/access check inside the lock.
        return _preferences(_read(path).get(workspace))


def _birthday_delivery_lock(path, workspace):
    from dispatch_safety import exclusive
    key = hashlib.sha256(workspace.encode("utf-8")).hexdigest()
    return exclusive(f"{path}.birthday-{key}", blocking=True)


@contextmanager
def birthday_greeting_permission(path, workspace):
    """Only deliveries and birthday changes for this workspace wait for its provider call."""
    from value_receipt import _locked, _read
    with _birthday_delivery_lock(path, workspace):
        with _locked(path):
            enabled = _preferences(_read(path).get(workspace))["birthday_greeting_emails"]
        yield enabled


def set_preferences(path, reminder_state_path, authorize, changes):
    from value_receipt import _locked, _read, _write
    if isinstance(changes, bool):
        changes = {"lead_reminder_emails": changes}
    if not valid_changes(changes):
        raise ValueError("Expected boolean email preferences.")
    birthday_workspace = authorize() if "birthday_greeting_emails" in changes else None
    birthday_lock = _birthday_delivery_lock(path, birthday_workspace) if birthday_workspace else nullcontext()
    # Same order as the sender: reminder claim -> preferences. A completed
    # disable is observed before any later provider attempt. An already
    # in-flight send may finish before this save can acquire the reminder lock.
    claim = _locked(reminder_state_path) if "lead_reminder_emails" in changes else nullcontext()
    with birthday_lock, claim, _locked(path):
        workspace = authorize()
        if birthday_workspace is not None and workspace != birthday_workspace:
            raise PermissionError("Workspace owner changed.")
        state = _read(path)
        existing = state.get(workspace)
        confirmed = {**_preferences(existing), **changes}
        state[workspace] = {**(existing or {}), **changes}
        _write(path, state)
        return confirmed
