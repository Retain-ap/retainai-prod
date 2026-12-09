"""Plain-text alternative for the HTML of an automation email."""
from html.parser import HTMLParser


class _EmailText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.href = ""
        self.hidden = ""

    def handle_starttag(self, tag, attrs):
        if self.hidden:
            return
        if tag in {"head", "style", "script"}:
            self.hidden = tag
        elif tag == "a":
            self.href = dict(attrs).get("href") or ""
        elif tag in {"br", "p", "div", "li"}:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if self.hidden:
            if tag == self.hidden:
                self.hidden = ""
        elif tag == "a" and self.href:
            self.parts.append(f" <{self.href}>")
            self.href = ""
        elif tag in {"p", "div", "li"}:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def email_text_from_html(body):
    parser = _EmailText()
    parser.feed(body)
    parser.close()
    return "".join(parser.parts).strip()
