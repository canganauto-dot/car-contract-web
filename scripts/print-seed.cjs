// Run after a hosted rebuild, before publishing a new seed. The generated
// SQL registers only the public built-in templates. No database credentials.
// node scripts/print-seed.cjs dist work/register-print-seed.sql
const fs=require("node:fs"),path=require("node:path"),{createHash}=require("node:crypto");
const {chromium}=require("playwright"),serve=require("../tests/server.cjs");
(async()=>{
  const [root,output]=process.argv.slice(2);
  if(!root||!output)throw Error("Specify hosted build directory and SQL output file");
  const build=createHash("sha256").update(fs.readFileSync(path.join(root,"assets/js/seed.js"))).digest("hex");
  const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL||"msedge"});
  const web=await serve(path.resolve(root),{staticHost:true});
  try{
    const page=await browser.newPage({serviceWorkers:"block"});
    await page.addInitScript(()=>sessionStorage.setItem("contract-auth",JSON.stringify({userId:"fixture",access_token:"fixture",refresh_token:"fixture",expires_at:Date.now()/1000+3600})));
    await page.route("**/*",r=>{
      const req=r.request();
      if(req.url().startsWith(web.url)&&req.method()==="GET")return r.continue();
      if(!req.url().endsWith("/functions/v1/contract-access")||req.method()!=="POST")return r.abort();
      const replies={session:{userId:"fixture",name:"Test",formsWorkspace:true,documentPages:true,
        companies:[{id:"bakheet",name:"Test",role:"administrator",department:"contracts",branches:[{id:"b",name:"الدورة"}]}]},
        layouts:{revision:"0",layouts:{}},document_page:{rows:[],more:false,scope:"test"}};
      return r.fulfill({json:replies[req.postDataJSON().action]??[]});
    });
    await page.goto(web.url);
    await page.waitForFunction(()=>typeof PagesTemplates!=="undefined"&&typeof BookModels!=="undefined");
    const {config,hashes}=await page.evaluate(async build=>{
      if(seed.offline||!Cloud.enabled||document.querySelector('meta[name="contract-seed-build"]').content!==build)
        throw Error("Expected a hosted build");
      const templates={...PagesTemplates,base:seed.config,hashes:new Map()};
      const config=normalizeConfig(clone(seed.config));
      delete config.fixed;
      const keys=new Set([...Object.keys(seed.config.design.documentLayouts||{}),
        ...(seed.config.design.contractTemplates||[]).map(t=>"contract:"+t.id),"*"]);
      const hashes={};
      for(const key of keys)hashes[key]=await templates.baseHash(key);
      return {config,hashes};
    },build);
    const json=JSON.stringify({config,hashes}),tag="$seed_"+build+"$";
    if(json.includes(tag))throw Error("Invalid delimiter");
    fs.writeFileSync(output,[
      "DO $register$",
      "DECLARE content jsonb:="+tag+json+tag+"::jsonb;",
      "BEGIN",
      " INSERT INTO contract_private.print_seeds(build,settings) VALUES('"+build+"',content)",
      " ON CONFLICT(build) DO NOTHING;",
      " IF NOT EXISTS(SELECT FROM contract_private.print_seeds WHERE build='"+build+"' AND settings=content)",
      " THEN RAISE EXCEPTION 'Different settings for the same print seed'; END IF;",
      "END $register$;",""
    ].join("\n"));
    console.log("Print seed",build,Buffer.byteLength(json));
  }finally{await browser.close();web.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
