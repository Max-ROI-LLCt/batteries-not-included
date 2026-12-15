import { checkPageUrl } from "../lookup/page";
import { isMakerHost } from "../lookup/lookup";
import { tokens } from "../lookup/metadata";
import type { ReferenceImage } from "../lookup/web-search";
import { visualIdentity } from "./identity";

// Only return the shopper's already-observed trait. Retrieved captions are untrusted
// and can describe the wrong edition. This affects the confirmation question only.
export function sharedAppearance(raw:unknown,name:string,productUrl:string,images:readonly ReferenceImage[]) {
  const observed=visualIdentity(raw);
  if(!observed?.traits.length)return;
  const product=checkPageUrl(productUrl,{});
  if(!product || !isMakerHost(product.hostname,name,null))return;
  const terms=tokens(name).slice(1);
  for(const image of images){
    const asset=checkPageUrl(image.url,{});
    if(!asset)continue;
    const cited=image.page && checkPageUrl(image.page,{});
    const samePage=cited && cited.origin===product.origin && cited.pathname.replace(/\/$/,"")===product.pathname.replace(/\/$/,"");
    const caption=tokens(image.caption);
    if(!samePage && !(isMakerHost(asset.hostname,name,null) && terms.length>=2 && terms.every(t=>caption.includes(t))))continue;
    for(const trait of observed.traits){
      const words=tokens(trait).filter(t=>!["with","and","the","two","one","has","a","an"].includes(t));
      if(words.length>=2 && words.every(w=>caption.includes(w)))return trait;
    }
  }
}
