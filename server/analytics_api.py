"""The browser's read of the optional product analytics configuration."""
from server import guard, product_analytics


def handle(handler, path, qs, body=None):
    if path != '/analytics/config' or body is not None:
        return False
    handler._private_response = True
    handler._send_json(product_analytics.client_config(
        guard.supplied_key(handler.headers, qs)))
    return True
