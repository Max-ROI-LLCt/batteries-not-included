import { PUBLIC_ORIGIN } from "../site";

export const agentAddress = "agent1q2eed3e7nsgj3npkg2n7sutd920yzypj590gqw396mamupm3rl2tzmrpnuh";
export const fetchProfile = `https://agentverse.ai/agents/details/${agentAddress}/profile`;
export const asiChat = `https://asi1.ai/ai/${agentAddress}`;
export const machineBase = `${PUBLIC_ORIGIN}/readiness`;
export const catalogLinks = `<${PUBLIC_ORIGIN}/.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json", <${machineBase}/openapi.json>; rel="service-desc"; type="application/json", <${PUBLIC_ORIGIN}/capabilities/machines>; rel="service-doc"; type="text/html"`;
export const discoveryTags = `<link rel="service-desc" type="application/json" href="${machineBase}/openapi.json"><link rel="service-doc" type="text/html" href="${PUBLIC_ORIGIN}/capabilities/machines"><link rel="api-catalog" type="application/linkset+json" href="${PUBLIC_ORIGIN}/.well-known/api-catalog">`;

export function publicNavigation(section: "human" | "machine") {
  return `<nav class="top" aria-label="Main"><a class="brand" href="/"><img src="/brand/bni-icon.png" width="44" height="44" alt=""><span>Batteries Not Included<small>by Kingan Logic</small></span></a>
<div class="toggle" aria-label="Entrances"><a href="/"${section === 'human' ? ' aria-current="page"' : ''}>Human</a><a href="/capabilities/machines"${section === 'machine' ? ' aria-current="page"' : ''}>Machine</a></div>
<div class="links"><a href="/try/">Try the demo</a><a href="/privacy">Privacy</a></div></nav>`;
}
