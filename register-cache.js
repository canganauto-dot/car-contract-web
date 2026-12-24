// Cache only authorized list summaries. Opening a record, printing and exporting
// still go through their own readers. Never put API responses in the service worker.
const RegisterCache={
  get prefix(){return Cloud.registerPrefix;},
  entries:new Map(),
  positions:new Map(),
  stamps:new Map(),
  maxAge:5*60*1000,
  fresh:45000,
  sources:{
    contracts:["documents","forms","transfers"],letters:["documents","transfers"],
    ownership:["documents","transfers"],agent:["documents","transfers"],
    banks:["documents","banks"],forms:["forms","form_drafts","documents"],drafts:["drafts","documents"],
    trash:["documents","transfers","forms","form_drafts","drafts"],
    agencies:["agencies","forms"],home:["documents","forms","transfers","banks"],branches:[]
  },
  version(group,clock=this.clock){
    if(!clock)return "";
    return [clock.access,...(this.sources[group]||["documents"]).map(key=>clock[key])].join(".");
  },
  verify(clock){
    const old=this.clock;
    this.clock=clock;
    this.checkedAt=clock?Date.now():0;
    if(!old&&!clock)return;
    const changed=Object.keys(this.sources).filter(g=>this.version(g,old||null)!==this.version(g));
    if(changed.length)this.clear(...changed);
  },
  confirmed(time){
    const now=Date.now();
    // Recalculate time-based actions even during long idle periods.
    return time>0&&time<=this.checkedAt&&now-this.checkedAt<60000&&now-time<1800000&&
      Math.floor((now+10800000)/86400000)===Math.floor((time+10800000)/86400000);
  },
  init(onClear){
    this.onClear=onClear;
    this.bind();
    this.clock=Cloud.account.registerClock;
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
    this.persist=false;
    // sessionStorage belongs to this tab. Do not reuse a previous login's rows,
    // even if the new login belongs to the same employee.
    try{
      const name=this.prefix+"owner";
      if(!Cloud.tokens?.generation||sessionStorage.getItem(name)!==scope){
        Cloud.dropStoredRegisters();
        if(!Cloud.tokens?.generation)return;
        sessionStorage.setItem(name,scope);
      }
      this.persist=true;
    }catch{}
  },
  clear(...groups){
    if(!groups.length){
      this.epoch=(this.epoch||0)+1;this.entries.clear();this.positions.clear();this.scope=null;this.persist=false;
    }else for(const group of groups){
      this.stamps.set(group,(this.stamps.get(group)||0)+1);
      for(const [key,entry] of this.entries)if(entry.group===group)this.entries.delete(key);
    }
    Cloud.dropStoredRegisters(groups);
    this.onClear?.(groups);
  },
  changed(...groups){
    this.clear(...groups);
    try{this.channel?.postMessage(groups);}catch{}
  },
  invalidate(action){
    if(action==="draft")return this.changed("drafts");
    if(action==="remove")return this.changed("drafts","trash");
    if(action==="form_save")return this.changed("forms");
    if(action.startsWith("form_")||action==="assign_form_seller")return this.changed("forms","home","contracts","agencies","trash");
    if(action.startsWith("agency_"))return this.changed("agencies");
    if(action==="bank_append")return this.changed("banks","home");
    if(["qr_change","qr_read","ownership_remove","ownership_correct"].includes(action))
      return this.changed("ownership","agent","contracts","letters","home","trash");
    this.changed();
  },
  remember(key,top,shown){
    this.positions.delete(key);
    this.positions.set(key,{top,shown});
    if(this.positions.size>16)this.positions.delete(this.positions.keys().next().value);
  },
  // Store each list independently. Bound both memory and tab storage; a full
  // storage quota must never prevent displaying the live response.
  save(entry){
    const {key,text,time}=entry;
    if(text.length>1500000){this.entries.delete(key);this.remove(key);return;}
    this.entries.delete(key);this.entries.set(key,entry);
    while(this.entries.size>16)this.entries.delete(this.entries.keys().next().value);
    let size=0;
    for(const [k,v] of [...this.entries].reverse()){
      size+=v.text.length;
      if(size>3000000)this.entries.delete(k);
    }
    if(!this.persist||!entry.disk)return;
    try{
      if(text.length>300000){this.remove(key);return;}
      const stale=[];
      let chars=text.length;
      for(let i=0;i<sessionStorage.length;i++){
        const k=sessionStorage.key(i);
        if(!k?.startsWith(this.prefix)||k===this.prefix+"owner"||k===key)continue;
        const raw=sessionStorage.getItem(k);
        const at=Number(raw.slice(0,raw.indexOf("\n")));
        if(time-at>=this.maxAge&&!this.confirmed(at)){stale.push({k,at:0,len:0});continue;}
        chars+=raw.length;stale.push({k,at,len:raw.length});
      }
      stale.sort((a,b)=>a.at-b.at);
      while(stale.length&&(!stale[0].at||chars>900000||stale.length>=12)){
        const old=stale.shift();chars-=old.len;sessionStorage.removeItem(old.k);
      }
      sessionStorage.setItem(key,time+"\n"+text);
    }catch{this.remove(key);}
  },
  remove(key){try{sessionStorage.removeItem(key);}catch{}},
  open(group,parts,{disk=true}={}){
    this.bind();
    const viewKey=this.prefix+group+":"+JSON.stringify(parts),key=viewKey+":"+this.version(group);
    const {scope,epoch}=this,stamp=this.stamps.get(group);
    const current=()=>this.scope===scope&&this.epoch===epoch&&this.stamps.get(group)===stamp;
    let previous=this.entries.get(key),value;
    if(!previous&&disk&&this.persist){
      try{
        const raw=sessionStorage.getItem(key);
        if(raw){
          const end=raw.indexOf("\n");
          previous={key,group,disk,time:Number(raw.slice(0,end)),text:raw.slice(end+1)};
        }
      }catch{}
    }
    if(previous){
      const age=Date.now()-previous.time;
      if(age>=0&&(age<this.maxAge||this.confirmed(previous.time)))try{value=JSON.parse(previous.text);}catch{}
      const valid=["home","trash","branches"].includes(group)?Array.isArray(value)
        :group==="agencies"?Array.isArray(value?.items)&&Array.isArray(value?.branches)&&Array.isArray(value?.batches)
        :Array.isArray(value?.rows);
      if(!valid){this.entries.delete(key);this.remove(key);previous=null;value=null;}
    }
    return {key,viewKey,value,time:previous?.time||0,current,
      get fresh(){return !!value&&current()&&(Date.now()-previous.time<RegisterCache.fresh||RegisterCache.confirmed(previous.time));},
      put:(data,time=Date.now())=>{
        if(!current())return false;
        const text=JSON.stringify(data),same=previous?.text===text;
        previous={key,group,disk,time,text};
        this.save(previous);
        return same;
      }
    };
  }
};
