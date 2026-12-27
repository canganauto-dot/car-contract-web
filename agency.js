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
  defaults:{minimum:500000,maximum:null,version:0,title:"طلب تنظيم وكالات",wording:"يرجى التفضّل بتنظيم الوكالات الخاصة بالمركبات المدرجة أدناه."},
  policy(){
    const saved=Cloud.formsReady?Cloud.company?.agencyPolicy:seed.offline?cfg.agencyFees:null;
    return {...this.defaults,...saved};
  },
  dinars(value){
    const raw=normalizeDigits(String(value??"")).replace(/[,،٬.\s]/g,"");
    if(!/^\d{1,24}$/.test(raw))return 0;
    const n=Number(raw);
    return n<1000?n*1000:n;
  },
  required(data,policy=this.policy()){
    if(["yes","no"].includes(data.agencyChoice))return data.agencyChoice==="yes";
    const fees=this.dinars(data.formFees);
    return fees>=policy.minimum&&(policy.maximum==null||fees<=policy.maximum);
  },
  settings(host){
    host.replaceChildren();
    if(!Cloud.formsReady||Cloud.company?.role!=="administrator")return;
    const form=document.createElement("form");
    form.className="agency-settings";
    form.innerHTML='<p>تُضاف الوكالة تلقائياً إذا كانت الرسوم ضمن النطاق، ما لم يُحدّد الموظف الخيار يدوياً.</p>'+
      '<label>الحد الأدنى للرسوم<input name="minimum" inputmode="numeric" dir="ltr" required></label>'+
      '<label>الحد الأعلى للرسوم · اختياري<input name="maximum" inputmode="numeric" dir="ltr" placeholder="بدون حد أعلى"></label>'+
      '<small>بآلاف الدنانير أو بالدينار الكامل. مثال ٥٢٥ و٥٢٥٬٠٠٠ متساويان. الحدّان مشمولان.</small>'+
      '<label>عنوان طلب الوكالات<input name="title" required maxlength="100"></label>'+
      '<label>نص الطلب<textarea name="wording" required rows="3" maxlength="1200"></textarea></label>'+
      '<small>تسري التعديلات على الطلبات الجديدة. تبقى صيغة الطلب المؤرشف كما صدرت.</small>'+
      '<footer><button class="agency-primary">حفظ الإعدادات</button><output role="status"></output></footer>';
    const field=k=>form.elements.namedItem(k),status=form.querySelector("output"),save=form.querySelector("button");
    let policy=this.policy();
    const populate=()=>{
      for(const key of ["minimum","maximum","title","wording"]){
        const value=policy[key];field(key).value=typeof value==="number"?value.toLocaleString("en-US"):value??"";
      }
    };
    populate();host.append(form);
    form.oninput=()=>{status.textContent="";};
    form.onsubmit=async event=>{
      event.preventDefault();
      if(save.disabled||Cloud.company?.role!=="administrator")return;
      const minimum=this.dinars(field("minimum").value),maximum=field("maximum").value.trim()?this.dinars(field("maximum").value):null;
      const title=field("title").value.trim(),wording=field("wording").value.trim();
      if(!minimum||minimum>999999999||maximum!=null&&(maximum<minimum||maximum>999999999)){
        status.textContent="راجع حدود الرسوم. يجب أن تكون موجبة وألا يتجاوز الحد الأدنى الحد الأعلى.";return;
      }
      if(!title||!wording){status.textContent="أدخل العنوان ونص الطلب.";return;}
      status.textContent="جارٍ الحفظ…";save.disabled=true;
      try{
        const settings=await Cloud.call("agency_settings",{workspace:Cloud.company.id,minimum,maximum,title,wording,version:policy.version});
        for(const brand of Cloud.brands)brand.agencyPolicy=settings;
        policy=settings;populate();status.textContent="تم حفظ إعدادات الوكالات.";
        this.refresh();
      }catch(e){
        if(e.status===409){await Cloud.refreshStaffSession().catch(()=>{});status.textContent="تغيّرت الإعدادات. أعد فتح القسم لمراجعة النسخة الأحدث.";}
        else status.textContent=e.message;
      }finally{save.disabled=false;}
    };
  },
  refresh(){
    const active=SalesForms.active;
    if(active&&!active.published||active?.revising)this.paint($("salesWorkspace")?.querySelector('[data-key="agencyChoice"]'),active.data);
    if(typeof d!=="undefined"&&d)this.paint($("contractPaper")?.querySelector('[data-key="agencyChoice"]'),d);
  },
  options(data){
    return [["",this.required({formFees:data.formFees})?"وكالة · تلقائي":"بدون وكالة · تلقائي"],["yes","وكالة"],["no","بدون وكالة"]];
  },
  paint(input,data){
    if(!input?.options?.length)return;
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
  company(row){
    return row.companyName||Cloud.brands.find(c=>c.id===row.company)?.name||
      cfg.companies.find(c=>c.id===row.company)?.name||seed.config.companies.find(c=>c.id===row.company)?.name||row.company||"—";
  },
  branchName(row){return row.branchLabel||row.branch;},
  make(tag,cls,text){
    const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;
  },
  memoOptions:new Map([
    ["واصل","paid"],["غير واصل","unpaid"],["يسدد عند الاستلام","later"],
    ["نقص بالرسوم","fees"],["إلا بأمر الإدارة","hold"],["واصل بأمر الإدارة","approved"]
  ]),
  memoEditor(value=""){
    const m=this.make,box=m("div","agency-memo"),choices=m("div","agency-memo-options"),area=m("textarea");
    choices.setAttribute("role","group");choices.ariaLabel="ملاحظة المتابعة";
    // Keep the stored note printable as plain text, including older free-form notes.
    const [first,...rest]=(value||"").split("\n"),parts=first.split("، ");
    const presets=parts.every(note=>this.memoOptions.has(note))?parts:[];
    const selected=new Set(presets);
    area.name="memo";area.rows=2;area.maxLength=1000;area.value=presets.length?rest.join("\n"):value||"";
    if(area.value)selected.add(null);
    area.ariaLabel="نص الملاحظة";area.placeholder="اكتب الملاحظة";area.hidden=true;
    const previous=m("span","agency-memo-previous",area.value);
    previous.hidden=!area.value;
    const buttons=new Map();
    const update=()=>{
      for(const [note,button] of buttons)
        button.setAttribute("aria-pressed",String(note===""?!selected.size:selected.has(note)));
    };
    for(const [note,tone] of [...this.memoOptions,["","empty"],[null,"manual"]]){
      const button=m("button","",note===null?"ملاحظة يدوية":note||"بدون ملاحظة");
      button.type="button";button.dataset.tone=tone;
      button.ariaLabel=button.textContent;
      button.onclick=()=>{
        if(note==="")selected.clear();
        else if(selected.has(note)&&(note!==null||!area.hidden))selected.delete(note);
        else selected.add(note);
        if(!selected.has(null)||note===null){
          previous.hidden=true;area.hidden=!selected.has(null);
          if(!area.hidden)area.focus();
        }
        update();
      };
      choices.append(button);buttons.set(note,button);
    }
    update();box.append(choices,previous,area);
    return {box,area,focus:()=>buttons.get(selected.size?selected.values().next().value:"").focus(),get value(){
      const notes=[...selected].filter(Boolean).join("، ");
      return [notes,selected.has(null)&&area.value.trim()].filter(Boolean).join("\n");
    }};
  },
  date(value){return String(value||"").slice(0,10).split("-").reverse().join("/");},
  async open(ui,ticket,quiet,slot=ui.registerSlot("archive","agencies")){
    const scope={workspace:Cloud.company.id};
    const call=(op,p={},silent=false)=>Cloud[silent?"request":"call"]("agency_"+op,{...p,...scope},true,ticket);
    const version=this.lastChange;
    const show=(records,at)=>{
      ui.listUpdated=at;
      const reload=()=>{
        if(ui.listTicket!==ticket)return;
        ui.registerCache.clear("agencies");
        return ui.open("archive");
      };
      const names=records.branches.map(b=>b.name),writing=records.branches.filter(b=>b.write).map(b=>b.name);
      const key=Cloud.accessScope();
      if(this.scope!==key){
        this.scope=key;this.query="";this.filter="";this.branch="";
      }
      if(!names.includes(this.branch))this.branch="";
      const api={records,call,writing,ui,reload,ticket};
      ui.displayedRows=[];ui.listing=true;
      ui.showContent("agencies",this.register(api,names));
    };
    try{
      if(!quiet&&slot?.value&&this.allowed()){
        show(slot.value,slot.time);
        if(slot.fresh)return;
      }
      const records=await call("list",{},true);
      if(ticket.aborted||ui.listTicket!==ticket||!this.allowed())return;
      if(version!==this.lastChange||((quiet||slot?.value)&&(ui.content.contains(document.activeElement)||document.querySelector(".agency-dialog[open],.agency-register[data-changing]"))))return;
      const at=Date.now();
      if(slot?.put(records,at)&&ui.contentView==="agencies"){ui.listUpdated=at;return;}
      show(records,at);
    }catch(error){
      if(ticket.aborted)return;
      if([401,403].includes(error.status))ui.clearRestrictedRegister();
      if(quiet||slot?.value){ui.status.textContent=error.message;return;}
      ui.showContent("agency-error",this.make("p","",error.message),ui.button("إعادة المحاولة",()=>ui.open("archive")));
    }
  },
  register(api,names){
    const {records,ui,writing}=api,{items,batches}=records;
    const m=this.make,root=m("section","agency-register forms-register"),bar=m("div","agency-bar"),body=m("div","agency-body");
    const search=m("input");search.type="search";search.ariaLabel="بحث في الوكالات";
    search.placeholder="الاسم، اللوحة، الشاصي، المركبة أو رقم الطلب";
    const filter=ui.select("تصنيف الوكالات",[["","كل الحالات"],["ready","جاهزة للطلب"],["pending","غير محددة للطلب"],["open","غير منجزة"],["done","منجزة"]],this.filter||"");
    const branches=ui.select("الفرع",[["","جميع الفروع"],...names.map(name=>[name,name])],this.branch);
    const print=ui.button("إصدار طلب وكالات",()=>this.pick(api));
    print.className="agency-primary";print.insertAdjacentHTML("afterbegin",Archive.icon("print"));
    const add=ui.button("+ وكالة",()=>this.edit(api));
    bar.append(search,branches,filter);
    if(writing.length)bar.append(add,print);
    search.value=this.query||"";
    const headings=["الاسم","الفرع","الشركة","اللوحة والشاصي","إدراج بالطلب","ملاحظة المتابعة","الإنجاز"];
    const grid=m("div","agency-grid agency-head");
    for(const title of headings)grid.append(m("span","",title));
    const count=m("span","agency-count");
    bar.append(count);
    const normalize=s=>searchKey(s).replace(/[-_/]/g,"");
    const byId=new Map(batches.map(b=>[b.id,b]));
    const matchesSearch=rowSearch(row=>{
      const b=byId.get(row.batch);
      return [row.name,row.branch,row.branchLabel,row.plate,row.vin,row.car,row.model,row.memo,this.company(row),
        b&&b.number+"/"+b.year,b&&b.year+"/"+b.number];
    },normalize);
    api.busy=0;
    api.updateToolbar=()=>{
      const editing=!!root.querySelector(".agency-inline"),busy=!!api.busy||editing;
      search.disabled=branches.disabled=filter.disabled=busy;
      root.toggleAttribute("data-changing",busy);
      print.disabled=busy||!this.candidates(api).length;
      add.disabled=busy||!!this.branch&&!writing.includes(this.branch);
      for(const btn of root.querySelectorAll(".agency-group button"))btn.disabled=busy;
    };
    api.commit=(old,fresh,node)=>{
      this.lastChange=(this.lastChange||0)+1;
      const index=items.indexOf(old);
      if(index<0)items.unshift(fresh);else items[index]=fresh;
      if(!node||this.query||this.filter||(!fresh.batch&&fresh.completed!==old.completed))return paint();
      node.replaceWith(this.row(api,fresh,byId.get(fresh.batch)));
      const ready=root.querySelector(".agency-ready-count");
      if(ready)ready.textContent=this.candidates(api).length+" جاهزة";
    };
    root.addEventListener("click",e=>{
      if(root.hasAttribute("data-changing")&&e.target.closest(".agency-item :is(button,.agency-include)")&&!e.target.closest(".agency-inline")){
        e.preventDefault();e.stopPropagation();
      }
    },true);
    const paint=()=>{
      this.query=search.value;this.filter=filter.value;this.branch=branches.value;
      const waiting=this.candidates(api).length;
      const term=normalize(search.value),groups=new Map(),finished=[];let n=0;
      for(const row of items){
        if(this.branch&&row.branch!==this.branch)continue;
        const b=byId.get(row.batch);
        if(filter.value==="ready"&&(b||row.completed||!row.received)||filter.value==="pending"&&row.received||
            filter.value==="done"&&!row.completed||filter.value==="open"&&row.completed)continue;
        if(!matchesSearch(row,term))continue;
        n++;
        if(!row.batch&&row.completed){finished.push(row);continue;}
        if(!groups.has(row.batch))groups.set(row.batch,[]);
        groups.get(row.batch).push(row);
      }
      count.textContent=n+" وكالة";
      const frag=document.createDocumentFragment();
      const group=(b,rows,done=false)=>{
        if(!rows?.length)return;
        const line=m("header","agency-group");
        const title=b?"طلب رقم "+b.number+" / "+b.year:done?"منجزة دون طلب":"بانتظار الطلب";
        const detail=b?[this.date(b.date),rows.length+" وكالة",b.revision>1?"تعديل "+(b.revision-1):""].filter(Boolean).join(" · "):
          done?rows.length+" وكالة":waiting+" جاهزة";
        line.append(m("strong","",title),m("span",b||done?"":"agency-ready-count",detail));
        if(b?.printable){
          const actions=m("div");
          actions.append(ui.button("عرض وطباعة",()=>this.preview(api,b,null,true)));
          if(b.editable)actions.append(ui.button("تعديل الطلب",()=>this.pick(api,b)));
          if(b.deletable){
            const remove=Archive.labelButton(ui.button("",()=>this.deleteBatch(api,b)),"trash","حذف الطلب رقم "+b.number+" / "+b.year);
            remove.className="agency-delete";
            actions.append(remove);
          }
          line.append(actions);
          if(!b.editable)line.append(m("small","",b.deletable?"انتهت مهلة التعديل":"متابعة الإنجاز فقط"));
        }
        frag.append(line);
        for(const row of rows)frag.append(this.row(api,row,b));
      };
      group(null,groups.get(null));for(const b of batches)group(b,groups.get(b.id));
      group(null,finished,true);
      if(!n)frag.append(m("p","agency-empty",term||filter.value?"لا توجد وكالات مطابقة.":"لا توجد وكالات في هذا الفرع."));
      body.replaceChildren(frag);api.updateToolbar();
    };
    root.append(bar,grid,body);search.oninput=filter.onchange=branches.onchange=paint;paint();
    return root;
  },
  // Edits commit just the changed field and the version we actually saw.
  row(api,row,batch){
    const m=this.make,write=api.writing.includes(row.branch),editable=write&&(!batch||batch.editable);
    const item=m("div","agency-grid agency-item");
    const cell=(text,cls="")=>{const node=m("span",cls,text||"—");item.append(node);return node;};
    const name=cell(row.name,"agency-name");
    name.append(m("small","",[row.car,row.model].filter(Boolean).join(" ")));
    if(editable){
      const details=m("button","agency-details");details.type="button";
      details.ariaLabel=details.title="تعديل بيانات "+row.name;
      details.innerHTML=Archive.icon("edit");details.onclick=()=>this.edit(api,row,batch);
      name.append(details);
    }
    cell(this.branchName(row),"agency-branch");cell(this.company(row),"agency-brand");
    const vehicle=m("span","agency-identifiers"),plate=m("bdi","",Plate.printed(row.plate)||"—"),vin=m("bdi","agency-vin",row.vin||"—");
    plate.dir=Plate.direction(row.plate||"");vin.dir="ltr";vehicle.append(plate,vin);item.append(vehicle);
    const setBusy=busy=>{
      item.inert=busy;
      item.toggleAttribute("data-saving",busy);
      api.busy+=busy?1:-1;
      api.updateToolbar();
    };
    const save=async changes=>{
      if(item.inert||api.busy)return;
      setBusy(true);
      try{
        const fresh=await api.call("save",{id:row.id,version:row.version,branch:row.branch,...changes},true);
        if(!api.ticket.aborted)api.commit(row,fresh,item);
      }catch(error){
        if(api.ticket.aborted)return;
        if(error.status===409){
          await Feedback.notice("عُدّلت الوكالة من مستخدم آخر. راجع آخر بياناتها قبل إعادة المحاولة.");
          await api.reload();
        }else await Feedback.error(error);
      }finally{setBusy(false);}
    };
    const toggle=(key,on,off,enabled,reason)=>{
      const value=row[key],title=value?on:off;
      const badge=m(enabled?"button":"span","agency-state "+(value?"agency-positive":"agency-muted"),title);
      badge.dataset.state=key;
      if(enabled){
        badge.type="button";badge.setAttribute("aria-pressed",String(value));
        badge.title="تغيير الحالة إلى "+(value?off:on);
        badge.onclick=()=>save({[key]:!value});
      }else if(reason)badge.title=reason;
      item.append(badge);
    };
    // Preserve existing selections. The saved inclusion flag is independent of the memo.
    const include=m("label","agency-include"),check=m("input");
    check.type="checkbox";check.name="received";check.checked=row.received;
    check.disabled=!editable||row.completed;
    check.ariaLabel="إدراج "+row.name+" في الطلب";
    include.title=row.completed?"ألغِ الإنجاز أولاً":!editable?"لا يمكن تعديل هذا الطلب":
      batch?"يُطبّق التغيير عند تعديل الطلب وإعادة طباعته":"حدّد لإدراج الاسم في الطلب";
    check.onchange=async()=>{
      await save({received:check.checked});
      if(check.isConnected)check.checked=row.received;
    };
    include.append(check,m("span","","إدراج بالطلب"));item.append(include);
    const note=m("div","agency-note");item.append(note);
    const display=()=>{
      const open=m(editable?"button":"span","agency-note-text",row.memo||(editable?"＋ ملاحظة":"—"));
      open.dataset.tone=this.memoOptions.get(row.memo?.split(/، |\n/)[0])||(row.memo?"manual":"empty");
      open.title=row.memo||"ملاحظة المتابعة";
      if(editable){
        open.type="button";open.ariaLabel="ملاحظة "+row.name;
        open.onclick=()=>{
          const edit=m("form","agency-inline"),accept=m("button","agency-primary","حفظ"),cancel=m("button","","إلغاء");
          const editor=this.memoEditor(row.memo);
          cancel.type="button";cancel.onclick=()=>{display();api.updateToolbar();};
          edit.onsubmit=e=>{
            e.preventDefault();const memo=editor.value.trim();
            if(memo.length>1000)return Feedback.notice("يجب ألّا تتجاوز الملاحظات ١٠٠٠ حرف.");
            if(memo===(row.memo||""))return cancel.click();
            save({memo});
          };
          edit.onkeydown=e=>{
            if(e.key==="Escape"){e.stopPropagation();cancel.click();}
            if(e.key==="Enter"&&(e.ctrlKey||e.metaKey))edit.requestSubmit();
          };
          edit.append(editor.box,accept,cancel);note.replaceChildren(edit);api.updateToolbar();editor.focus();
        };
      }
      note.replaceChildren(open);
    };
    display();
    toggle("completed","منجزة","غير منجزة",write&&(batch||row.completed)&&row.received,"متاح بعد إدراج الاسم وإصدار الطلب");
    return item;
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
    const m=this.make;
    if(batch&&!batch.editable)return;
    const branch=row.branch||[this.branch,Cloud.documentBranch(Cloud.company.id),"الدورة",api.writing[0]].find(n=>api.writing.includes(n));
    const {dlg,run}=this.dialog(api,row.id?"متابعة الوكالة · "+this.branchName(row):"إضافة وكالة");
    const form=m("form","agency-edit"),controls={};
    const add=(key,title,input,wide=false)=>{
      const label=m("label",wide?"agency-wide":"");
      const value=row[key]??"";
      if(input.type==="checkbox")input.checked=!!value;else input.value=value;
      input.name=key;controls[key]=input;
      label.append(m("span","",title),input);form.append(label);
    };
    const text=(name,title)=>{
      const field=m("input");field.maxLength=180;
      add(name,title,field);
    };
    const choice=(key,title,value,names,wide=false)=>{
      const input=m("input");
      add(key,title,input,wide);
      input.ariaLabel=title;input.required=true;input.maxLength=180;input.value=value;
      input.placeholder="اختر من القائمة أو اكتب الاسم";
      const options=[...new Set(names.filter(Boolean))];
      Workspace.bindChoices(input,q=>options.filter(n=>searchKey(n).includes(searchKey(q))).map(value=>({value})));
    };
    choice("branchLabel","الفرع",row.branchLabel||branch,api.records.branches.map(b=>b.name),true);
    controls.branchLabel.after(m("small","","للسجل والطباعة فقط. تبقى الوكالة تابعة لفرع "+branch+"."));
    text("name","اسم الزبون");controls.name.required=true;
    const brands=new Map(Cloud.brands.map(c=>[c.name,c.id]));
    if(row.company)brands.set(this.company(row),row.company);
    const manual=api.records.items.filter(r=>r.company==="").map(r=>r.companyName);
    choice("companyName","الشركة",this.company(row.id?row:{company:Cloud.company.id}),[...brands.keys(),...manual]);
    text("plate","اللوحة");Plate.bind(controls.plate);
    text("vin","الشاصي");controls.vin.dir="ltr";
    text("car","المركبة");text("model","الموديل");
    const editor=this.memoEditor(row.memo),{box}=editor;
    box.classList.add("agency-wide");
    box.prepend(m("span","","ملاحظة المتابعة · يمكن اختيار أكثر من ملاحظة"));form.append(box);controls.memo=editor;
    if(!row.id){
      const input=m("input");input.type="checkbox";add("received","إدراج الاسم في الطلب",input,true);
    }
    controls.vin.onchange=()=>{const value=VehicleYear.read(controls.vin.value);if(value)controls.model.value=value;};
    if(batch)form.append(m("small","agency-wide",api.records.unlimitedEdits
      ?"لتغيير النسخة المطبوعة اختر «تعديل الطلب» وأكّد طباعته."
      :"لتغيير النسخة المطبوعة اختر «تعديل الطلب» وأكّد طباعته خلال أسبوع من أول إصدار."));
    const save=m("button","agency-primary agency-wide","حفظ");
    form.append(save);dlg.append(form);
    form.onsubmit=e=>{
      e.preventDefault();
      run(async()=>{
        if(!controls.name.value.trim()||(!controls.plate.value.trim()&&!controls.vin.value.trim()))throw Error("أدخل الاسم واللوحة أو الشاصي.");
        const fields={id:row.id,version:row.version,branch};
        for(const [k,v] of Object.entries(controls))if(!v.disabled)fields[k]=v.type==="checkbox"?v.checked:v.value.trim();
        if(!fields.branchLabel||!fields.companyName)throw Error("أدخل اسم الفرع والشركة.");
        if(fields.memo.length>1000)throw Error("يجب ألّا تتجاوز الملاحظات ١٠٠٠ حرف.");
        if(fields.branchLabel===branch)fields.branchLabel="";
        fields.company=brands.get(fields.companyName)||"";
        if(fields.company)delete fields.companyName;
        const saved=await api.call("save",fields);dlg.close();
        if(!api.ticket.aborted)api.commit(row,saved);
      });
    };
  },
  deleteBatch(api,batch){
    if(!batch.deletable||api.ticket.aborted||api.busy)return;
    const m=this.make,rows=api.records.items.filter(i=>i.batch===batch.id);
    const branches=[...new Set(rows.map(i=>this.branchName(i)))].join("، ");
    const {dlg,run}=this.dialog(api,"حذف الطلب رقم "+batch.number+" / "+batch.year+"؟");
    const footer=m("footer"),cancel=m("button","","إلغاء");
    cancel.onclick=()=>dlg.close();
    const remove=DeleteMotion.button(dlg,()=>run(async()=>{
      try{
        await api.call("delete",{batch:batch.id,revision:batch.revision,releasesNumber:batch.releasesNumber});
      }catch(error){
        if(api.ticket.aborted)return;
        if(error.status!==403&&error.status!==409)throw error;
        dlg.close();
        await Feedback.notice(error.status===409
          ?"تغيّر الطلب أو تجري طباعته حالياً. راجع القائمة المحدّثة قبل الحذف."
          :"لم يعد حذف هذا الطلب متاحاً لك. ستُحدّث قائمة الطلبات.");
        return api.reload();
      }
      this.lastChange=(this.lastChange||0)+1;
      dlg.close();
      await api.reload();
    }));
    footer.append(cancel,remove);
    const numbering=batch.releasesNumber
      ?"هذا آخر طلب صادر. سيأخذ الطلب الجديد في السنة نفسها العدد "+batch.number+"."
      :"لن يتغيّر تسلسل الأعداد بحذف هذا الطلب.";
    dlg.append(m("strong","",rows.length+" وكالة · "+branches),m("p","",numbering),
      m("p","","سيُحذف الطلب بالكامل. تعود الوكالات غير المنجزة إلى قائمة الانتظار، وتبقى المنجزة بحالتها. لن تُحذف الأسماء أو الملاحظات."),footer);
    cancel.focus();
  },
  candidates(api,batch){
    // A branch filter must never silently remove the other branches on correction.
    return api.records.items.filter(i=>i.received&&api.writing.includes(i.branch)&&
      (i.batch?i.batch===batch?.id:!i.completed&&(!this.branch||i.branch===this.branch)));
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
      line.append(input,m("strong","",row.name),m("small","agency-branch",this.branchName(row)),m("span","",[Plate.printed(row.plate),row.vin].filter(Boolean).join(" · ")));
      if(batch&&!row.batch)line.append(m("small","","إضافة"));
      list.append(line);
    }
    btn.onclick=()=>run(async()=>{await this.preview(api,batch,[...set],false);dlg.close();});
    change();dlg.append(m("p","","تُدرج الأسماء المحددة بعلامة صح فقط. تبقى البقية بانتظار الطلب."),list,btn);
  },
  async preview(api,batch,ids,original){
    const m=this.make,choice={batch:batch?.id,ids,original};
    const view=await api.call("preview",choice);
    if(api.ticket.aborted)return;
    const {dlg,run,close,error}=this.dialog(api,"طلب وكالات · "+view.number+" / "+view.year);
    dlg.classList.add("agency-preview");
    const frame=m("iframe");frame.title="معاينة طلب الوكالات";
    // Firefox replaces the initial blank document while the logo is decoding.
    // Build the sheet only once the preview document is actually mounted.
    const ready=new Promise(resolve=>{
      frame.addEventListener("load",resolve,{once:true});
      dlg.addEventListener("close",resolve,{once:true});
    });
    frame.srcdoc="<!doctype html><html><head></head><body></body></html>";
    dlg.append(frame);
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
      await ready;
      if(!dlg.open||api.ticket.aborted)return;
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
      @page{size:A4 portrait;margin:8mm}
      *{box-sizing:border-box}
      body{margin:0;color:#102639;background:#fff;font:700 10.5pt/1.3 Alyamama,serif}
      main{max-width:193mm;margin:auto}
      header{display:grid;grid-template-columns:36mm minmax(0,1fr) 36mm;align-items:center;gap:2mm;
        border-bottom:.6mm solid #193c57;padding-bottom:1.2mm;position:relative;break-after:avoid}
      header:after{content:"";position:absolute;bottom:-.6mm;right:0;width:29%;height:.6mm;background:#ae8744;print-color-adjust:exact}
      img{width:33mm;height:10mm;object-fit:contain;filter:brightness(0) saturate(100%) invert(20%) sepia(25%) saturate(1026%) hue-rotate(163deg)}
      header>div{text-align:center;overflow-wrap:anywhere}header>div:last-child{text-align:end}
      small{display:block;font-size:9.5pt}h1{font-size:14pt;line-height:1.18;margin:0}
      h1,p{overflow-wrap:anywhere;white-space:pre-line;break-after:avoid}p{margin:1.2mm 0 1.5mm}
      table{width:100%;border-collapse:collapse;table-layout:fixed;font:700 12pt/0.9 Alyamama,serif;
        -webkit-print-color-adjust:exact;print-color-adjust:exact}
      th,td{border:.2mm solid #788f9f;padding:.36mm .65mm 0;text-align:center;vertical-align:middle;
        font:inherit;overflow-wrap:anywhere;white-space:pre-line}
      th{padding-block:.73mm .37mm;background:#dce7ef}
      .agency-row.shaded td{background:#eff4f8}
      thead{display:table-header-group}tr,tbody:last-of-type{break-inside:avoid}
      td bdi{display:block;unicode-bidi:isolate;font:inherit}
      td[colspan]{border:none;padding:0;white-space:normal}
      footer{display:flex;align-items:center;justify-content:space-between;
        margin-top:2mm;padding:1mm 4mm 4mm;border-top:.35mm solid #ae8744}
      @media print{main{zoom:1!important}}
      @media screen{body{background:#d7dde3;padding:10px}main{width:210mm;max-width:none;background:white;padding:8mm 8.5mm;min-height:297mm}}
    `);
    doc.head.append(font,css);
    const main=el("main"),header=el("header"),logo=el("img"),meta=el("div");
    logo.src=new URL("assets/media/bakheet-group-white.png",location.href).href;
    logo.alt="مجموعة البخيت";
    meta.append(el("b","العدد  "+view.number+" / "+view.year),el("small","التاريخ  "+this.date(view.date)));
    const branches=new Set(view.rows.map(row=>this.branchName(row)));
    const text=view.requestText||AgencyChoice.defaults;
    const heading=el("div");
    heading.append(el("h1",text.title),el("small",branches.size===1?"فرع "+this.branchName(view.rows[0]):"طلب موحّد للفروع"));
    header.append(logo,heading,meta);
    main.append(header,el("p",text.wording));
    const table=el("table"),head=table.createTHead().insertRow();
    for(const [name,width] of [["ت",4],["الاسم",25],["الفرع",9],["الشركة",12],["اللوحة",11],["رقم الشاصي",21],["الملاحظات",18]]){
      const th=el("th",name);th.style.width=width+"%";head.append(th);
    }
    // A separate final row group keeps the signatures with the last entries
    // even when a long request spans several sheets. The headings still repeat.
    const body=table.createTBody(),closing=view.rows.length>2?table.createTBody():body;
    view.rows.forEach((r,i)=>{
      const tr=(i<view.rows.length-2?body:closing).insertRow();
      tr.className=i%2?"agency-row shaded":"agency-row";
      for(const value of [i+1,r.name,this.branchName(r),this.company(r)])tr.insertCell().textContent=value||"—";
      const plate=el("bdi",Plate.printed(r.plate)||"—"),vin=el("bdi",r.vin||"—");
      plate.dir=Plate.direction(r.plate||"");vin.dir="ltr";
      tr.insertCell().append(plate);
      tr.insertCell().append(vin);
      tr.insertCell().textContent=r.memo||"—";
    });
    const footer=el("footer");footer.append(el("b","عدد الوكالات  "+view.rows.length),el("b","مسؤول العقود"),el("b","المصادقة"));
    const signatures=closing.insertRow().insertCell();
    signatures.colSpan=head.cells.length;signatures.append(footer);
    main.append(table);doc.body.replaceChildren(main);
    await Promise.all([loaded,logo.decode()]);
    await doc.fonts.load("700 12pt Alyamama");await doc.fonts.ready;
    // Fit the same A4 sheet used for printing without changing column widths.
    const resize=()=>{main.style.zoom=String(Math.min(1,Math.max(.25,(doc.documentElement.clientWidth-22)/(210*96/25.4))));};
    resize();
    const observer=new ResizeObserver(resize);observer.observe(frame);
    frame.closest("dialog").addEventListener("close",()=>observer.disconnect(),{once:true});
    frame.contentWindow.onbeforeprint=()=>main.style.zoom=1;
    frame.contentWindow.onafterprint=resize;
  }
};
