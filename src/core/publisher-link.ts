export const publisherRoots: Readonly<Record<string,string>> = Object.freeze({
  logitech:"https://www.logitech.com", sphero:"https://sphero.com",
  pimoroni:"https://shop.pimoroni.com", arduino:"https://docs.arduino.cc",
});

export function publisherLink(value:string) {
  try {
    const u=new URL(value);
    const brand=Object.keys(publisherRoots).find(key=>publisherRoots[key]===u.origin);
    if(!brand || u.username || u.password || !/^\/(?:en-us\/shop\/p|(?:en-us\/)?products|hardware)\/[a-z0-9-]+\/?$/i.test(u.pathname)) return;
    for(const key of u.searchParams.keys()) if(!/^utm_/i.test(key))return;
    u.hash=""; u.search="";
    const title=u.pathname.split("/").filter(Boolean).at(-1)!.replace(/-/g," ");
    return {url:u.href,brand,name:brand+" "+title};
  } catch { return; }
}
