// PDF coordinates are in page space (the origin is at the bottom). Reassemble
// a heading's own column, including adjacent runs split by bold text or bullets.
type Run={str:string;width:number;height:number;transform:number[];fontName:string};
export interface ManualSection {heading:string;page:number;text:string;visualReference:boolean}
const unnumbered=(s:string)=>s.trim().replace(/^(?:\d{1,2}|I{1,3})[.)]\s+/,"");
const powerControl=(s:string)=>/^(?:power switch|on(?:\s*\/\s*[a-z ]{1,14}){1,3} switch|off\s*\/\s*low\s*\/\s*high volume)$/i.test(s);
const headings=/^(?:set[ -]?up|game setup|before (?:first )?use|getting started|initial setup|assembly instructions|battery installation|on\s*\/\s*off switch|off\s*\/\s*low\s*\/\s*high volume)$/i;
const languageBoundary=/^(?:[([](?:FR|ES|DE|IT|PT)[)\]]|préparation\b|preparación\b|mise en place\b|preparação\b|vorbereitung\b)/i;

export function manualSections(runs:Run[],page:number):ManualSection[] {
  const sections:ManualSection[]=[];
  if(runs.length>12000)return sections;
  for(const head of runs.filter(r=>headings.test(unnumbered(r.str)) || powerControl(unnumbered(r.str).replace(/:$/,""))).slice(0,10)){
    const heading=unnumbered(head.str).replace(/:$/,"");
    const inline=powerControl(heading) && /:$/.test(head.str.trim());
    const x=head.transform[4]!,y=head.transform[5]!,size=Math.max(4,head.height);
    const sorted=runs.filter(r=>r.str.trim() && (r.transform[5]!<y-size/3 || inline && Math.abs(r.transform[5]!-y)<1.5 && r.transform[4]!>=x+head.width-1) && r.transform[5]!>y-550 &&
      r.transform[4]!>=x-1.5*size && r.transform[4]!<x+Math.min(560,48*size)).sort((a,b)=>b.transform[5]!-a.transform[5]!);
    const lines:string[]=[];
    let prior=y;
    for(let i=0;i<sorted.length;){
      const lineY=sorted[i]!.transform[5]!;
      const row:Run[]=[];
      while(i<sorted.length && lineY-sorted[i]!.transform[5]!<Math.min(2,size/4))row.push(sorted[i++]!);
      row.sort((a,b)=>a.transform[4]!-b.transform[4]!);
      if(row[0]!.transform[4]!>x+4*size && !(inline && y-lineY<1.5))continue;
      if(prior-lineY>3*size)break;
      let right=row[0]!.transform[4]!;
      const fragments:Run[]=[];
      for(const r of row){
        if(r.transform[4]!-right>2.4*size)break;
        fragments.push(r);right=Math.max(right,r.transform[4]!+r.width);
      }
      const line=fragments.map(r=>r.str).join(" ").replace(/\s+([.,;!?])/g,"$1").replace(/\s+/g," ").trim();
      if(!line)continue;
      if(inline && /^\d{1,2}[.)](?: |$)/.test(line) || languageBoundary.test(line) || fragments.some(r=>r.fontName===head.fontName && r.height>=size*.95 &&
        Math.abs(r.transform[4]!-x)<size && !/^\d+[.)]?$/.test(r.str.trim())))break;
      prior=lineY;lines.push(line);
      if(lines.length>35)break;
    }
    const text=lines.join(" ").normalize("NFKC").replace(/\s+/g," ").trim();
    if(text.length<16 || text.length>1450 || lines.length>35)continue;
    sections.push({heading,page,text,visualReference:/\b(?:diagram|illustration|figure|as shown|pictured)\b/i.test(text)});
  }
  return sections;
}

// A section's heading alone cannot create a prep job. Only expose a bounded,
// coherent opening-time sequence. Assembly and charging remain separate findings.
export function atUseSection(sections:readonly ManualSection[]) {
  const suitable=sections.filter(s=>{
    if(powerControl(s.heading)) return /\b(?:slide|turn|move|press)\b/i.test(s.text);
    return /^(?:game )?set[ -]?up$/i.test(s.heading) && /\b(?:deal|shuffle|dealer|players?)\b/i.test(s.text) &&
      /\b(?:cards?|deck|playing pieces|game board)\b/i.test(s.text) && !/\b(?:install|assemble|charge|screwdriver|not included)\b/i.test(s.text);
  });
  const unique=[...new Map(suitable.map(s=>[s.text,s])).values()];
  return unique.length===1 ? unique[0] : undefined;
}
