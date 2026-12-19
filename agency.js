// Vehicle identification numbers use a 30-year model code cycle. Resolve
// the latest cycle through next model year. Never guess for partial serials.
const VehicleYear={
  read(raw,year=new Date().getFullYear()){
    const vin=normalizeDigits(String(raw||"")).replace(/[\s-]/g,"").toUpperCase();
    if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin))return "";
    const index="ABCDEFGHJKLMNPRSTVWXY123456789".indexOf(vin[9]);
    if(index<0)return "";
    const first=1980+index;
    return String(first+30*Math.floor((year+1-first)/30));
  },
  inferred:new WeakMap(),
  apply(data,key,root){
    const model=key==="oldVin"?"oldModel":"model";
    const year=this.read(data[key]), prior=this.inferred.get(data)||{};
    // Clear only a previously inferred year on an incomplete replacement VIN.
    // A manually entered value on an older or nonstandard chassis remains valid.
    if(!year&&(!prior[model]||String(data[model])!==prior[model]))return null;
    prior[model]=year;
    this.inferred.set(data,prior);
    data[model]=year;
    const field=root?.querySelector('[data-key="'+model+'"]');
    if(field)field.value=year;
    return year;
  }
};

const AgencyChoice={
  required(data){
    if(["yes","no"].includes(data.agencyChoice))return data.agencyChoice==="yes";
    const raw=normalizeDigits(String(data.formFees??"")).replace(/[,،٬.\s]/g,"");
    if(!/^\d+$/.test(raw))return false;
    const n=Number(raw);
    return (n>=1000&&n%1000===0?n/1000:n)>=500;
  },
  options(data){
    return [["",this.required({formFees:data.formFees})?"وكالة · تلقائي":"بدون وكالة · تلقائي"],["yes","وكالة"],["no","بدون وكالة"]];
  },
  paint(input,data){
    if(!input)return;
    input.options[0].text=this.options(data)[0][1];
    input.value=data.agencyChoice||"";
    input.dataset.required=String(this.required(data));
    input.title="تلقائي حسب الرسوم، أو اختر يدوياً";
  }
};

// The server scopes the shared register and validates every branch in each
// request. The branch filter here only narrows the already authorized rows.
const AgencyRegister={
  allowed(){return Cloud.formsReady&&!Cloud.agent&&!Cloud.restricted&&Cloud.canBrowseArchive();},
  company(code){return Cloud.brands.find(c=>c.id===code)?.name||cfg.companies.find(c=>c.id===code)?.name||code||"—";},
  make(tag,cls,text){
    const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;
  },
  date(value){return String(value||"").slice(0,10).split("-").reverse().join("/");},
  async open(ui,ticket,quiet){
    const scope={workspace:Cloud.company.id};
    const call=(op,p={})=>Cloud.call("agency_"+op,{...p,...scope},true,ticket);

    try{
      const records=await call("list");
      if(ticket.aborted||ui.listTicket!==ticket)return;
      ui.listUpdated=Date.now();
      if(!this.allowed())return;
      if(quiet&&(ui.content.contains(document.activeElement)||document.querySelector(".agency-dialog[open]")))return;
      const reload=()=>{if(ui.listTicket===ticket)return ui.open("archive");};
      const names=records.branches.map(b=>b.name),writing=records.branches.filter(b=>b.write).map(b=>b.name);
      const key=Cloud.accessScope();
      if(this.scope!==key||ui.contentView!=="agencies"){
        this.scope=key;this.query="";this.filter="";this.branch="";
      }
      if(!names.includes(this.branch))this.branch="";
      const api={records,call,writing,ui,reload,ticket};
      ui.displayedRows=[];ui.listing=true;
      ui.showContent("agencies",this.register(api,names));
    }catch(error){
      if(ticket.aborted)return;
      if(quiet){ui.status.textContent=error.message;return;}
      ui.showContent("agency-error",this.make("p","",error.message),ui.button("إعادة المحاولة",()=>ui.open("archive")));
    }
  },
  register(api,names){
    const {records,ui,writing}=api,{items,batches}=records;
    const m=this.make,root=m("section","agency-register forms-register"),bar=m("div","agency-bar"),body=m("div","agency-body");
    const search=m("input");search.type="search";search.ariaLabel="بحث في الوكالات";
    search.placeholder="الاسم، اللوحة، الشاصي، المركبة أو رقم الطلب";
    const filter=ui.select("تصنيف الوكالات",[["","كل الحالات"],["ready","جاهزة للطلب"],["pending","غير واصل"],["open","غير منجزة"],["done","منجزة"]],this.filter||"");
    const branches=ui.select("الفرع",[["","جميع الفروع"],...names.map(name=>[name,name])],this.branch);
    const print=ui.button("إصدار طلب وكالات",()=>this.pick(api));
    print.className="agency-primary";print.insertAdjacentHTML("afterbegin",Archive.icon("print"));
    const add=ui.button("+ وكالة",()=>this.edit(api));
    bar.append(search,branches,filter);
    if(writing.length)bar.append(add,print);
    search.value=this.query||"";
    const headings=["الاسم","الفرع","الشركة","اللوحة","الشاصي","ملاحظات الفورمة","الاستلام","ملاحظة المتابعة","الإنجاز"];
    const grid=m("div","agency-grid agency-head");
    for(const title of headings)grid.append(m("span","",title));
    const count=m("span","agency-count");
    bar.append(count);
    const normalize=s=>searchKey(s).replace(/[-_/]/g,"");
    const byId=new Map(batches.map(b=>[b.id,b]));
    const matchesSearch=rowSearch(row=>{
      const b=byId.get(row.batch);
      return [row.name,row.branch,row.plate,row.vin,row.car,row.model,row.notes,row.memo,this.company(row.company),
        b&&b.number+"/"+b.year,b&&b.year+"/"+b.number];
    },normalize);
    const paint=()=>{
      this.query=search.value;this.filter=filter.value;this.branch=branches.value;
      const waiting=this.candidates(api).length;
      print.disabled=!waiting;
      add.disabled=!!this.branch&&!writing.includes(this.branch);
      const term=normalize(search.value),groups=new Map();let n=0;
      for(const row of items){
        if(this.branch&&row.branch!==this.branch)continue;
        const b=byId.get(row.batch);
        if(filter.value==="ready"&&(b||!row.received)||filter.value==="pending"&&row.received||
            filter.value==="done"&&!row.completed||filter.value==="open"&&row.completed)continue;
        if(!matchesSearch(row,term))continue;
        if(!groups.has(row.batch))groups.set(row.batch,[]);
        groups.get(row.batch).push(row);n++;
      }
      count.textContent=n+" وكالة";
      const frag=document.createDocumentFragment();
      const group=(b,rows)=>{
        if(!rows?.length)return;
        const line=m("header","agency-group");
        line.append(m("strong","",b?"طلب رقم "+b.number+" / "+b.year:"بانتظار الطلب"),
          m("span","",b?[this.date(b.date),rows.length+" وكالة",b.revision>1?"تعديل "+(b.revision-1):""].filter(Boolean).join(" · "):waiting+" جاهزة"));
        if(b?.printable){
          const actions=m("div");
          actions.append(ui.button("عرض وطباعة",()=>this.preview(api,b,null,true)));
          if(b.editable)actions.append(ui.button("تعديل الطلب",()=>this.pick(api,b)));
          line.append(actions);
        }
        frag.append(line);
        for(const row of rows){
          const write=writing.includes(row.branch);
          const item=m(write?"button":"div","agency-grid agency-item");
          if(write){item.type="button";item.onclick=()=>this.edit(api,row,b);}
          const cell=(text,cls="")=>{const node=m("span",cls,text||"—");item.append(node);return node;};
          cell(row.name,"agency-name").append(m("small","",[row.car,row.model].filter(Boolean).join(" ")));
          cell(row.branch,"agency-branch");cell(this.company(row.company));cell(row.plate).dir="auto";cell(row.vin,"agency-vin").dir="ltr";
          cell(row.notes,"agency-note");
          cell(row.received?"واصل":"غير واصل",row.received?"agency-positive":"agency-muted");
          cell(row.memo,"agency-note");
          cell(row.completed?"منجزة":"غير منجزة",row.completed?"agency-positive":"agency-muted");
          frag.append(item);
        }
      };
      group(null,groups.get(null));for(const b of batches)group(b,groups.get(b.id));
      if(!n)frag.append(m("p","agency-empty",term||filter.value?"لا توجد وكالات مطابقة.":"لا توجد وكالات في هذا الفرع."));
      body.replaceChildren(frag);
    };
    search.oninput=filter.onchange=branches.onchange=paint;paint();
    root.append(bar,grid,body);return root;
  },
  dialog(api,title){
    const m=this.make,dlg=m("dialog","agency-dialog"),head=m("header"),close=m("button","","إغلاق");
    close.type="button";close.onclick=()=>dlg.close();dlg.dir="rtl";dlg.ariaLabel=title;
    head.append(m("strong","",title),close);const error=m("output");
    error.setAttribute("role","alert");dlg.append(head,error);document.body.append(dlg);
    const abort=()=>dlg.close();
    api.ticket.addEventListener("abort",abort,{once:true});
    dlg.onclose=()=>{api.ticket.removeEventListener("abort",abort);dlg.remove();};
    const run=async fn=>{
      if(dlg.inert)return;
      dlg.inert=true;error.textContent="جارٍ التنفيذ…";
      try{await fn();error.textContent="";}catch(e){error.textContent=e.message;}
      finally{dlg.inert=false;}
    };
    dlg.oncancel=e=>{if(dlg.inert)e.preventDefault();};
    dlg.showModal();
    return {dlg,run,close,error};
  },
  edit(api,row={},batch){
    const m=this.make,locked=batch&&!batch.editable;
    const branch=row.branch||[this.branch,Cloud.documentBranch(Cloud.company.id),"الدورة",api.writing[0]].find(n=>api.writing.includes(n));
    const {dlg,run}=this.dialog(api,row.id?"متابعة الوكالة · "+branch:"إضافة وكالة");
    const form=m("form","agency-edit"),controls={};
    const add=(key,title,input,wide=false)=>{
      const label=m("label",wide?"agency-wide":"");
      const value=row[key]??(key==="company"?Cloud.company.id:"");
      if(input.type==="checkbox")input.checked=!!value;else input.value=value;
      input.disabled=!!locked&&key!=="completed";
      input.name=key;controls[key]=input;
      label.append(m("span","",title),input);form.append(label);
    };
    const text=(name,title,wide=false)=>{
      const field=m(wide?"textarea":"input");field.maxLength=wide?1000:180;
      add(name,title,field,wide);
    };
    if(!row.id){
      const picker=api.ui.select("فرع الوكالة",api.writing.map(name=>[name,name]),branch);
      add("branch","الفرع",picker,true);picker.value=branch;picker.required=true;
    }
    text("name","اسم الزبون");controls.name.required=true;
    add("company","الشركة",api.ui.select("الشركة",Cloud.brands.map(c=>[c.id,c.name]),row.company));
    text("plate","اللوحة");Plate.bind(controls.plate);
    text("vin","الشاصي");controls.vin.dir="ltr";
    text("car","المركبة");text("model","الموديل");
    text("notes","ملاحظات الفورمة",true);text("memo","ملاحظة المتابعة",true);
    const state=(key,label)=>{const input=m("input");input.type="checkbox";add(key,label,input);};
    state("received","واصل");state("completed","منجزة");
    const check=()=>{
      controls.completed.disabled=!batch||!controls.received.checked;
      if(controls.completed.disabled)controls.completed.checked=false;
    };
    controls.received.onchange=check;check();
    controls.vin.onchange=()=>{const value=VehicleYear.read(controls.vin.value);if(value)controls.model.value=value;};
    if(batch)form.append(m("small","agency-wide",locked?"تعديل هذا الطلب غير متاح. يمكنك تحديث الإنجاز فقط.":"لتغيير النسخة المطبوعة اختر «تعديل الطلب» وأكّد طباعته خلال أسبوع من أول إصدار."));
    const save=m("button","agency-primary agency-wide","حفظ");
    form.append(save);dlg.append(form);
    form.onsubmit=e=>{
      e.preventDefault();
      run(async()=>{
        if(!locked&&(!controls.name.value.trim()||(!controls.plate.value.trim()&&!controls.vin.value.trim())))throw Error("أدخل الاسم واللوحة أو الشاصي.");
        const fields={id:row.id,version:row.version,branch};
        for(const [k,v] of Object.entries(controls))if(!v.disabled)fields[k]=v.type==="checkbox"?v.checked:v.value.trim();
        if(!controls.received.checked)fields.completed=false;
        await api.call("save",fields);dlg.close();await api.reload();
      });
    };
  },
  candidates(api,batch){
    // A branch filter must never silently remove the other branches on correction.
    return api.records.items.filter(i=>i.received&&api.writing.includes(i.branch)&&
      (i.batch?i.batch===batch?.id:!this.branch||i.branch===this.branch));
  },
  pick(api,batch){
    const m=this.make,{dlg,run}=this.dialog(api,batch?"تعديل الطلب "+batch.number+" / "+batch.year:"طلب وكالات · "+(this.branch||"جميع الفروع"));
    const list=m("div","agency-pick"),set=new Set(),btn=m("button","agency-primary");
    const change=()=>{btn.textContent="معاينة الطلب ("+set.size+")";btn.disabled=!set.size;};
    for(const row of this.candidates(api,batch)){
      const line=m("label"),input=m("input");input.type="checkbox";
      input.checked=!batch||!!row.batch;input.disabled=row.completed;
      if(input.checked)set.add(row.id);
      input.onchange=()=>{if(input.checked)set.add(row.id);else set.delete(row.id);change();};
      line.append(input,m("strong","",row.name),m("small","agency-branch",row.branch),m("span","",[row.plate,row.vin].filter(Boolean).join(" · ")));
      if(batch&&!row.batch)line.append(m("small","","إضافة"));
      list.append(line);
    }
    btn.onclick=()=>run(async()=>{await this.preview(api,batch,[...set],false);dlg.close();});
    change();dlg.append(m("p","","الوكالات الواصلة فقط. غير المحددة تبقى بانتظار الطلب."),list,btn);
  },
  async preview(api,batch,ids,original){
    const m=this.make,choice={batch:batch?.id,ids,original};
    const view=await api.call("preview",choice);
    if(api.ticket.aborted)return;
    const {dlg,run,close,error}=this.dialog(api,"طلب وكالات · "+view.number+" / "+view.year);
    dlg.classList.add("agency-preview");
    const frame=m("iframe");frame.title="معاينة طلب الوكالات";dlg.append(frame);
    const controls=m("footer"),print=m("button","agency-primary",original?"إعادة الطباعة":batch?"طباعة واستبدال":"طباعة الطلب");
    controls.append(print);dlg.append(controls);
    const job={...choice,request:crypto.randomUUID(),token:view.token};
    let reserved=false;
    const cancel=async()=>{
      if(reserved){await api.call("cancel",job);reserved=false;}
    };
    const confirm=()=>{
      close.disabled=true;dlg.oncancel=e=>e.preventDefault();
      const accept=m("button","agency-primary","تمت الطباعة"),retry=m("button","","لم تتم الطباعة");
      accept.onclick=()=>run(async()=>{
        await api.call("confirm",job);reserved=false;dlg.close();await api.reload();
      });
      retry.onclick=()=>run(async()=>{try{await cancel();}finally{dlg.close();}});
      controls.replaceChildren(m("strong","","هل تمت الطباعة؟"),accept,retry);
    };
    print.disabled=true;
    print.onclick=()=>run(async()=>{
      if(!original){await api.call("prepare",job);reserved=true;}
      try{
        frame.contentWindow.focus();
        frame.contentWindow.print();
        if(!original)confirm();
      }catch(e){await cancel();throw e;}
    });
    try{
      await this.sheet(frame,view);
      print.disabled=false;
    }catch{error.textContent="تعذّر تحميل خط الطلب أو شعار المجموعة. أعد فتح المعاينة.";}
  },
  async sheet(frame,view){
    const doc=frame.contentDocument;
    doc.documentElement.dir="rtl";doc.documentElement.lang="ar";
    const el=(tag,txt)=>{const node=doc.createElement(tag);if(txt!=null)node.textContent=txt;return node;};
    const font=el("link");font.rel="stylesheet";font.href=new URL("assets/css/contract-font.css",location.href).href;
    const loaded=new Promise((ok,fail)=>{font.onload=ok;font.onerror=fail;});
    const css=el("style",`
      @page{size:A4 portrait;margin:13mm 12mm 14mm}
      *{box-sizing:border-box}body{margin:0;color:#12283d;background:#fff;font:17px/1.45 Alyamama,serif}
      main{max-width:186mm;margin:auto}header,footer{display:flex;align-items:center;justify-content:space-between}
      header{border-bottom:1.1mm solid #193c57;padding:1mm 0 3mm;margin-bottom:4mm;position:relative}
      header:after{content:"";position:absolute;bottom:-1.1mm;right:0;width:29%;height:1.1mm;background:#ae8744;print-color-adjust:exact}
      img{width:43mm;height:13mm;object-fit:contain;filter:brightness(0) saturate(100%) invert(20%) sepia(25%) saturate(1026%) hue-rotate(163deg)}
      small{font-size:15px}b{display:block}h1{font-size:23px;margin:2mm 0;text-align:center}
      p{margin:2mm 0 4mm}table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:16px}
      th,td{border:.25mm solid #8297a5;padding:2mm 1.2mm;text-align:center;overflow-wrap:anywhere;white-space:pre-line}
      th{background:#e4ecf1;font-weight:700;print-color-adjust:exact}thead{display:table-header-group}tr,footer{break-inside:avoid}
      td:nth-child(6){direction:ltr;font:11px/1.4 Arial,sans-serif}footer{margin:7mm 0 20mm;padding:3mm 6mm;border-top:.5mm solid #ae8744}
      @media print{main{zoom:1!important}}
      @media screen{body{background:#d7dde3;padding:10px}main{min-width:180mm;background:white;padding:7mm;min-height:254mm}}
    `);
    doc.head.append(font,css);
    const main=el("main"),header=el("header"),logo=el("img"),meta=el("div");
    logo.src=new URL("assets/media/bakheet-group-white.png",location.href).href;
    logo.alt="مجموعة البخيت";
    meta.append(el("b","العدد  "+view.number+" / "+view.year),el("small","التاريخ  "+this.date(view.date)));
    const branches=new Set(view.rows.map(row=>row.branch));
    header.append(logo,el("b",branches.size===1?"فرع "+view.rows[0].branch:"طلب موحّد للفروع"),meta);
    main.append(header,el("h1","طلب تنظيم وكالات"),el("p","يرجى التفضّل بتنظيم الوكالات الخاصة بالمركبات المدرجة أدناه."));
    const table=el("table"),head=table.createTHead().insertRow(),body=table.createTBody();
    for(const [name,width] of [["ت",4],["الاسم",20],["الفرع",11],["الشركة",13],["اللوحة",11],["رقم الشاصي",24],["الملاحظات",17]]){
      const th=el("th",name);th.style.width=width+"%";head.append(th);
    }
    view.rows.forEach((r,i)=>{
      const tr=body.insertRow();
      for(const value of [i+1,r.name,r.branch,this.company(r.company),r.plate,r.vin,[r.notes,r.memo].filter(Boolean).join("\n")])
        tr.insertCell().textContent=value||"—";
    });
    const footer=el("footer");footer.append(el("b","عدد الوكالات  "+view.rows.length),el("b","مسؤول العقود"),el("b","المصادقة"));
    main.append(table,footer);doc.body.replaceChildren(main);
    await Promise.all([loaded,logo.decode()]);
    await doc.fonts.load("700 17px Alyamama");await doc.fonts.ready;
    const resize=()=>{main.style.zoom=String(Math.min(1,Math.max(.25,(frame.clientWidth-24)/702)));};
    resize();
    const observer=new ResizeObserver(resize);observer.observe(frame);
    frame.closest("dialog").addEventListener("close",()=>observer.disconnect(),{once:true});
    frame.contentWindow.onbeforeprint=()=>main.style.zoom=1;
    frame.contentWindow.onafterprint=resize;
  }
};
