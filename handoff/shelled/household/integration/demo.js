(function () {
  "use strict";

  const app = document.querySelector("#app");
  const tabs = Array.from(document.querySelectorAll("[data-scenario]"));
  const exportStatus = document.querySelector("#export-status");
  if (!app || !window.GiftDemo || typeof window.GiftDemo.start !== "function") {
    if (app) app.innerHTML = '<div class="status"><strong>Demo unavailable</strong><p>The household engine did not load. Refresh to try again.</p></div>';
    return;
  }

  let scenario = "shopping";
  let demo = window.GiftDemo.start();
  let view = null;
  let notice = "";
  let followUpText = "I don’t have the box. Can you look it up?";
  let answered = false;

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>\"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));

  function sourceLink(req) {
    const url = typeof req.sourceUrl === "string" && URL.canParse(req.sourceUrl) ? new URL(req.sourceUrl) : null;
    if (!req.source || !url || url.protocol !== "https:" || url.username || url.password || url.hostname.endsWith(".invalid")) {
      return `<span class="source">Recorded source: ${escapeHtml(req.source || "household record")}</span>`;
    }
    return `<a class="source" href="${escapeHtml(req.sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(req.source)} · ${escapeHtml(url.hostname.replace(/^www\./,""))}</a>`;
  }

  function renderMessages() {
    if (!view.messages || !view.messages.length) return "";
    return `<details class="evidence"><summary>Useful evidence and recorded responses</summary>${view.messages.map((message) => `<p>${escapeHtml(message)}</p>`).join("")}</details>`;
  }

  function renderGifts() {
    return (view.board.gifts || []).map((gift) => `
      <article class="gift">
        <h4>Gift ${gift.number}: ${escapeHtml(gift.name)}</h4>
        <p>${escapeHtml(gift.identifier || "Recorded lookup")}</p>
        <div class="requirement-list">${(gift.requirements || []).map((req) => `
          <div class="req">
            <div><div class="req-title">${escapeHtml(req.label)}</div><div class="muted">${escapeHtml(req.detail || req.state || "Needs review")}</div>${sourceLink(req)}</div>
            <strong class="${req.state === "unresolved" ? "buy-qty" : ""}">${req.done ? "Done" : req.state === "needs_action" ? "Next" : escapeHtml(req.state)}</strong>
          </div>`).join("")}</div>
      </article>`).join("");
  }

  function renderShopping() {
    const board = view.board;
    return `<section class="panel" aria-labelledby="scenario-title">
      <div class="panel-head"><div><h2 id="scenario-title">Your shopping list</h2><p>Two gifts, one short list. Change the drawer count before you shop.</p></div></div>
      
      <div class="shopping-list">${(board.shopping || []).map((item) => `<div class="shop-row"><div><strong>${escapeHtml(item.label)}</strong><div class="muted">Need ${item.needed}; you have ${item.owned}</div></div><strong class="buy-qty">${item.toBuy ? "Buy " + item.toBuy : "Covered"}</strong></div>`).join("")}</div>
      <div class="inventory" aria-label="Drawer quantities"><label for="aa-owned">AA in my drawer</label><input id="aa-owned" data-owned="AA" type="number" min="0" max="10000" value="${board.inventory.AA || 0}"><label for="aaa-owned">AAA in my drawer</label><input id="aaa-owned" data-owned="AAA" type="number" min="0" max="10000" value="${board.inventory.AAA || 0}"></div>
      ${(board.tools || []).map((tool) => `<div class="tool-row"><label for="tool-owned">I have a ${escapeHtml(tool.name)}</label><input class="check" id="tool-owned" data-tool="${escapeHtml(tool.name)}" type="checkbox" ${tool.owned ? "checked" : ""}></div>`).join("")}
      <div class="section-label"><h3>Do tonight</h3><span>${board.tonight.openCount} open</span></div>
      <div class="requirement-list">${(board.tonight.jobs || []).map((job) => `<div class="req prep-row"><div><strong>${escapeHtml(job.label)}</strong><div class="muted">${escapeHtml(job.giftName)}</div></div>${job.done ? `<button class="secondary" type="button" aria-pressed="true" data-prep="${job.giftNumber}" data-job="${escapeHtml(job.job)}">Undo completion</button>` : job.job === "install" ? `<div class="install-options"><button class="secondary" type="button" data-prep="${job.giftNumber}" data-job="install" data-source="drawer">Installed from drawer</button> <button class="secondary" type="button" data-prep="${job.giftNumber}" data-job="install" data-source="separate">Installed with separate batteries</button></div>` : `<button class="secondary" type="button" data-prep="${job.giftNumber}" data-job="${escapeHtml(job.job)}">Mark done</button>`}</div>`).join("")}</div>
      <div class="actions"><button class="primary" type="button" data-copy>Copy shopping note</button><button class="secondary" type="button" data-reset>Reset household</button></div>
      ${notice ? `<div class="status" role="status"><strong>${escapeHtml(notice)}</strong><p>Read from the authoritative local demo engine.</p></div>` : ""}
      <pre class="note" aria-label="Copyable shopping note">${escapeHtml(view.shoppingNote || "Nothing to buy")}</pre><details class="evidence"><summary>Gift details and sources</summary><div class="section-label"><h3>Gift check</h3><span>${board.counts.needsAction} next actions</span></div><div class="gift-grid">${renderGifts()}</div></details>${renderMessages()}
    </section>`;
  }

  function renderMissingBox() {
    const gift = view.board.gifts && view.board.gifts[0];
    const accessories = gift?.optionalAccessories || [];
    const replies = (view.messages || []).map(message => message.split("\n").filter(line => !/^https?:/.test(line)).join("\n"));
    return `<section class="panel" aria-labelledby="scenario-title"><h2 id="scenario-title">Missing the box?</h2>
      <p>${escapeHtml(gift?.name || "Gift lookup")}</p>
      <div class="status" role="status" aria-live="polite"><strong>${answered ? "Demo reply" : "First reply"}</strong>
      ${replies.map(line=>`<p>${escapeHtml(line)}</p>`).join("")}</div>
      <div class="followup"><label for="followup-text">Your follow-up</label><textarea maxlength="200" id="followup-text">${escapeHtml(followUpText)}</textarea>
      <button class="primary" type="button" data-followup>Send follow-up in demo</button></div>
      ${notice ? `<p role="status">${escapeHtml(notice)}</p>` : ""}
      ${accessories.length ? `<h3>Optional accessories</h3><ul class="accessories">${accessories.map(item=>`<li>${escapeHtml(item)}</li>`).join("")}</ul>` : ""}
      ${gift?.requirements?.length ? renderGifts() : ""}
      <div class="actions"><button class="secondary" type="button" data-reset>Reset household</button></div></section>`;
  }

  function renderConflict() {
    const items = (view.board.shopping || []).filter((item) => item.unresolvedGifts && item.unresolvedGifts.length);
    return `<section class="panel" aria-labelledby="scenario-title"><div class="panel-head"><div><span class="scenario-pill">Conflicting sources</span><h2 id="scenario-title">The total is withheld when sources disagree.</h2><p>Useful evidence stays visible; an uncertain quantity stays out of your purchase note.</p></div><strong class="label">Recorded lookup</strong></div>
      <div class="conflict"><h3>Pause before buying</h3><p>${items.length ? `The engine could not settle ${items.map((item) => escapeHtml(item.label)).join(", ")}.` : "There are no unresolved shopping quantities in this view."}</p>${items.length ? "<p>The example listings give different counts. Check the edition before buying.</p>" : ""}</div>
      <div class="section-label"><h3>What we can show</h3><span>Source attribution</span></div><div class="gift-grid">${renderGifts()}</div>${renderMessages()}<pre class="note" aria-label="Shopping note with conflict withheld">${escapeHtml(view.shoppingNote || "No purchase note generated for the unresolved total.")}</pre><div class="actions"><button class="primary" type="button" data-copy>Copy shopping note</button><button class="secondary" type="button" data-shopping>Try shopping path</button></div><p role="status">${escapeHtml(notice)}</p></section>`;
  }

  function render() {
    tabs.forEach((tab) => {
      const active = tab.dataset.scenario === scenario;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-pressed", String(active));
    });
    app.innerHTML = scenario === "shopping" ? renderShopping() : scenario === "missing-box" ? renderMissingBox() : renderConflict();
  }

  function select(nextScenario = scenario) {
    scenario = nextScenario;
    if (exportStatus) exportStatus.textContent = "";
    followUpText = "I don’t have the box. Can you look it up?";
    notice = "";
    view = demo.select(scenario);
    answered = scenario === "missing-box" && !!view.board.gifts[0]?.sourcePage;
    render();
  }

  function update(input, target) {
    const selector = target.id ? "#" + CSS.escape(target.id) : target.dataset.prep ?
      '[data-prep="' + target.dataset.prep + '"][data-job="' + CSS.escape(target.dataset.job) + '"]' : null;
    try { view = demo.change(input); notice = "Updated."; render(); }
    catch (error) { notice = `Could not apply that change: ${error.message}`; render(); }
    if (selector) app.querySelector(selector)?.focus({preventScroll:true});
  }

  tabs.forEach((tab) => tab.addEventListener("click", () => select(tab.dataset.scenario)));
  app.addEventListener("change", (event) => {
    const target = event.target;
    if (target.matches("[data-owned]") && (!target.value.trim() || !target.validity.valid)) {
      target.setCustomValidity("Enter a whole number from 0 to 10000."); target.reportValidity(); target.setCustomValidity(""); return;
    }
    if (target.matches("[data-owned]")) update({ type: "owned", item: target.dataset.owned, qty: Number(target.value) },target);
    if (target.matches("[data-tool]")) update({ type: "tool", name: target.dataset.tool, owned: target.checked },target);
  });
  app.addEventListener("click", async (event) => {
    const target = event.target;
    if (target.matches("[data-prep]")) update({ type: "prep", giftNumber: Number(target.dataset.prep), job: target.dataset.job, done: target.getAttribute("aria-pressed") !== "true", source: target.dataset.source },target);
    if (target.matches("[data-reset]")) { demo = window.GiftDemo.start(); select(scenario); }
    if (target.matches("[data-shopping]")) select("shopping");
    if (target.matches("[data-followup]")) {
      followUpText = document.querySelector("#followup-text").value.trim();
      if (!followUpText) { notice = "Enter a follow-up first."; }
      else {
        // The demo engine accepts one literal lookup phrasing. Normalize this explicit
        // request only; the engine still determines every reply and state change.
        const input = followUpText.replace(/look (?:this|that) one up/ig, "look it up");
        try { view = demo.followUp(input); answered = true; notice = ""; }
        catch (error) { notice = error.message; }
      }
      render(); app.querySelector("[data-followup]").focus({preventScroll:true});
    }
    if (target.matches("[data-copy]")) { try { await navigator.clipboard.writeText(view.shoppingNote); notice = "Shopping note copied."; } catch { notice = "Copy is unavailable here; select the note below."; } render(); }
  });
  document.querySelector("[data-export]").addEventListener("click", () => {
      const payload = JSON.stringify({ format: "bni-household-demo-view", scenario, view }, null, 2);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([payload], { type: "application/json" }));
      link.download = `bni-${scenario}-example.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      if (exportStatus) exportStatus.textContent = "Example JSON exported.";
  });

  select();
})();
