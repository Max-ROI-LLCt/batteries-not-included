import { htmlToText } from "./page";

// Follow the publisher's product-information container to its matching closing
// tag. Navigation, recommendations and adjacent product cards have other scopes.
export function storefrontDetails(html:string,name:string,sku:string) {
  const roots=[...html.matchAll(/<div\b[^>]{0,1200}\b(?:data-testid=["']product-information-details["']|id=["']ProductInformation-[^"']+["'])[^>]*>/gi)];
  if(roots.length!==1 || !sku)return;
  const start=roots[0]!.index!+roots[0]![0].length;
  const tail=html.slice(start,start+160000).replace(/<(script|style|template|nav|aside|form)\b[^>]*>[\s\S]*?<\/\1>/gi," ");
  let depth=1,end=-1;
  for(const m of tail.matchAll(/<\/?div\b[^>]*>/gi)){
    depth+=m[0].startsWith("</")?-1:1;
    if(!depth){end=m.index!;break;}
  }
  if(end<0)return;
  const scope=tail.slice(0,end);
  const headings=[...scope.matchAll(/<h1\b[^>]*>([\s\S]{1,500}?)<\/h1>/gi)];
  if(headings.length!==1 || htmlToText(headings[0]![1]!).toLowerCase()!==name.toLowerCase())return;
  const sections=new Map<string,string>();
  for(const m of scope.matchAll(/<details\b[^>]*>\s*<summary\b[^>]*>([\s\S]{1,5500}?)<\/summary>([\s\S]{0,12000}?)<\/details>/gi)){
    const heading=htmlToText(m[1]!).toLowerCase();
    if(!["product features","product information","what's included","what’s included"].includes(heading))continue;
    if(sections.has(heading))return;
    sections.set(heading,m[2]!);
  }
  const info=htmlToText(sections.get("product information")??"");
  const ids=new Set([...info.matchAll(/\b(?:item number\s*#|sku:\s*)([a-z\d_-]+)\b/gi)].map(m=>m[1]!.toUpperCase()));
  if(ids.size!==1 || !ids.has(sku.toUpperCase()))return;
  const features=[...(sections.get("product features")??"").matchAll(/<li\b[^>]*>([^<>]{1,650})<\/li>/gi)].slice(0,15).map(m=>htmlToText(m[1]!));
  const carton=htmlToText(sections.get("what's included")??sections.get("what’s included")??"");
  return {features,carton:carton && carton.length<=95 && !/optional|sold separately|replacement|other model/i.test(carton)?carton:undefined};
}
