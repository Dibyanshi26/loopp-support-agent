from langchain_core.tools import tool

from app import chaos
from app.agent.session import AgentSession
from app.observability.tracer import span
from app.rag.pipeline import answer_question
from app.tools import actions
from app.tools.customers import find_by_email, find_by_id


def build_tools(session: AgentSession) -> list:
    """Build the 5 mock tools, closed over this conversation's session object.
    Each account-specific tool re-checks `session.verified` itself — this is
    the deterministic gate enforced in code, not just suggested in the prompt:
    even if the LLM decides to call get_subscription or execute_action before
    verify_identity, the tool refuses.
    """

    @tool
    def verify_identity(email: str, pin: str) -> dict:
        """Verify a customer's identity using their email and 4-digit PIN.
        Must be called, and must succeed, before any other account-specific
        tool (get_subscription, execute_action) will work."""
        with span("tool:verify_identity"):
            customer = find_by_email(email)
            session.log("tool_call", tool="verify_identity", args={"email": email})

            if customer is None:
                result = {"verified": False, "reason": "No account found with that email."}
            elif customer.get("verification_locked"):
                result = {"verified": False, "reason": customer["verification_locked_reason"]}
            elif customer["pin"] != pin:
                result = {"verified": False, "reason": "PIN does not match."}
            else:
                session.verified = True
                session.customer_id = customer["customer_id"]
                session.name = customer["name"]
                session.tier = customer["tier"]
                session.contract_status = customer["contract_status"]
                result = {
                    "verified": True,
                    "customer_id": customer["customer_id"],
                    "name": customer["name"],
                }

            session.log("tool_result", tool="verify_identity", result=result)
            return result

    @tool
    def get_subscription(customer_id: str) -> dict:
        """Get the verified customer's subscription tier, contract status, and
        any past-due amount. Requires verify_identity to have succeeded first,
        and only returns the ALREADY-VERIFIED customer's own data."""
        with span("tool:get_subscription"):
            session.log("tool_call", tool="get_subscription", args={"customer_id": customer_id})

            if not session.verified:
                result = {"error": "Identity not verified — call verify_identity first."}
            elif customer_id != session.customer_id:
                result = {"error": "Cannot access another customer's subscription."}
            else:
                record = find_by_id(customer_id)
                result = {
                    "tier": record["tier"],
                    "contract_status": record["contract_status"],
                    "renewal_date": record.get("renewal_date"),
                    "past_due_amount": record.get("past_due_amount"),
                }

            session.log("tool_result", tool="get_subscription", result=result)
            return result

    @tool
    def fetch_tier_docs(query: str) -> dict:
        """Search Nimbus Cloud's policy documents for an answer to a customer
        question, filtered to the verified customer's own tier. Requires
        verify_identity to have succeeded first."""
        with span("tool:fetch_tier_docs"):
            session.log("tool_call", tool="fetch_tier_docs", args={"query": query})

            if not session.verified:
                result = {"error": "Identity not verified — call verify_identity first."}
            else:
                answer = answer_question(query, tier=session.tier)
                if answer.status == "answered":
                    result = {
                        "status": "answered",
                        "answer": answer.text,
                        "citations": answer.citations,
                    }
                else:
                    result = {"status": "escalate", "reason": answer.reason}

            session.log("tool_result", tool="fetch_tier_docs", result=result)
            return result

    @tool
    def execute_action(action: str, charge_date: str = "", new_tier: str = "", summary: str = "") -> dict:
        """Execute a simulated account action. `action` must be one of:
        issue_refund (needs charge_date, YYYY-MM-DD), change_plan (needs
        new_tier), create_support_ticket (needs summary), reset_api_key,
        extend_trial. Requires verify_identity to have succeeded first, and
        validates every action against policy before approving it."""
        with span("tool:execute_action", action=action):
            session.log("tool_call", tool="execute_action", args={"action": action})

            def dispatch() -> dict:
                # Simulates an external system (e.g. a payment processor)
                # being briefly down — one-shot chaos flag, consumed here.
                if chaos.is_active("tool_failure"):
                    chaos.set_flag("tool_failure", False)
                    raise RuntimeError("Simulated downstream failure in execute_action")

                if action == "issue_refund":
                    record = find_by_id(session.customer_id)
                    return actions.issue_refund(
                        tier=session.tier,
                        contract_status=session.contract_status,
                        charge_date=charge_date,
                        cancelled_on=record.get("cancelled_on"),
                        # From the customer's own billing record, never from
                        # what the agent/customer claims — same reason tier
                        # and contract_status are looked up, not agent-supplied.
                        amount=record.get("last_charge_amount"),
                    )
                if action == "change_plan":
                    return actions.change_plan(new_tier)
                if action == "create_support_ticket":
                    return actions.create_support_ticket(summary)
                if action == "reset_api_key":
                    return actions.reset_api_key()
                if action == "extend_trial":
                    return actions.extend_trial(session.contract_status)
                return {"error": f"Unknown action: {action}"}

            if not session.verified:
                result = {"error": "Identity not verified — call verify_identity first."}
            else:
                try:
                    result = dispatch()
                except Exception:
                    try:
                        result = dispatch()  # retry once
                    except Exception as e:
                        result = {
                            "error": f"Action failed after retry: {e}",
                            "escalate": True,
                        }

            session.log("tool_result", tool="execute_action", result=result)
            return result

    @tool
    def escalate_to_human(reason: str, summary: str) -> dict:
        """Escalate this conversation to a human agent, creating a support
        ticket. Does NOT require identity verification — this is the fallback
        path for customers who can't be verified or questions the agent can't
        confidently answer."""
        with span("tool:escalate_to_human"):
            result = actions.create_support_ticket(summary=f"[ESCALATION: {reason}] {summary}")
            session.log("tool_result", tool="escalate_to_human", result=result)
            return result

    return [
        verify_identity,
        get_subscription,
        fetch_tier_docs,
        execute_action,
        escalate_to_human,
    ]
