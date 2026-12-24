// Hosted read-only lists. The authenticated session supplies the key and
// initial version vector. A stored snapshot alone can never start a session.
class RegisterStore {
  static limit=16*1024*1024;
  static count=96;
  static encoder=new TextEncoder();
  static async id(name){
    const digest=await crypto.subtle.digest("SHA-256",this.encoder.encode(name));
    return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
  }
  constructor(secret){
    const bytes=Uint8Array.from(secret.match(/../g),pair=>parseInt(pair,16));
    this.key=crypto.subtle.importKey("raw",bytes,"AES-GCM",false,["encrypt","decrypt"]);
    this.key.catch(()=>{});
    this.ready=new Promise((resolve,reject)=>{
      const request=indexedDB.open("bakheet-registers-v1",1);
      request.onupgradeneeded=()=>{
        request.result.createObjectStore("pages");
        request.result.createObjectStore("sizes");
      };
      request.onsuccess=()=>{
        const db=request.result;
        db.onversionchange=()=>db.close();
        resolve(db);
      };
      request.onerror=request.onblocked=()=>reject(Error("Register storage unavailable"));
    });
    this.ready.catch(()=>{});
  }
  async get(name){
    const [db,key,id]=await Promise.all([this.ready,this.key,RegisterStore.id(name)]);
    const row=await new Promise((resolve,reject)=>{
      const request=db.transaction("pages").objectStore("pages").get(id);
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
    if(!row||row.until<=Date.now())return;
    const params={name:"AES-GCM",iv:row.iv,additionalData:RegisterStore.encoder.encode(id+"."+row.until)};
    const plain=await crypto.subtle.decrypt(params,key,row.bytes);
    return {json:new TextDecoder().decode(plain),until:row.until};
  }
  async put(name,entry){
    const [db,key,id]=await Promise.all([this.ready,this.key,RegisterStore.id(name)]);
    const iv=crypto.getRandomValues(new Uint8Array(12)),until=entry.until;
    const params={name:"AES-GCM",iv,additionalData:RegisterStore.encoder.encode(id+"."+until)};
    const bytes=await crypto.subtle.encrypt(params,key,RegisterStore.encoder.encode(entry.json));
    if(this.closed||bytes.byteLength>RegisterStore.limit)return;
    const tx=db.transaction(["pages","sizes"],"readwrite"),pages=tx.objectStore("pages"),sizes=tx.objectStore("sizes");
    const all=sizes.getAll();
    all.onsuccess=()=>{
      const rows=all.result.filter(r=>r.id!==id).sort((a,b)=>b.time-a.time);
      let count=1,size=bytes.byteLength;
      for(const r of rows){
        if(r.until<=Date.now()||count>=RegisterStore.count||size+r.size>RegisterStore.limit){
          pages.delete(r.id);sizes.delete(r.id);
        }else{count++;size+=r.size;}
      }
      pages.put({bytes,iv,until},id);
      sizes.put({id,size:bytes.byteLength,time:Date.now(),until},id);
    };
    await new Promise((resolve,reject)=>{
      tx.oncomplete=resolve;
      tx.onabort=()=>reject(tx.error);
    });
  }
  async clear(){
    this.closed=true;
    const db=await this.ready;
    const tx=db.transaction(["pages","sizes"],"readwrite");
    tx.objectStore("pages").clear();tx.objectStore("sizes").clear();
    db.close();
  }
}

class RegisterCache {
  static interval=60000;
  static configure(access,reset){
    const old=Cloud.registerCache;
    if(old&&(reset||old.key!==access?.key||old.versions.access!==access?.versions.access)){
      old.close();
    }
    if(!Cloud.registerCache&&access?.key&&Cloud.tokens&&Cloud.documentPages){
      Cloud.registerCache=new RegisterCache(access);
    }
  }
  constructor({versions,key}){
    this.versions=versions;
    this.key=key;
    this.checked=Date.now();
    this.pages=new Map();
    this.size=0;
    this.generation=0;
    this.views=new WeakMap();
    if(Cloud.remember&&globalThis.crypto?.subtle){
      try{this.disk=new RegisterStore(key);}catch{}
    }
    if(typeof BroadcastChannel!=="undefined"){
      try{
        this.channel=new BroadcastChannel("bakheet-register-invalidations-v1");
        this.channel.onmessage=event=>{
          if(Array.isArray(event.data))this.invalidate(event.data,false);
        };
      }catch{}
    }
  }
  close(){
    this.channel?.close();
    this.pages.clear();
    this.disk?.clear().catch(()=>{});
    if(Cloud.registerCache===this)Cloud.registerCache=null;
  }
  // Only the active navigation can opt in. Details, previews, exports, print
  // reads, approvals and editor conflict checks always go to the Worker.
  section(action,data,signal){
    if(!signal||typeof SalesForms==="undefined"||signal!==SalesForms.listTicket||
       data.report||data.overview||data.dashboard)return;
    if(action==="document_page"){
      if(data.mode==="archive")return data.collection||"contracts";
      if(data.mode==="drafts")return "drafts";
      if(data.mode==="links")return "ownership";
    }
    if(action==="ownership_list"&&data.includeLinks)return "ownership";
    if(action==="agency_list")return "agencies";
    if(action==="forms_list"&&!data.id)return "forms";
  }
  changed(action){
    const groups={
      bank_append:["banks"],draft:["drafts"],number:["drafts"],
      agency_save:["agencies"],agency_delete:["agencies"],agency_confirm:["agencies"],agency_settings:["agencies"],
      qr_read:["ownership","scans"],qr_issue:["ownership","scans"],qr_change:["ownership","scans"],ownership_correct:["ownership","scans"],
      ownership_remove:["ownership"],upload:["contracts","letters","banks","ownership"]
    };
    if(groups[action])this.invalidate(groups[action]);
    else if(/^(form_(save|publish|delete|withdraw|correct|reject|remove_published|approve|convert)|assign_form_seller|repeat_(create|approve)|issue|confirm_archive_print|remove|remove_issued|move_contract|trash_(restore|purge|staff_draft)|update|document_permissions_save|writing_branch|province_create|brand_save)$/.test(action))
      this.invalidate(Object.keys(this.versions).filter(k=>k!=="access"));
  }
  invalidate(groups,broadcast=true){
    // Never let a delayed pre-write check bless old rows. Until the next
    // check these groups cannot be served from memory or disk.
    this.generation++;
    this.pending=null;
    Cloud.pendingLists.clear();
    for(const name of groups)if(name!=="access"&&Object.hasOwn(this.versions,name))this.versions[name]=null;
    if(broadcast)this.channel?.postMessage(groups);
  }
  check(){
    if(this.pending)return this.pending;
    const generation=this.generation;
    const check=async()=>{
      const {versions}=await Cloud.request("register_versions");
      if(Cloud.registerCache!==this)return;
      if(generation!==this.generation)return this.check();
      if(!versions||versions.access!==this.versions.access){
        await Cloud.refreshStaffSession();
        if(Cloud.registerCache===this)throw Error("تعذّر التحقق من صلاحيات السجل.");
        return;
      }
      if(Object.keys(versions).some(k=>this.versions[k]!==versions[k]))Cloud.pendingLists.clear();
      this.versions=versions;
      this.checked=Date.now();
    };
    const pending=this.pending=check().finally(()=>{if(this.pending===pending)this.pending=null;});
    return pending;
  }
  current(ticket){
    const view=this.views.get(ticket);
    return view&&view.until>Date.now()&&view.day===this.day()&&
      [...view.sections].every(([section,stamp])=>stamp&&stamp===this.versions[section]);
  }
  day(){return new Date(Date.now()+10800000).toISOString().slice(0,10);}
  track(ticket,section,stamp,until){
    let view=this.views.get(ticket);
    if(!view)this.views.set(ticket,view={sections:new Map(),day:this.day(),until});
    view.sections.set(section,stamp);
    view.until=Math.min(view.until,until);
  }
  remember(name,entry){
    const previous=this.pages.get(name);
    if(previous){this.size-=previous.json.length*2;this.pages.delete(name);}
    this.pages.set(name,entry);this.size+=entry.json.length*2;
    while(this.pages.size>RegisterStore.count||this.size>RegisterStore.limit){
      const first=this.pages.keys().next().value;
      this.size-=this.pages.get(first).json.length*2;
      this.pages.delete(first);
    }
  }
  expiry(section,value){
    let until=Date.now()+86400000;
    if(section==="agencies")for(const batch of value.batches||[]){
      if(batch.editUntil)until=Math.min(until,batch.editUntil);
    }
    if(section==="forms")for(const row of value){
      if(row.can_edit_own)until=Math.min(until,Date.parse(row.first_release)+7200000);
    }
    return until;
  }
  async read(section,query,load,ticket){
    // Printed lists include the most recent barcode read. Dashboard sales
    // and bank totals are independent of these scans.
    const scans=typeof query==="string"&&["contracts","letters","banks"].includes(section);
    if(!this.versions[section]||scans&&!this.versions.scans||Date.now()-this.checked>=RegisterCache.interval){
      try{await this.check();}
      catch(error){
        ticket.throwIfAborted();
        if([401,403].includes(error.status))throw error;
        // A failed version check must never prevent a fresh authorized read.
        this.track(ticket,section,null,0);
        return load();
      }
    }
    ticket.throwIfAborted();
    const stamp=this.versions[section],scope=Cloud.accessScope(),generation=this.generation;
    if(!stamp||Cloud.registerCache!==this)return load();
    const scanStamp=scans&&this.versions.scans;
    if(scans)this.track(ticket,"scans",scanStamp,Infinity);
    const name=JSON.stringify(["v1",this.key,this.versions.access,scope,section,stamp,scanStamp,query]);
    const valid=()=>generation===this.generation&&(!scans||scanStamp===this.versions.scans)&&Cloud.registerCache===this&&this.versions[section]===stamp&&Cloud.accessScope()===scope;
    let entry=this.pages.get(name);
    if(!entry&&this.disk)entry=await this.disk.get(name).catch(()=>null);
    ticket.throwIfAborted();
    if(entry?.until>Date.now()&&valid()){
      this.remember(name,entry);
      this.track(ticket,section,stamp,entry.until);
      return JSON.parse(entry.json);
    }
    let value;
    try{value=await load();}
    catch(error){this.track(ticket,section,null,0);throw error;}
    ticket.throwIfAborted();
    if(!valid()||!value||value.scopeChanged||value.links?.scopeChanged){
      this.track(ticket,section,null,0);
      return value;
    }
    const until=this.expiry(section,value);
    this.track(ticket,section,stamp,until);
    if(until>Date.now()){
      entry={json:JSON.stringify(value),until};
      this.remember(name,entry);
      this.disk?.put(name,entry).catch(()=>{});
    }
    return value;
  }
}
