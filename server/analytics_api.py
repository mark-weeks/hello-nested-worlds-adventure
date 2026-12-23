"""The browser's read of the optional product analytics configuration."""
from server import guard, product_analytics


def handle(handler, path, qs, body=None):
    if path != '/analytics/config' or body is not None:
        return False
    handler._private_response = True
    key = guard.supplied_key(handler.headers, qs)
    config = product_analytics.client_config(key)
    if config.get("enabled"):
        # Reached only after the participation notice is answered, and on a
        # request thread, where the chronicle listener may not read the
        # database. Repeating it on a later visit sets the same value.
        import persistence
        product_analytics.invite_group_known(
            config["distinct_id"], persistence.invite_group_for_key(key))
    handler._send_json(config)
    return True
