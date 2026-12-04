import uuid
from datetime import date


def _days_between(d1: str, d2: date) -> int:
    return (d2 - date.fromisoformat(d1)).days


REFUND_WINDOW_DAYS = {"pro": 14, "enterprise": 30}


def issue_refund(tier: str, contract_status: str, charge_date: str, cancelled_on: str | None) -> dict:
    """Policy logic mirroring backend/data/kb/refund-policy.md — enforced in
    code so the agent can't be talked into an action the policy forbids."""
    today = date.today()

    if tier == "free":
        return {"approved": False, "reason": "Free tier has no paid charges to refund."}

    if contract_status == "cancelled" and cancelled_on:
        if _days_between(cancelled_on, today) > 60:
            return {
                "approved": False,
                "reason": (
                    "Account was cancelled more than 60 days ago; billing records "
                    "are archived and no refund can be issued."
                ),
            }

    if contract_status == "expired":
        return {
            "approved": False,
            "reason": (
                "Subscription has expired (lapsed, not cancelled) — resubscribe to "
                "restore access; the original charge is no longer refundable."
            ),
        }

    days_since_charge = _days_between(charge_date, today)
    window = REFUND_WINDOW_DAYS[tier]

    if days_since_charge <= window:
        return {
            "approved": True,
            "type": "full",
            "confirmation_id": f"RFND-{uuid.uuid4().hex[:8].upper()}",
            "reason": f"Within the {window}-day {tier} refund window.",
        }

    if tier == "enterprise":
        return {
            "approved": True,
            "type": "prorated",
            "confirmation_id": f"RFND-{uuid.uuid4().hex[:8].upper()}",
            "reason": (
                "Outside the 30-day full-refund window, but Enterprise contracts "
                "allow a prorated refund for the unused term."
            ),
        }

    return {
        "approved": False,
        "reason": f"Outside the {window}-day refund window for the {tier} tier.",
    }


def change_plan(new_tier: str) -> dict:
    return {
        "approved": True,
        "confirmation_id": f"PLAN-{uuid.uuid4().hex[:8].upper()}",
        "new_tier": new_tier,
    }


def create_support_ticket(summary: str) -> dict:
    return {"ticket_id": f"TICK-{uuid.uuid4().hex[:8].upper()}", "summary": summary}


def reset_api_key() -> dict:
    return {"new_key_id": f"key_{uuid.uuid4().hex[:16]}"}


def extend_trial(contract_status: str) -> dict:
    if contract_status != "trial":
        return {
            "approved": False,
            "reason": "Trial extension only applies to accounts currently on a trial.",
        }
    return {
        "approved": True,
        "confirmation_id": f"TRIAL-{uuid.uuid4().hex[:8].upper()}",
        "extended_by_days": 14,
    }
