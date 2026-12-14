import type { LookupFinding } from "../core/types";
import { isMakerHost, verifyClaim, type ResearchDocument } from "./lookup";

const demo = /\bdemo(?:nstration)? batteries (?:are )?included\b/i;
const replaceDemo = /\breplace (?:the )?demo(?:nstration)? batteries with (?:new |fresh )?(?:alkaline )?batteries\b/i;

export function pageFacts(name: string, sku: string | null, source: ResearchDocument, maker: boolean): LookupFinding | undefined {
  const body = source.text.replace(/\s+/g, " ");
  // Only literal specification clauses. One count is either a whole-product total or attached to a named component.
  const batteries = [];
  const pattern = /\b(?:(robot|remote(?: programmer)?|controller|camera|transmitter|receiver)\s+(?:requires?|uses?|takes?)\s+)?(?:requires?\s+)?(\d{1,2}|one|two|three|four|five|six)\s*(?:[x×]\s*)?(?:1[.,]5\s*v\s*)?(?:pre[- ]installed\s+)?(?:alkaline\s+)?[“"‘']?(AAAA|AAA|AA|C|D|9V|CR\d{4})[”"’']?\s*(?:size\s+)?(?:alkaline\s+)?batter(?:y|ies)\b(?:\s+(?:are\s+)?required)?(?:[.,;: ]*\(?(?:(?:batteries\s+)?(?:are\s+)?(?:not included|included|sold separately|pre[- ]installed))\)?)?/gi;
  for (const match of body.matchAll(pattern)) {
    if (batteries.length >= 12) break;
    const count = Number(match[2]) || ["zero","one","two","three","four","five","six"].indexOf(match[2]!.toLowerCase());
    if (!count || count > 32) continue;
    const evidence = match[0].trim();
    const before = body.slice(Math.max(0,match.index!-65),match.index).split(/[.!?;]/).at(-1) ?? "";
    if (/^\s*per\s+\w+/i.test(body.slice(match.index! + match[0].length)) || /\b(?:each|per unit|spares?|optional|not|never|instead of|packs? of|examples?)\b/i.test(before) ||
        !/requires?|uses?|takes?|included|pre[- ]installed|sold separately/i.test(evidence) && !/\b(?:insert|install|uses?|takes?|replace with)\s*$/i.test(before)) continue;
    const included = /not included|sold separately/i.test(evidence) ? "no" : /included|pre[- ]installed/i.test(evidence) && !demo.test(body) ? "yes" : "unknown";
    batteries.push({ component: match[1] ?? null, type: match[3], count, included, evidence, inclusion_evidence: evidence });
  }
  for(const m of body.matchAll(/\b(?:battery|batteries)(?: details| type| requirements?)?:\s*(\d{1,2})\s*[x×]?\s*(AAAA|AAA|AA|9V|CR\d{4})\s*\((included|not included|sold separately)\)/gi)){
    batteries.push({component:null,count:Number(m[1]),type:m[2]!,included:m[3]!.toLowerCase()==="included"?"yes":"no",evidence:m[0],inclusion_evidence:m[0]});
  }
  if (source.pdf) {
    // Instruction manuals often repeat a parenthesized digit and a spelled-out number.
    // Keep both only when they agree and the manual explicitly names the component.
    const components = /\b(?:The )?([A-Z][a-z]+(?: Programmer| Controller| Transmitter| Receiver)?) requires \((\d{1,2})\) (one|two|three|four|five|six) (AAA|AA) batteries\b/g;
    for (const m of body.matchAll(components)) {
      const count = ["", "one", "two", "three", "four", "five", "six"].indexOf(m[3]!);
      if (count !== Number(m[2]) || batteries.length >= 12) continue;
      batteries.push({component:m[1]!, type:m[4]!, count, included:"unknown", evidence:m[0].trim(), inclusion_evidence:""});
    }
  }
  const installed = body.match(/\b(?:a single|one|1) (AAAA|AAA|AA|9V|CR\d{4}) batter(?:y|ies) (?:is |are )?(?:already )?pre[- ]installed\b/i);
  if (installed) batteries.push({component:null,type:installed[1]!,count:1,included:"yes",evidence:installed[0],inclusion_evidence:installed[0]});
  // A per-device specification can establish a total only with an explicit same-item
  // package count. Other sizes, extra components or an accessory bundle need review.
  const perUnit = [...body.matchAll(/\b(?:operation|power supply):\s*(\d{1,2}) (AAAA|AAA|AA) batteries per ([a-z]{3,22}) \((not included|sold separately|included)\)/gi)];
  let pack: {units:number; each:number; plural:string; type:string; included:string; evidence:string} | undefined;
  if (!batteries.length && perUnit.length === 1) {
    const row = perUnit[0]!;
    const plural = row[3]!.toLowerCase()+"s";
    const fields = [...body.matchAll(new RegExp("\\bcontents:\\s*(\\d{1,2}) (?:(?:identical|wireless|illuminated|flashing|electronic|handheld) )?" + plural + "\\b","gi"))];
    const contents = fields.length === 1 ? fields[0] : undefined;
    const units = Number(contents?.[1]), each = Number(row[1]);
    const elsewhere = body.replace(row[0], "");
    if (contents && units > 1 && each > 0 && units*each <= 24 && !/\b(?:\d+|one|two|three|four|five|six)\s*[x×]?\s*(?:1[.,]5v )?(?:AA|AAA|AAAA|9V|CR\d{4})\b/i.test(elsewhere)) {
      const included = /^included$/i.test(row[4]!) ? "yes" : "no";
      pack = {units,each,plural,type:row[2]!.toUpperCase(),included,evidence:contents[0]+". "+row[0]};
      batteries.push({component:null,type:pack.type,count:each,included:"unknown",evidence:row[0],inclusion_evidence:""});
    }
  }
  // Preserve the explicit app name and the physical device setup from the same
  // getting-started sentence, even when the downloadable manual exceeds the byte cap.
  const firstUse = body.match(/\bto get started,?\s+(?:download|install) the (?:free )?([\w’' -]{1,64} app)\s*(?:\([^)]{0,120}\))?\s+and (set|place|put) (a|your) (smart device|smartphone|phone|tablet) (in|on) the (included )?(stand|holder)\b/i);
  const deniesAssembly = /\bno (?:adult )?assembly (?:is )?(?:required|needed)\b/i.test(body);
  const assembly = !deniesAssembly && body.match(/\b(?:adult )?assembly (?:is )?required(?: for battery installation)?\b/i)?.[0];
  const setup = body.match(/\b(?:download|install) the (?:free )?[a-z][\w’' -]{1,55} app\b/i)?.[0];
  const charge = body.match(/\b(?:fully )?charge (?:the |your |it )?[a-z -]{0,45}before (?:first |initial )?use\b/i)?.[0];
  const screwdriver = body.match(/\b(?:use a |a )?(?:Phillips(?:\s*\/\s*cross[- ]?head)?|cross[- ]?head|flat[- ]head) screwdriver\b(?:\s*\(not included\))?(?:\s+is (?:needed|required) to [^.]{1,58})?/i);
  const installation = body.match(/\bto (?:insert|install|replace) (?:the )?batteries\s*:\s*use (?:a |an? )?(?:Phillips(?:\s*\/\s*cross[- ]?head)?|cross[- ]?head|flat[- ]head) screwdriver(?:\s*\(not included\))?/i);
  const batteryTool = body.match(/\brequires?:?\s*\d{1,2}\s*[x×]?\s*(?:1[.,]5\s*v\s*)?(?:AAA|AA) batteries and a (?:Phillips|cross[- ]?head|flat[- ]head) screwdriver\b/i);
  const toolUsed = screwdriver && /batter(?:y|ies)/i.test(body.slice(Math.max(0, screwdriver.index! - 150), screwdriver.index! + screwdriver[0].length + 95));
  const none: Record<string,string> = {};
  for (const [key,subject] of [["batteries","batteries"],["tools","tools"],["assemble","assembly"]]) {
    const no = body.match(new RegExp("\\bNo " + subject + " (?:are |is )?(?:needed|required)\\b","i"));
    if (no) none[key!] = no[0];
  }
  const claim = { product_match: "exact", source_type: maker ? "manufacturer" : "retailer", product_name: name,
    model_or_identifier_if_visible: sku, identified: true, batteries, tools: toolUsed ? [{ name: /flat/i.test(screwdriver[0]) ? "flat head screwdriver" : "Phillips screwdriver", evidence: installation?.[0] ?? batteryTool?.[0] ?? screwdriver[0] }] : [],
    other_items: [], not_required_evidence: none, assembly: assembly ? "yes" : "unknown", prep_evidence: {assemble:assembly ?? "",setup:setup ?? "",charge:charge ?? ""},
    charge_needed:charge ? "yes" : "unknown", account_or_app_setup:setup ? "yes" : "unknown", estimated_prep_minutes:null, question_for_user:null };
  const host = new URL(source.url).hostname;
  const finding = verifyClaim(claim,body,host,name,source.url,sku,!!source.pdf);
  if (!finding || finding.source === "estimate") return;
  // The catalog establishes the publisher and edition before this parser runs.
  if (maker) finding.source = "manufacturer";
  if (pack) {
    finding.extraction = {...(finding.extraction as Record<string,unknown>),batteries:[{
      type:pack.type,count:pack.units*pack.each,included:pack.included,evidence:pack.evidence,
    }]};
    finding.advice = `${pack.units} ${pack.plural} take ${pack.each} ${pack.type} batteries each.`;
  }
  const instruction = body.match(replaceDemo)?.[0];
  if (instruction) finding.advice = instruction + ".";
  else if (demo.test(body)) finding.advice = "Demo batteries are included.";
  else if (firstUse && setup) finding.advice = "Download the " + firstUse[1] + " and " + firstUse[2] + " " +
    firstUse[3] + " " + firstUse[4] + " " + firstUse[5] + " the " + (firstUse[6] ?? "") + firstUse[7] + ".";
  return finding;
}

// Only quote complete, affirmative usage clauses. These instructions confer no ownership,
// purchase, battery-free or included status. Checkout add-ons never match these clauses.
function operatingAdvice(text: string): string | undefined {
  const clauses = [
    /\byou can power (?:it|this (?:board|device)) (?:from|with|via) USB\b[^.!?\n<>]{0,130}(?=[.!?\n]|$)/i,
    /\b(?:micro[- ]?B USB|USB[- ]?[ABC]|USB[- ]?C®?) connector for (?:both )?power and(?:\/or)? (?:USB )?(?:communication|data)\b/i,
    /\buse with (?:any |your |a )?computer with a (?:standard )?(?:USB )?data(?:\/sync)? cable\b/i,
    /\b(?:one |a |an )?USB[- ]?[ABC](?:®)? port, used to power and program (?:your|the) (?:board|device)\b/i,
    /\bconnect your [\w: -]{2,35} to your computer (?:with|using) a USB(?:[- ][ABC])? (?:data )?cable\b/i,
    /\bit relies on integrated Bluetooth[^.!?\n<>]{1,170}(?=[.!?\n]|$)/i,
    /\b(?:your|the) [a-z: -]{2,30} will need to have [^.!?\n<>]{3,145}(?=[.!?\n]|$)/i,
    /\b(?:connect|pair) (?:the|your|this) [\w: -]{2,35} (?:to|with|via|using) (?:your |a |an |the )?(?:computer|Bluetooth|USB)[^.!?\n<>]{0,80}(?=[.!?\n]|$)/i,
    /\b(?:the |this )?(?:board|device|unit) can be powered (?:via|through|from) USB[^.!?\n<>]{0,95}(?=[.!?\n]|$)/i,
    /\bto connect (?:your |the )?[\w: -]{1,45} to your computer,? you(?:[’']ll| will)? need (?:an? |one )[\w® :/-]{2,40} cable\b/i,
    /\bif you want to program [^.!?\n<>]{1,90} you need to install (?:the )?[^.[\n<>]{1,40} (?:IDE|app)\b/i,
    /\b(?:just )?slot in your [\w:-]+, then (?:code|program) [^.!?\n<>]{1,160}(?=[.!?\n]|$)/i,
    /\buse (?:the |your )?[\w -]{2,35} app to (?:drive|control|connect|pair|set up|make) [^.!?\n<>•]{2,70}(?=[.!?\n•]|$)/i,
    /\bconnect to [\w -]{1,40} app (?:and|to) [^.!?\n<>•]{1,85}(?=[.!?\n•]|$)/i,
    /\byou(?:[’']ll| will)? need (?:a |an )?(?:micro[- ]USB|USB[- ][ABC]|micro[- ][AB] USB)(?: data)? cable to (?:do this|connect|program)\b/i,
  ];
  const found: string[] = [];
  for (const clause of clauses) {
    const hit = clause.exec(text);
    if (!hit || /\b(?:do not|cannot|unless|instead of|whether)\b/i.test(text.slice(Math.max(0, hit.index - 25), hit.index).split(/[.!?\n]/).at(-1) ?? "")) continue;
    found.push(hit[0].trim().replace(/\s+/g, " ").replace(/ ,/g, ",") + ".");
  }
  const unique=found.filter(line=>!found.some(longer=>longer.length>line.length && longer.toLowerCase().includes(line.toLowerCase())));
  return unique.length ? [...new Set(unique)].join(" ") : undefined;
}

export function readLiteral(q: {name:string; model:string | null}, d: ResearchDocument, publisher = false): LookupFinding | undefined {
  const host = new URL(d.url).hostname;
  const maker = publisher || isMakerHost(host, q.name, null);
  const fact = pageFacts(q.name, d.editionBound ? null : q.model, d, maker);
  const contents = (d.packed ?? []).filter(item => item.length <= 80 && /\b(?:cable|battery(?: pack)?|batteries|receiver|starter tape|charger|screwdriver)\b/i.test(item) && !/\b(?:optional|sold separately|not included|not supplied)\b/i.test(item));
  const advice = maker && [operatingAdvice(d.text.normalize("NFKC").replace(/\s+/g," ").replace(/\bo ffl ine\b/g,"offline")), contents.length ? "In the box: " + contents.join(", ") + "." : ""].filter(Boolean).join(" ");
  if (!advice) return fact;
  if (fact) return { ...fact, advice: [fact.advice, advice].filter(Boolean).join(" ") };
  return {
    source: "manufacturer", host, url: d.url, canonicalName: null, advice,
    extraction: {
      identified: true, product_name: q.name, model_or_identifier_if_visible: q.model, batteries: [], tools: [], other_items: [],
      charge_needed: "unknown", assembly: "unknown", account_or_app_setup: "unknown", question_for_user: null, estimated_prep_minutes: null
    }
  };
}

