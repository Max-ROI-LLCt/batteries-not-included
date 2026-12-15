"""Agentverse entry point. Account creation and publication are operator-controlled."""
from uagents import Agent
from readiness import bind

agent=Agent(name="Batteries Not Included",enable_agent_inspector=False,store_message_history=False)
bind(agent,publish=True)
if __name__=="__main__":
    agent.run()
