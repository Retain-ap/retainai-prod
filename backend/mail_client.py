"""SendGrid's own client waits forever for an answer. Every send here gives up."""
from sendgrid import SendGridAPIClient as _SendGridAPIClient

TIMEOUT = 20


def SendGridAPIClient(api_key):
    client = _SendGridAPIClient(api_key)
    client.client.timeout = TIMEOUT
    return client
