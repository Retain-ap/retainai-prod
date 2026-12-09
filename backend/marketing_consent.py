"""Address-scoped customer marketing preferences. The caller holds storage.leads_lock."""
import hashlib



FIELDS = ("email_opt_out", "email_consent_status", "email_consent_updated_at", "email_consent_source")


def address(value):
    return str(value or "").strip().lower()


def address_key(workspace, email):
    return hashlib.sha256((workspace + "\0" + address(email)).encode()).hexdigest()


def confirmed(lead):
    return bool(lead and not lead.get("email_opt_out") and lead.get("email_consent_status") == "confirmed")


def fields(status, source, timestamp):
    return {
        "email_opt_out": status == "withdrawn",
        "email_consent_status": status,
        "email_consent_updated_at": timestamp,
        "email_consent_source": source,
    }


def read(path, stored):
    """Keep legacy withdrawals. The old positive choice also allowed an existing business
    relationship, so it cannot establish affirmative marketing permission.
    """
    from dispatch_safety import read_state, write_state
    state = read_state(path)
    changed = False
    for workspace, rows in stored.items():
        if not isinstance(rows, list):
            continue
        prior = state.get(workspace, {})
        if not isinstance(prior, dict):
            raise ValueError("Invalid marketing permission store")
        legacy = {}
        for lead in rows:
            if not isinstance(lead, dict) or not address(lead.get("email")):
                continue
            key = address_key(workspace, lead["email"])
            if key in prior:
                continue
            status = lead.get("email_consent_status")
            source = lead.get("email_consent_source")
            stamp = lead.get("email_consent_updated_at")
            if lead.get("email_opt_out") or status == "withdrawn":
                legacy[key] = fields("withdrawn", source or "legacy_opt_out", stamp or "")
        if legacy:
            state.setdefault(workspace, {}).update(legacy)
            changed = True
    if changed:
        write_state(path, state)
    return state


def apply(workspace, rows, state):
    """Ordinary contact writes cannot grant, clear, or transfer an address permission."""
    bucket = state.get(workspace, {})
    for lead in rows:
        if not isinstance(lead, dict):
            continue
        for field in FIELDS:
            lead.pop(field, None)
        key = address_key(workspace, lead.get("email"))
        if key in bucket:
            decision = bucket[key]
            if not isinstance(decision, dict) or decision.get("email_consent_status") not in ("unknown", "confirmed", "withdrawn"):
                raise ValueError("Invalid address permission")
            for field in FIELDS:
                lead[field] = decision[field]
    return rows
