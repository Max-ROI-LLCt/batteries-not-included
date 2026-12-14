// Keep the cover and a mix of evidence-bearing passages. Repeated safety and disposal
// language at the front of a manual should not exhaust the document-reader prompt.
const sections = [
  /(?:requires?|uses?|takes?|install|insert|replace).{0,45}?(?:\bA{2,4}\b|batter(?:y|ies))|\b\d+\s*[x×]?\s*(?:1\.5\s*v\s*)?A{2,4}\b/gi,
  /not (?:included|supplied)|sold separately|demo batteries|pre[- ]installed|batteries (?:are )?included/gi,
  /screwdriver|tools? (?:needed|required)|assembly (?:is )?required/gi,
  /before (?:first|initial) use|getting started|charge before|download (?:the|our)|instructions for use|to follow this guide you need/gi,
  /power (?:from|via|with|and program)|data\/sync|data cable|port.{0,55}(?:power|program)|in the (?:box|carton)|pre[- ]installed/gi,
  /optional|separately|compatible with|power adapt[eo]r|USB.{0,10}cable/gi,
];
export function documentPassages(source: string): string[] {
  const excerpts = [source.slice(0,1000)];
  const used = new Set<string>();
  const spans = [{from:0,to:excerpts[0]!.length}];
  const groups = sections.map(pattern => {
    const hits = [];
    for (const match of source.matchAll(pattern)) {
      const from = Math.max(0,match.index! - 100);
      const to = Math.min(source.length,match.index! + match[0].length + 180);
      const content = source.slice(from,to);
      const safety = /dispose|recycl|short.circuit|do not mix|choking hazard|conformity|class b digital/i.test(content);
      hits.push({from,to,content,safety});
      if (hits.length >= 200) break;
    }
    return hits.sort((a,b)=>Number(a.safety)-Number(b.safety));
  });
  let chars = excerpts[0]!.length;
  for (let round=0; round<5 && chars<6800; round++) {
    for (const hits of groups) {
      const hit = hits.find(h => !used.has(h.content) && !spans.some(s=>h.from<s.to && h.to>s.from));
      if (!hit || chars+hit.content.length>7500) continue;
      used.add(hit.content); spans.push(hit); excerpts.push(hit.content); chars+=hit.content.length;
    }
  }
  return excerpts;
}
