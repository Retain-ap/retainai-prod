"""One filter for every section of both workspace downloads: no credentials, no private note."""
import re


_PRIVATE = (
    "password", "passwd", "token", "secret", "session", "backupcode", "recovery",
    "totp", "twofactor", "2fa", "mfa", "apikey", "privatekey", "credential",
    "securityversion", "idempotencykey", "verificationcode", "resethash",
    # What the platform owner wrote about the customer, who may be handed either file.
    "platformsupportnote",
)


def clean_export(value):
    if isinstance(value, list):
        return [clean_export(item) for item in value]
    if isinstance(value, dict):
        result = {}
        for key, item in value.items():
            name = re.sub("[^a-z0-9]", "", str(key).lower())
            if not any(part in name for part in _PRIVATE):
                result[key] = clean_export(item)
        return result
    return value
