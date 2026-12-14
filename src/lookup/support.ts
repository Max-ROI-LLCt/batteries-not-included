// The directory and product page have different jobs. A family guide can describe how
// to use a verified component. Only an edition-bound document may establish purchases.
import { htmlToText } from "./page";
import { tokens } from "./metadata";

const words = (s:string) => tokens(s).join(" ");
export const supportDirectories:Readonly<Record<string,string>> = {
  sphero: "https://help.sphero.com/sphero-support/sphero-products",
};

export function supportArticles(index:string, directory:string, brand:string, title:string, carton:string[]) {
  const links:Array<{url:string; label:string; subject:string}>=[];
  for (const anchor of index.matchAll(/<a\b[^>]*\shref=["']([^<>"']{1,500})["'][^>]*>([\s\S]{1,220}?)<\/a>/gi)) {
    const label=htmlToText(anchor[2]!);
    const match=/^(?:getting started with|setting up|quick start guide for) (.+)$/i.exec(label);
    if (!match) continue;
    const subject=words(match[1]!).replace(new RegExp("^"+brand+" "),"");
    if (subject.length<3 || /^(?:your|the|a) |\ball models\b/.test(subject)) continue;
    const named=words(title).replace(new RegExp("^"+brand+" "),"");
    const same=named===subject;
    // Style-only editions must be explicitly marked by the publisher, after a colon.
    const [base,style,...rest]=title.split(":");
    const unit=words(base!).replace(new RegExp("^"+brand+" "),"");
    const themed=!rest.length && !!style && /^[a-z -]{2,45} theme$/i.test(style.trim()) &&
      (unit===subject || (unit.startsWith(subject+" ") && /^(?:robot ball|robot|camera|game|speaker|controller)$/.test(unit.slice(subject.length+1))));
    const component=carton.some(item=>{
      const unit=words(item).replace(/^1 (?:x )?/,"").replace(new RegExp("^"+brand+" "),"");
      return unit===subject || unit.startsWith(subject+" ") &&
        /^(?:(?:app enabled|rechargeable|wireless) )?(?:robotic ball|robot|camera|speaker|controller)$/.test(unit.slice(subject.length+1));
    });
    if (!same && !themed && !component) continue;
    try {
      const u=new URL(anchor[1]!,directory);
      if(u.origin===new URL(directory).origin && !u.username && !u.password && !u.hash && !u.search && u.href!==directory)
        links.push({url:u.href,label,subject});
    } catch { /* Ignore malformed directory links. */ }
  }
  return [...new Map(links.map(link=>[link.url,link])).values()];
}

// Only complete first-use steps in the issuer's matching article. The support family
// cannot establish which retail accessories come in a particular box.
export function supportSteps(html:string,label:string) {
  const articles=[...html.matchAll(/<article\b[^>]*>([\s\S]{1,200000}?)<\/article>/gi)]
    .map(m=>m[1]!).filter(body=>words(htmlToText(body.match(/<h1\b[^>]*>([\s\S]{1,350}?)<\/h1>/i)?.[1]??""))===words(label));
  if (articles.length!==1) return;
  const content=articles[0]!.replace(/<(aside|script|nav|footer|style|form)\b[^>]*>[\s\S]*?<\/\1>/gi,"");
  let section=""; const steps:string[]=[];
  for (const m of content.matchAll(/<(h[2-6]|p|li)\b[^>]*>([\s\S]{1,1200}?)<\/\1>/gi)) {
    const text=htmlToText(m[2]!).replace(/\s+/g," ").trim();
    if (m[1]!.startsWith("h")) {section=text;continue;}
    if(!/charg|first use|install|getting started|initial setup|setting up|pairing/i.test(section) ||
       /replac|troubleshoot|optional|maintenance/i.test(section) || text.length>175 ||
       /https?:|[@<>]|\b(?:sold separately|not included|if|unless|optional|replacement|may|purchase|buy)\b/i.test(text)) continue;
    if(!/^(?:remove the shell|connect (?:the|your) |plug (?:in|the|your) |install the |download the |to use (?:your|the) .+ (?:need|install)|you can also use the .+ app to connect)/i.test(text))continue;
    steps.push(text.replace(/\bincluded /gi,"").replace(/[:.!]+$/,"")+".");
  }
  const unique=[...new Set(steps)];
  return unique.reduce((a,b)=>a.length+b.length<355?[a,b].filter(Boolean).join(" "):a,"") || undefined;
}

// A publisher's product-specific store link may point at one retail configuration.
// Limit it to a complete operating sentence explicitly naming the verified device.
export function storePower(html:string,brand:string,name:string) {
  const target=words(name).replace(new RegExp("^"+brand+" "),"");
  const h1=[...html.matchAll(/<h1\b[^>]*>([\s\S]{1,400}?)<\/h1>/gi)].map(m=>words(htmlToText(m[1]!)).replace(new RegExp("^"+brand+" "),""));
  if(h1.length!==1 || !(h1[0]===target || h1[0]===target+" with headers" || h1[0]===target+" without headers"))return;
  const article=html.match(/<article\b[^>]*>([\s\S]{1,250000}?)<\/article>/i)?.[1];
  if(!article)return;
  const block=/<h([2-5])\b[^>]*>\s*(?:Power|Power supply|Power options)\s*<\/h\1>([\s\S]{1,18000}?)(?=<h[1-5]\b|$)/i.exec(article);
  if(!block)return;
  const safe=block[2]!.replace(/<(aside|script|form|nav|footer)\b[^>]*>[\s\S]*?<\/\1>/gi,"");
  let connection="";
  for(const p of article.matchAll(/<p\b[^>]*>([\s\S]{1,2400}?)<\/p>/gi)){
    const text=htmlToText(p[1]!);
    const who=/^(?:The )?(.{2,75}?) is (?:a|an) (?:microcontroller|development|programmable) board\b/i.exec(text);
    if(!who || words(who[1]!).replace(new RegExp("^"+brand+" "),"")!==target)continue;
    const step=/(?:^|[.;]\s+)(?:simply )?(connect it to a computer with (?:a|an) [a-z0-9 -]{0,22}USB(?:[- ][ABC])? (?:data )?cable to get started)[.!]/i.exec(text)?.[1];
    if(step)connection=step[0]!.toUpperCase()+step.slice(1)+".";
  }
  for (const p of safe.matchAll(/<p\b[^>]*>([\s\S]{1,3600}?)<\/p>/gi)){
    const text=htmlToText(p[1]!);
    for(const sentence of text.split(/(?<=[.!?])\s+/)){
      const m=/^(?:The )?(.{2,80}?) can be powered (?:via|through|using|from|with) (.{3,145})[.]$/i.exec(sentence);
      if(m && words(m[1]!).replace(new RegExp("^"+brand+" "),"")===target &&
        /\bUSB\b/i.test(m[2]!) && !/[@<>]|https?:|\b(?:unless|except|unsafe)\b/i.test(m[2]!))return [sentence,connection].filter(Boolean).join(" ");
    }
  }
}
