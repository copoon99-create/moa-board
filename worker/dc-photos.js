// Only public attachments from the requested post; never accept an image URL from a client.
function attachment(raw) {
  if(!raw || raw.length>4096)return null;
  try{
    const u=new URL(raw.replace(/&amp;/gi,"&"),"https://gall.dcinside.com/");
    if(!/^https?:$/.test(u.protocol)||u.port||u.username||u.password||
       !/^dc(?:img|cdn)\d{1,2}\.dcinside\.(?:com|co\.kr)$/.test(u.hostname)||
       !/^\/(?:viewimage|dccon)\.php$/.test(u.pathname)||!u.searchParams.has("no"))return null;
    u.protocol="https:";u.hash="";
    return u.href;
  }catch{return null}
}
export async function photos(request,url){
  const fail=(error,status)=>Response.json({error},{status,headers:{"Cache-Control":"no-store"}});
  const key=url.searchParams.get("board"),id=url.searchParams.get("id")||"",index=url.searchParams.get("n");
  if(request.method!=="GET")return fail("method",405);
  if(request.headers.get("Sec-Fetch-Site")==="cross-site")return fail("site",403);
  if(!["marvelsnap","bh","ai_utilize","thesingularity"].includes(key)||!/^[1-9]\d{0,11}$/.test(id)||
    (index!==null&&!/^(0|[1-9]\d?)$/.test(index)))return fail("input",400);
  const post="https://gall.dcinside.com/mgallery/board/view/?id="+key+"&no="+id;
  const cacheKey=new URL("/_attachments/"+key+"/"+id,url.origin).href;
  try{
    const cached=await caches.default.match(cacheKey).catch(()=>null);
    let files=[];
    if(cached)files=await cached.json();
    else{
      const page=await fetch(post,{redirect:"manual",signal:AbortSignal.timeout(10000),headers:{Accept:"text/html"}});
      if(page.status!==200||!page.headers.get("Content-Type")?.includes("text/html")){
        page.body?.cancel().catch(()=>{});
        return fail("page-"+page.status,502);
      }
      let found=false;
      const doc=new HTMLRewriter().on(".write_div",{element(){found=true}})
        .on(".write_div img",{element(el){
          if(files.length>=40)return;
          for(const name of ["data-original","data-src","src"]){
            const src=attachment(el.getAttribute(name));
            if(src){files.push(src);break}
          }
        }}).transform(page);
      let total=0;
      const reader=doc.body.getReader();
      while(true){
        const {done,value}=await reader.read();if(done)break;
        if((total+=value.byteLength)>3000000){reader.cancel().catch(()=>{});return fail("large",502)}
      }
      if(!found)return fail("unavailable",404);
      if(files.length)await caches.default.put(cacheKey,new Response(JSON.stringify(files),{headers:{"Cache-Control":"max-age=120"}})).catch(()=>{});
    }
    if(index===null)return Response.json({count:files.length},{headers:{"Cache-Control":"no-store"}});
    const src=attachment(files[Number(index)]);
    if(!src)return fail("missing",404);
    const r=await fetch(src,{redirect:"manual",signal:AbortSignal.timeout(16000),headers:{Referer:post,Accept:"image/jpeg,image/png,image/gif,image/webp,image/avif"}});
    const type=r.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
    const limit=16*1024*1024;
    if(r.status!==200||!r.body||!/^image\/(jpeg|png|gif|webp|avif)$/.test(type)||Number(r.headers.get("Content-Length"))>limit){
      r.body?.cancel().catch(()=>{});
      return fail("file-"+r.status,502);
    }
    const reader=r.body.getReader();
    let size=0;
    return new Response(new ReadableStream({
      async pull(c){
        const {done,value}=await reader.read();
        if(done)return c.close();
        if((size+=value.byteLength)>limit){c.error(Error("size"));await reader.cancel();return}
        c.enqueue(value);
      },
      cancel(reason){return reader.cancel(reason)}
    }),{headers:{"Content-Type":type,"X-Content-Type-Options":"nosniff","Cache-Control":"private,max-age=120","Cross-Origin-Resource-Policy":"same-origin","Content-Security-Policy":"default-src 'none'; sandbox"}});
  }catch{return fail("connection",502)}
}
