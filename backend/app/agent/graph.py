from langchain_openai import ChatOpenAI
from langgraph.prebuilt import create_react_agent

from app.agent.prompts import SYSTEM_PROMPT_V1
from app.agent.session import AgentSession
from app.config import settings
from app.observability.langchain_callback import TracingCallbackHandler
from app.tools.tool_defs import build_tools

MAX_ITERATIONS = 8


def build_agent(session: AgentSession):
    """Hybrid design: the LLM freely reasons and chooses which tools to call
    (the ReAct loop, via create_react_agent), but the business rules that must
    always hold — identity verified before account actions, policy-validated
    actions — are enforced INSIDE the tool implementations (app/tools/
    tool_defs.py), not left to the prompt alone. The LLM can try to call
    execute_action before verify_identity; the tool will simply refuse.
    """
    model = ChatOpenAI(
        model=settings.llm_model_large,
        api_key=settings.openai_api_key,
        callbacks=[TracingCallbackHandler()],
        timeout=20.0,
        max_retries=2,
        # Verified directly: "low" cut a trivial no-tool-call turn from 2.02s
        # to 1.36s with no quality loss on simple replies — every agent LLM
        # call (tool-selection steps included) pays this same tax, so this is
        # a broad latency win, not just for simple greetings.
        reasoning_effort="low",
    )
    tools = build_tools(session)
    return create_react_agent(
        model=model,
        tools=tools,
        prompt=SYSTEM_PROMPT_V1,
    )
