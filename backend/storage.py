# backend/storage.py
"""
RetainAI storage adapter (PROD-SAFE)

Goals:
- Keep app.py unchanged.
- Support BOTH JSON fallback and SQLite persistence.
- Store "users" as a dict keyed by email.
- Store "leads" as a dict keyed by user_email, each value is a list of lead dicts.
- Avoid schema drift problems by storing full records as JSON blobs in SQLite
  (so app.py can add new fields without migrations).

Env:
- DATA_ROOT (default ./data)
- USE_SQLITE ("true"/"false")
- SQLITE_PATH (default DATA_ROOT/retainai.db)
"""

import os
import json
import uuid
import fcntl
import hashlib
import threading
import marketing_consent
from dispatch_safety import owner_only_opener, read_state, write_state
from contextlib import contextmanager
from pathlib import Path
from typing import List, Dict, Any, Optional

from sqlalchemy import create_engine, Column, String, Text, ForeignKey, Index
from sqlalchemy.orm import declarative_base, sessionmaker, relationship

# ----------------------------
# ENV / PATHS
# ----------------------------
DATA_ROOT = os.getenv("DATA_ROOT", "./data")
USE_SQLITE = (os.getenv("USE_SQLITE", "false") or "").lower() == "true"
SQLITE_PATH = os.getenv("SQLITE_PATH", os.path.join(DATA_ROOT, "retainai.db"))

Path(DATA_ROOT).mkdir(parents=True, exist_ok=True)

# JSON fallback paths
USERS_JSON = os.path.join(DATA_ROOT, "users.json")
LEADS_JSON = os.path.join(DATA_ROOT, "leads.json")
TEAM_JSON = os.path.join(DATA_ROOT, "team.json")  # kept for legacy compatibility
_JSON_WRITE_LOCK = threading.RLock()
LEADS_LOCK_FILE = os.path.join(DATA_ROOT, ".leads.lock")
_LEADS_LOCK_STATE = threading.local()


@contextmanager
def leads_lock():
    """Exclusive lock for reading and rewriting contact lists.

    Held across load -> change -> save, it stops two writers (both gunicorn
    workers and their threads) from overwriting each other. Re-entrant within
    a thread, so a locked caller can still call save_user_leads().
    """
    depth = getattr(_LEADS_LOCK_STATE, "depth", 0)
    if depth:
        _LEADS_LOCK_STATE.depth = depth + 1
        try:
            yield
        finally:
            _LEADS_LOCK_STATE.depth -= 1
        return
    Path(os.path.dirname(os.path.abspath(LEADS_LOCK_FILE))).mkdir(parents=True, exist_ok=True)
    with open(LEADS_LOCK_FILE, "a", opener=owner_only_opener) as handle:
        fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
        _LEADS_LOCK_STATE.depth = 1
        try:
            yield
        finally:
            _LEADS_LOCK_STATE.depth = 0
            fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


def leads_revision(leads) -> str:
    """A fingerprint of one workspace's stored contact list.

    Clients send back the revision they loaded; any write in between changes
    it, so a stale whole-list save can be detected instead of overwriting.
    """
    canonical = json.dumps(leads if isinstance(leads, list) else [], sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:32]


def load_user_leads(user_email: str) -> List[Dict[str, Any]]:
    leads = (load_leads() or {}).get(str(user_email or "").strip().lower(), [])
    return leads if isinstance(leads, list) else []


# ----------------------------
# JSON helpers
# ----------------------------
def _read_json(path: str, default):
    try:
        if not os.path.exists(path):
            return default
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def _write_json(path: str, data) -> None:
    with _JSON_WRITE_LOCK:
        tmp = f"{path}.{os.getpid()}.{uuid.uuid4().hex}.tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
        os.replace(tmp, path)


def _safe_json_dumps(obj: Any) -> str:
    try:
        return json.dumps(obj, ensure_ascii=False)
    except TypeError:
        # last-resort: stringify non-serializable values
        def _coerce(x):
            try:
                json.dumps(x)
                return x
            except Exception:
                return str(x)

        if isinstance(obj, dict):
            return json.dumps({str(k): _coerce(v) for k, v in obj.items()}, ensure_ascii=False)
        if isinstance(obj, list):
            return json.dumps([_coerce(v) for v in obj], ensure_ascii=False)
        return json.dumps(_coerce(obj), ensure_ascii=False)


def _safe_json_loads(s: str, default):
    try:
        if not s:
            return default
        return json.loads(s)
    except Exception:
        return default


# ----------------------------
# SQLite setup (JSON blob storage)
# ----------------------------
Base = declarative_base()
engine = None
SessionLocal = None


class UserRow(Base):
    __tablename__ = "users"

    email = Column(String, primary_key=True)
    # full user dict as JSON string (includes password/status/stripe/tokens/etc)
    data = Column(Text, default="{}")

    leads = relationship("LeadRow", back_populates="user", cascade="all, delete-orphan")


class LeadRow(Base):
    __tablename__ = "leads"

    # IMPORTANT: app.py uses UUID strings for lead["id"]
    id = Column(String, primary_key=True)
    user_email = Column(String, ForeignKey("users.email"), index=True)
    # full lead dict as JSON string (includes tags list, status, birthday, wa_opt_out, etc)
    data = Column(Text, default="{}")

    user = relationship("UserRow", back_populates="leads")


Index("idx_leads_user_email", LeadRow.user_email)


def _sqlite_columns(conn, table_name: str) -> set[str]:
    rows = conn.exec_driver_sql(f"PRAGMA table_info({table_name})").fetchall()
    # PRAGMA table_info columns: cid, name, type, notnull, dflt_value, pk
    return {r[1] for r in rows}


def ensure_sqlite_schema(_engine) -> None:
    """
    Heal existing Render persistent DB schema to match current models.
    Fixes: sqlite3.OperationalError: no such column: users.data
    """
    with _engine.begin() as conn:
        # Create minimal users table if missing
        conn.exec_driver_sql(
            """
            CREATE TABLE IF NOT EXISTS users (
                email TEXT PRIMARY KEY,
                data TEXT
            )
            """
        )

        cols = _sqlite_columns(conn, "users")
        if "data" not in cols:
            conn.exec_driver_sql("ALTER TABLE users ADD COLUMN data TEXT")

        # Create minimal leads table if missing
        conn.exec_driver_sql(
            """
            CREATE TABLE IF NOT EXISTS leads (
                id TEXT PRIMARY KEY,
                user_email TEXT,
                data TEXT
            )
            """
        )

        # Ensure leads has required columns
        lcols = _sqlite_columns(conn, "leads")
        if "user_email" not in lcols:
            conn.exec_driver_sql("ALTER TABLE leads ADD COLUMN user_email TEXT")
        if "data" not in lcols:
            conn.exec_driver_sql("ALTER TABLE leads ADD COLUMN data TEXT")

        # Index (safe if already exists)
        try:
            conn.exec_driver_sql("CREATE INDEX IF NOT EXISTS idx_leads_user_email ON leads(user_email)")
        except Exception:
            pass


def _init_sqlite():
    global engine, SessionLocal

    if engine is not None and SessionLocal is not None:
        return

    # ensure parent dir exists for absolute paths like /var/retainai/retainai.db
    try:
        Path(os.path.dirname(SQLITE_PATH) or ".").mkdir(parents=True, exist_ok=True)
    except Exception:
        pass

    uri = f"sqlite:///{SQLITE_PATH}"
    engine = create_engine(
        uri,
        future=True,
        connect_args={"check_same_thread": False},
        pool_pre_ping=True,
    )

    # ✅ heal schema BEFORE ORM touches it
    ensure_sqlite_schema(engine)

    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
    Base.metadata.create_all(engine)


def _ensure_sqlite():
    if not USE_SQLITE:
        return
    _init_sqlite()


# ----------------------------
# Public API used by app.py
# ----------------------------
class LoadedUsers(dict):
    """Users as loaded, plus how each record looked at that moment.

    Requests load every account, change one and save the map. Remembering the
    loaded record lets save_users() write only what the caller changed, so a
    slow request cannot undo another request or bring back a deleted account.
    """

    def __init__(self, records=()):
        super().__init__(records)
        self.loaded = {email: _safe_json_dumps(record) for email, record in self.items()}

    def __reduce__(self):
        # A copy is an ordinary dict: it has no claim about what was loaded.
        return (dict, (dict(self),))


def _merge_user_changes(baseline: str, record: Dict[str, Any], stored: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Apply the fields changed since loading to the stored record.

    Returns None when the caller changed nothing, or when the address now
    belongs to a different signup than the one that was loaded.
    """
    before = _safe_json_loads(baseline, {})
    after = _safe_json_loads(_safe_json_dumps(record), {})
    changed = {key: value for key, value in after.items() if key not in before or before[key] != value}
    removed = [key for key in before if key not in after]
    if not changed and not removed:
        return None
    loaded_signup, stored_signup = before.get("terms_accepted_at"), stored.get("terms_accepted_at")
    if loaded_signup and stored_signup and loaded_signup != stored_signup:
        return None
    merged = {key: value for key, value in stored.items() if key not in removed}
    merged.update(changed)
    return merged


def load_users() -> Dict[str, Dict[str, Any]]:
    """
    Returns:
      { "<email>": {user dict...}, ... }
    """
    if not USE_SQLITE:
        data = _read_json(USERS_JSON, {})
        return LoadedUsers(data if isinstance(data, dict) else {})

    _ensure_sqlite()
    out: Dict[str, Dict[str, Any]] = {}
    with SessionLocal() as s:
        for row in s.query(UserRow).all():
            d = _safe_json_loads(row.data, {})
            if not isinstance(d, dict):
                d = {}
            d["email"] = (d.get("email") or row.email or "").strip().lower()
            out[row.email] = d
    return LoadedUsers(out)


def _save_users_json(users_map: Dict[str, Dict[str, Any]]) -> None:
    loaded = getattr(users_map, "loaded", None)
    if loaded is None:
        _write_json(USERS_JSON, users_map)
        return
    with _JSON_WRITE_LOCK:
        current = _read_json(USERS_JSON, {})
        if not isinstance(current, dict):
            current = {}
        for email in loaded:
            if email not in users_map:
                current.pop(email, None)
        for email, record in users_map.items():
            if email not in loaded:
                current[email] = record
            elif isinstance(current.get(email), dict) and isinstance(record, dict):
                merged = _merge_user_changes(loaded[email], record, current[email])
                if merged is not None:
                    current[email] = merged
        _write_json(USERS_JSON, current)


def save_users(users_map: Dict[str, Dict[str, Any]]) -> None:
    """
    Saves the accounts in a map.

    For a map from load_users(), only the fields changed since loading are
    written, on top of whatever is stored now. An account deleted in between
    stays deleted. Any other dict is written as given.
    """
    if not isinstance(users_map, dict):
        users_map = {}
    loaded = getattr(users_map, "loaded", None)

    if not USE_SQLITE:
        _save_users_json(users_map)
    else:
        _ensure_sqlite()
        with SessionLocal() as s:
            # Take the write lock before reading, so no other worker can save
            # between reading the stored record and writing the merged one.
            s.connection().exec_driver_sql("BEGIN IMMEDIATE")
            for email, data in users_map.items():
                em = (email or (data or {}).get("email") or "").strip().lower()
                if not em:
                    continue
                if not isinstance(data, dict):
                    data = {}

                row = s.get(UserRow, em)
                if loaded is not None and email in loaded:
                    if _safe_json_dumps(data) == loaded[email]:
                        continue
                    if row is None:
                        continue
                    stored = _safe_json_loads(row.data, {})
                    record = _merge_user_changes(loaded[email], data, stored if isinstance(stored, dict) else {})
                    if record is None:
                        continue
                else:
                    record = dict(data)
                record["email"] = em

                if row is None:
                    s.add(UserRow(email=em, data=_safe_json_dumps(record)))
                else:
                    row.data = _safe_json_dumps(record)
            s.commit()

    if loaded is not None:
        # A caller may keep changing and saving the same map.
        users_map.loaded = {email: _safe_json_dumps(record) for email, record in users_map.items()}


def delete_users(emails: List[str]) -> None:
    """Permanently remove users (and their related SQLite leads) by email."""
    normalized = {
        str(email or "").strip().lower()
        for email in (emails or [])
        if str(email or "").strip()
    }
    if not normalized:
        return

    if not USE_SQLITE:
        users = load_users()
        for email in normalized:
            users.pop(email, None)
        _write_json(USERS_JSON, users)
        return

    _ensure_sqlite()
    with SessionLocal() as s:
        for email in normalized:
            row = s.get(UserRow, email)
            if row:
                s.delete(row)
        s.commit()


def get_user(email: str) -> Optional[Dict[str, Any]]:
    email = (email or "").strip().lower()
    if not email:
        return None

    if not USE_SQLITE:
        users = load_users()
        u = users.get(email)
        return u if isinstance(u, dict) else None

    _ensure_sqlite()
    with SessionLocal() as s:
        row = s.get(UserRow, email)
        if not row:
            return None
        d = _safe_json_loads(row.data, {})
        if not isinstance(d, dict):
            d = {}
        d["email"] = email
        return d


def create_user(data: Dict[str, Any]) -> None:
    """
    Creates or updates a user.
    app.py sometimes uses dict-map upsert; this is still safe to call.
    """
    if not isinstance(data, dict):
        return
    email = (data.get("email") or "").strip().lower()
    if not email:
        return

    if not USE_SQLITE:
        users = load_users()
        users[email] = dict(data, email=email)
        save_users(users)
        return

    _ensure_sqlite()
    with SessionLocal() as s:
        row = s.get(UserRow, email) or UserRow(email=email)
        payload = dict(data, email=email)
        row.data = _safe_json_dumps(payload)
        s.merge(row)
        s.commit()


def _permission_path():
    return os.path.join(DATA_ROOT, "customer_marketing_permissions.json")


def load_leads() -> Dict[str, List[Dict[str, Any]]]:
    with leads_lock():
        stored = _read_leads()
        state = marketing_consent.read(_permission_path(), stored)
        for workspace, rows in stored.items():
            if isinstance(rows, list):
                marketing_consent.apply(workspace, rows, state)
        return stored


def set_marketing_permission(workspace, email, decision):
    """Persist the address decision first, then mirror it onto existing contacts."""
    with leads_lock():
        path = _permission_path()
        stored = _read_leads()
        state = marketing_consent.read(path, stored)
        key = marketing_consent.address_key(workspace, email)
        previous = state.setdefault(workspace, {}).get(key)
        if previous and all(previous.get(field) == decision[field] for field in ("email_consent_status", "email_consent_source")):
            decision = previous
        else:
            state[workspace][key] = decision
            write_state(path, state)
        rows = stored.get(workspace, [])
        matching = [row for row in rows if isinstance(row, dict) and
                    marketing_consent.address(row.get("email")) == marketing_consent.address(email)]
        if any(any(row.get(field) != decision[field] for field in marketing_consent.FIELDS) for row in matching):
            for row in matching:
                row.update(decision)
            _save_user_leads_unlocked(workspace, rows)
        return decision


def purge_marketing_permissions(workspace):
    with leads_lock():
        path = _permission_path()
        state = read_state(path)
        if workspace in state:
            del state[workspace]
            write_state(path, state)


def _read_leads() -> Dict[str, List[Dict[str, Any]]]:
    """
    Returns:
      { "<user_email>": [lead dict, ...], ... }
    """
    if not USE_SQLITE:
        data = _read_json(LEADS_JSON, {})
        return data if isinstance(data, dict) else {}

    _ensure_sqlite()
    out: Dict[str, List[Dict[str, Any]]] = {}
    with SessionLocal() as s:
        rows = s.query(LeadRow).all()
        for row in rows:
            user_email = (row.user_email or "").strip().lower()
            if not user_email:
                continue
            d = _safe_json_loads(row.data, {})
            if not isinstance(d, dict):
                d = {}
            d["id"] = str(d.get("id") or row.id or "")
            out.setdefault(user_email, []).append(d)

    # keep stable ordering if createdAt exists
    try:
        for _, arr in out.items():
            arr.sort(key=lambda x: (x.get("createdAt") or x.get("created_at") or ""), reverse=False)
    except Exception:
        pass

    return out


def save_leads(leads_by_user: Dict[str, List[Dict[str, Any]]]) -> None:
    with leads_lock():
        state = marketing_consent.read(_permission_path(), _read_leads())
        for workspace, rows in leads_by_user.items():
            if isinstance(rows, list):
                marketing_consent.apply(workspace, rows, state)
        _save_leads_unlocked(leads_by_user)


def _save_leads_unlocked(leads_by_user: Dict[str, List[Dict[str, Any]]]) -> None:
    """
    Persist leads. For simplicity and safety at small scale:
    - In SQLite: delete all leads and re-insert from leads_by_user.
      (Prevents mismatch between app uuid string IDs and older integer IDs.)
    """
    if not USE_SQLITE:
        _write_json(LEADS_JSON, leads_by_user if isinstance(leads_by_user, dict) else {})
        return

    _ensure_sqlite()
    if not isinstance(leads_by_user, dict):
        leads_by_user = {}

    with SessionLocal() as s:
        # Wipe and replace (small-scale safe)
        s.query(LeadRow).delete()

        # Ensure user rows exist for foreign keys (best-effort)
        for user_email in list(leads_by_user.keys()):
            ue = (user_email or "").strip().lower()
            if not ue:
                continue
            if not s.get(UserRow, ue):
                s.add(UserRow(email=ue, data=_safe_json_dumps({"email": ue})))

        for user_email, leads in leads_by_user.items():
            ue = (user_email or "").strip().lower()
            if not ue or not isinstance(leads, list):
                continue

            for ld in leads:
                if not isinstance(ld, dict):
                    continue

                lid = ld.get("id")
                lid = str(lid) if lid is not None else ""
                if not lid:
                    lid = f"lead_{ue}_{abs(hash(_safe_json_dumps(ld))) % (10**12)}"
                    ld["id"] = lid

                payload = dict(ld)
                payload["id"] = lid

                s.add(
                    LeadRow(
                        id=lid,
                        user_email=ue,
                        data=_safe_json_dumps(payload),
                    )
                )

        s.commit()


def save_user_leads(user_email: str, leads: List[Dict[str, Any]]) -> None:
    """Atomically replace one workspace's contacts without touching others."""
    with leads_lock():
        state = marketing_consent.read(_permission_path(), _read_leads())
        marketing_consent.apply(marketing_consent.address(user_email), leads, state)
        _save_user_leads_unlocked(user_email, leads)


def _save_user_leads_unlocked(user_email: str, leads: List[Dict[str, Any]]) -> None:
    email = str(user_email or "").strip().lower()
    if not email:
        raise ValueError("user_email is required")
    if not isinstance(leads, list):
        raise ValueError("leads must be a list")

    if not USE_SQLITE:
        with _JSON_WRITE_LOCK:
            current = _read_json(LEADS_JSON, {})
            if not isinstance(current, dict):
                current = {}
            current[email] = leads
            _write_json(LEADS_JSON, current)
        return

    _ensure_sqlite()
    with SessionLocal() as s:
        if not s.get(UserRow, email):
            s.add(UserRow(email=email, data=_safe_json_dumps({"email": email})))
        s.query(LeadRow).filter(LeadRow.user_email == email).delete(
            synchronize_session=False
        )
        used_row_ids = set()
        for lead in leads:
            if not isinstance(lead, dict):
                continue
            payload = dict(lead)
            lead_id = str(payload.get("id") or "").strip()
            if not lead_id:
                lead_id = f"lead_{email}_{uuid.uuid4().hex}"
                payload["id"] = lead_id
            row_id = lead_id
            existing = s.get(LeadRow, row_id)
            if (
                row_id in used_row_ids
                or (existing is not None and existing.user_email != email)
            ):
                row_id = f"{email}:{lead_id}:{uuid.uuid4().hex[:8]}"
            used_row_ids.add(row_id)
            s.add(
                LeadRow(
                    id=row_id,
                    user_email=email,
                    data=_safe_json_dumps(payload),
                )
            )
        s.commit()


# ----------------------------
# One-time migration JSON -> SQLite
# ----------------------------
def migrate_json_to_sqlite_if_needed():
    """
    If USE_SQLITE=true:
      - Only migrates if SQLite has no users yet.
      - Moves users.json and leads.json into SQLite.
    """
    if not USE_SQLITE:
        return

    _ensure_sqlite()

    with SessionLocal() as s:
        has_users = s.query(UserRow).limit(1).first() is not None
        if has_users:
            return

    users = _read_json(USERS_JSON, {})
    leads = _read_json(LEADS_JSON, {})

    if isinstance(users, dict) and users:
        save_users(users)
    if isinstance(leads, dict) and leads:
        with leads_lock():
            marketing_consent.read(_permission_path(), leads)
            save_leads(leads)
