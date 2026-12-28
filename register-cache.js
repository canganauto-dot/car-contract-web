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

// Cache only authorized list summaries. Opening a record, printing and exporting
// still go through their own readers. Never put API responses in the service worker.
const RegisterCache={
  get prefix(){return Cloud.registerPrefix;},
  entries:new Map(),
  positions:new Map(),
  stamps:new Map(),
  interval:60000,
  maxAge:24*60*60*1000,
  fresh:45000,
  sources:{
    contracts:["documents","forms","transfers"],letters:["documents","transfers"],settlements:["documents","transfers"],
    ownership:["documents","transfers"],agent:["documents","transfers"],
    banks:["documents","banks"],forms:["forms","form_drafts","documents"],drafts:["drafts","form_drafts","forms","documents"],
    trash:["documents","transfers","forms","form_drafts","drafts"],
    agencies:["agencies","forms"],branches:[],
    "home-contracts":["documents","forms"],"home-forms":["forms","documents"],
    "home-banks":["documents","banks"],"home-ownership":["documents","transfers"]
  },
  version(group,clock=this.clock){
    if(!clock)return "";
    return [clock.access,...(this.sources[group]||["documents"]).map(key=>clock[key])].join(".");
  },
  configure(key,clock){
    if(this.key&&(this.key!==key||this.clock?.access!==clock?.access))this.close();
    if(key&&clock&&Cloud.tokens&&Cloud.documentPages&&!this.key){
      this.key=key;
      this.stamps.clear();this.blockRestore=false;
      Cloud.registerCache=this;
      if(Cloud.remember&&globalThis.crypto?.subtle){
        try{this.disk=new RegisterStore(key);}catch{}
      }
    }
    this.verify(clock);
  },
  close(){
    this.clear();
    this.disk?.clear().catch(()=>{});
    this.disk=this.key=this.clock=this.pending=null;
    this.checkedAt=0;
    Cloud.registerCache=null;
  },
  check(){
    if(this.pending)return this.pending;
    const epoch=this.epoch,revision=this.revision;
    const check=async()=>{
      const {versions}=await Cloud.request("register_versions");
      if(this.epoch!==epoch||!Cloud.tokens)return;
      if(this.revision!==revision)return this.check();
      if(!versions||versions.access!==this.clock?.access){
        await Cloud.refreshStaffSession();
        if(Cloud.registerCache&&this.clock?.access!==versions?.access)throw Error("تعذّر التحقق من صلاحيات السجل.");
        return;
      }
      Cloud.account.registerClock=versions;
      this.verify(versions);
    };
    const pending=this.pending=check().finally(()=>{if(this.pending===pending)this.pending=null;});
    return pending;
  },
  verify(clock){
    const old=this.clock;
    this.clock=clock;
    this.checkedAt=clock?Date.now():0;
    if(!old)return;
    const changed=Object.keys(this.sources).filter(g=>this.version(g,old||null)!==this.version(g));
    if(changed.length){
      Cloud.pendingLists.clear();
      this.clear(...changed);
    }
  },
  confirmed(time){
    const now=Date.now();
    // Recalculate time-based actions even during long idle periods.
    return time>0&&time<=this.checkedAt&&now-this.checkedAt<60000&&now-time<this.maxAge&&
      Math.floor((now+10800000)/86400000)===Math.floor((time+10800000)/86400000);
  },
  init(onClear){
    Cloud.dropStoredRegisters();
    this.onClear=onClear;
    this.bind();
    this.clock=Cloud.account.registerClock;
    this.blockRestore=false;
    this.checkedAt=this.clock?Date.now():0;
    if(this.listening)return;
    this.listening=true;
    if(typeof BroadcastChannel==="function"){
      try{
        this.channel=new BroadcastChannel("bk-register-changes");
        this.channel.onmessage=({data})=>{
          if(Array.isArray(data))this.clear(...data);
        };
      }catch{}
    }
  },
  bind(){
    const scope=JSON.stringify([Cloud.endpoint,Cloud.tokens?.generation,Cloud.accessScope(),
      Cloud.brands.map(c=>c.branches.map(b=>[b.id,b.name]))]);
    if(this.scope===scope)return;
    this.entries.clear();this.positions.clear();this.scope=scope;
  },
  clear(...groups){
    this.revision=(this.revision||0)+1;
    this.pending=null;
    if(groups.includes("home"))groups.push(...Object.keys(this.sources).filter(k=>k.startsWith("home-")));
    if(!groups.length){
      this.epoch=(this.epoch||0)+1;this.entries.clear();this.positions.clear();this.scope=null;this.blockRestore=true;
    }else for(const group of groups){
      this.stamps.set(group,(this.stamps.get(group)||0)+1);
      for(const [key,entry] of this.entries)if(entry.group===group)this.entries.delete(key);
    }
    Cloud.dropStoredRegisters(groups);
    if(groups.some(k=>k.startsWith("home-")))groups.push("home");
    this.onClear?.(groups);
  },
  changed(...groups){
    this.clear(...groups);
    try{this.channel?.postMessage(groups);}catch{}
  },
  invalidate(action){
    if(action==="draft")return this.changed("drafts");
    if(action==="remove")return this.changed("drafts","trash");
    if(action==="form_save")return this.changed("forms","drafts");
    if(action.startsWith("form_")||action==="assign_form_seller")return this.changed("forms","home-contracts","contracts","agencies","trash");
    if(action==="agency_delete_item")return this.changed("agencies","trash");
    if(action.startsWith("agency_"))return this.changed("agencies");
    if(action==="bank_append")return this.changed("banks","home-banks");
    if(["qr_change","qr_read","ownership_remove","ownership_correct"].includes(action))
      return this.changed("ownership","agent","contracts","letters","settlements","home-ownership","trash");
    this.changed();
  },
  remember(key,top,shown){
    this.positions.delete(key);
    this.positions.set(key,{top,shown});
    if(this.positions.size>16)this.positions.delete(this.positions.keys().next().value);
  },

  // Keep the current cursor and scroll position in memory. Only remembered,
  // authenticated sessions may recover encrypted pages across restarts.
  save(entry){
    const {key,text}=entry;
    this.entries.delete(key);
    if(text.length>RegisterStore.limit/2)return;
    this.entries.set(key,entry);
    let size=0,count=0;
    for(const [k,v] of [...this.entries].reverse()){
      size+=v.text.length*2;
      if(++count>RegisterStore.count||size>RegisterStore.limit)this.entries.delete(k);
    }
  },
  expires(group,data,time){
    let until=time+(this.clock?this.maxAge:this.fresh);
    if(group==="agencies")for(const b of data.batches||[]){
      if(b.editUntil)until=Math.min(until,b.editUntil);
    }
    if(group==="forms")for(const row of data.rows||[]){
      if(row.can_edit_own)until=Math.min(until,Date.parse(row.first_release)+7200000);
    }
    return until;
  },
  open(group,parts,{disk=true}={}){
    this.bind();
    const viewKey=this.prefix+group+":"+JSON.stringify(parts),key=viewKey+":"+this.version(group);
    const {scope,epoch}=this,stamp=this.stamps.get(group);
    const current=()=>this.scope===scope&&this.epoch===epoch&&this.stamps.get(group)===stamp;
    const store=disk&&this.clock&&this.disk;
    const identity=store&&JSON.stringify(["v3",this.key,Cloud.endpoint,Cloud.accessScope(),key]);
    let previous=this.entries.get(key),value;
    if(previous&&previous.until>Date.now())value=JSON.parse(previous.text);
    else{previous=null;this.entries.delete(key);}
    return {key,viewKey,current,
      get value(){return value;},
      get time(){return previous?.time||0;},
      get fresh(){return !!value&&current()&&previous.until>Date.now()&&
        (Date.now()-previous.time<RegisterCache.fresh||RegisterCache.confirmed(previous.time));},
      restore:async signal=>{
        if(!store||previous||this.blockRestore||stamp||!current()||Date.now()-this.checkedAt>=this.interval)return;
        const entry=await store.get(identity).catch(()=>null);
        signal?.throwIfAborted();
        if(!entry||!current()||entry.until<=Date.now())return;
        try{
          const {time,text}=JSON.parse(entry.json);
          if(!this.confirmed(time))return;
          value=JSON.parse(text);
          previous={key,group,text,time,until:entry.until};
          this.save(previous);
        }catch{value=previous=null;}
      },
      put:(data,time=Date.now())=>{
        if(!current())return false;
        const text=JSON.stringify(data),same=previous?.text===text;
        const until=this.expires(group,data,time);
        if(until>Date.now()){
          previous={key,group,time,text,until};
          this.save(previous);
          if(store&&text.length<=RegisterStore.limit/2)
            store.put(identity,{json:JSON.stringify({time,text}),until}).catch(()=>{});
        }
        return same;
      }
    };
  }
};
