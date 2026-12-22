"""Read older Google contacts without exposing their synthetic addresses."""
import re

import storage


def is_placeholder(value):
    return str(value or "").strip().lower().endswith("@google.local")


def clean_contact(row):
    if not isinstance(row, dict):
        return row
    emails = row.get("emails")
    if isinstance(emails, list) and any(is_placeholder(e) for e in emails):
        row = {**row, "emails": [e for e in emails if not is_placeholder(e)]}
    if is_placeholder(row.get("email")):
        row = {**row, "email": ""}
    if is_placeholder(row.get("name")):
        row = {**row, "name": row.get("phone") or ""}
    return row


def clean_booking(row):
    if not isinstance(row, dict):
        return row
    for key in ("lead_email", "lead_name", "lead_full_name", "lead_first_name", "lead_last_name"):
        if is_placeholder(row.get(key)):
            row = {**row, key: ""}
    return row


def clean_alert(item):
    item = clean_booking(item)
    for key in ("subject", "message"):
        if "@google.local" in str(item.get(key)).lower():
            item[key] = re.sub(r"[^\s<>@]+@google\.local", "client", item[key], flags=re.I)
    return item


def load_leads():
    data = storage.load_leads() or {}
    return {owner: [clean_contact(row) for row in rows] if isinstance(rows, list) else rows
            for owner, rows in data.items()}


def load_user_leads(owner):
    return [clean_contact(row) for row in storage.load_user_leads(owner)]
