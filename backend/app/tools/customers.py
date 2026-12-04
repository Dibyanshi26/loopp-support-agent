import json
from pathlib import Path

CUSTOMERS_PATH = Path(__file__).resolve().parent.parent.parent / "data" / "seed" / "customers.json"

_customers: list[dict] | None = None


def _load() -> list[dict]:
    global _customers
    if _customers is None:
        _customers = json.loads(CUSTOMERS_PATH.read_text())
    return _customers


def find_by_email(email: str) -> dict | None:
    for customer in _load():
        if customer["email"].lower() == email.lower():
            return customer
    return None


def find_by_id(customer_id: str) -> dict | None:
    for customer in _load():
        if customer["customer_id"] == customer_id:
            return customer
    return None
