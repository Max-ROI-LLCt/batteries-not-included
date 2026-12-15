export const publisherRoots: Readonly<Record<string,string>> = Object.freeze({
  logitech:"https://www.logitech.com", sphero:"https://sphero.com",
  pimoroni:"https://shop.pimoroni.com", arduino:"https://docs.arduino.cc",
  "thames & kosmos":"https://thamesandkosmos.com",
  "b toys":"https://battat.com",
});

// Distinct storefront, product-line and document hosts can belong to one publisher.
// An alias only nominates a site. Its actual Product record must still bind the edition.
const publisherFamilies=[{brand:"b toys",aliases:["btoys","b toys by battat","b toys"],legacy:"https://mybtoys.com",documents:"https://cdn.battatco.com"}];
const brandWords=(s:string)=>s.toLowerCase().replace(/\band\b/g," ").replace(/[^a-z0-9]+/g," ").trim();
// A complete brand prefix can include short words. Require equality to the
// publisher domain label, so a partial brand on a lookalike host cannot match.
export function hostBrandPrefix(host:string, name:string):string|undefined {
  const labels=host.toLowerCase().split(".");
  const second=labels.at(-2) ?? "";
  const domain=(["com","co","org","net"].includes(second) && labels.at(-1)?.length===2 ? labels.at(-3) ?? "" : second).replace(/-/g,"");
  const words=brandWords(name).split(" ").slice(0,5);
  for(let length=2;length<=words.length;length++){
    const prefix=words.slice(0,length);
    if(prefix.every(word=>/^[a-z]+$/.test(word)) && prefix.join("")===domain)return prefix.join(" ");
  }
}
export function publisherBrand(text:string) {
  const words=" "+brandWords(text)+" ";
  const matches=new Set(Object.keys(publisherRoots).filter(b=>words.includes(" "+brandWords(b)+" ")));
  for(const family of publisherFamilies) if(family.aliases.some(a=>words.includes(" "+a+" ")))matches.add(family.brand);
  if(matches.size===1)return [...matches][0];
}
export function canonicalBrandName(text:string,brand:string) {
  const family=publisherFamilies.find(p=>p.brand===brand);
  if(!family)return text;
  let value=" "+brandWords(text)+" ";
  for(const alias of family.aliases)value=value.replace(" "+alias+" "," "+brand+" ");
  return value.trim();
}
export function publisherDocumentHost(brand:string,origin:string) {
  return publisherFamilies.some(p=>p.brand===brand && p.documents===origin);
}

export function mattelProductLink(value:string) {
  try {
    const u=new URL(value);
    if (u.origin!=="https://service.mattel.com" || u.username || u.password || !["/us/productDetail.aspx","/us/productPopup.aspx"].includes(u.pathname) ||
        u.searchParams.getAll("prodno").length!==1 || [...u.searchParams.keys()].some(k=>k!=="prodno" && k!=="siteid") ||
        u.searchParams.getAll("siteid").some(v=>v!=="27")) return;
    const model=u.searchParams.get("prodno")!.toUpperCase();
    if (!/^(?:[A-Z]{1,3}\d{2,4}|\d{5})$/.test(model)) return;
    return {url:u.origin+u.pathname+"?prodno="+model+"&siteid=27",brand:"Mattel",name:"Mattel "+model,model};
  } catch {return;}
}

export function publisherLink(value:string) {
  if(/^https:\/\/instructions\.hasbro\.com\/en-us\/instruction\/[a-z0-9-]{1,350}$/i.test(value)){
    const title=value.split("/").at(-1)!.replace(/-/g," ");
    return {url:value,brand:"Hasbro",name:"Hasbro "+title};
  }
  if(/^https:\/\/www\.vtech(?:kids|toys)\.com\/product\/detail\/\d{1,8}\/[a-z0-9_]{3,140}\/?$/i.test(value)){
    return {url:value,brand:"VTech",name:"VTech "+value.split("/").filter(Boolean).at(-1)!.replace(/_/g," ")};
  }
  const support=mattelProductLink(value);
  if (support) return support;
  try {
    const u=new URL(value);
    const legacy=publisherFamilies.find(p=>p.legacy===u.origin && /^\/shop\/[a-z0-9-]+\/?$/.test(u.pathname));
    const brand=legacy?.brand ?? Object.keys(publisherRoots).find(key=>publisherRoots[key]===u.origin);
    if(!brand || u.username || u.password || !legacy && !/^\/(?:en-us\/shop\/p|(?:en-us\/)?products|hardware)\/[a-z0-9-]+\/?$/i.test(u.pathname)) return;
    for(const key of u.searchParams.keys()) if(!/^utm_/i.test(key))return;
    u.hash=""; u.search="";
    const title=u.pathname.split("/").filter(Boolean).at(-1)!.replace(/-/g," ");
    const model=title.match(/\b([a-z]{1,4}\d{2,6})$/i)?.[1]?.toUpperCase();
    return {url:u.href,brand,name:brand+" "+title,model};
  } catch { return; }
}
