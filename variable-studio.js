// One editor for stored inputs, composite text, per-item values and numeric rules.
const VariableStudio={
  markup:`
    <header><div><h2 id="vsTitle">المتغيرات والمعادلات</h2><small data-place="scope"></small></div>
      <button type="button" name="new">＋ متغير جديد</button><button type="button" name="close" aria-label="إغلاق">×</button></header>
    <div class="vs-body">
      <aside>
        <div class="vs-document">
          <label>العقد أو الكتاب<select name="documentFilter"><option value="">كل العقود والكتب</option></select></label>
          <label>الورقة<select name="sheetFilter" disabled><option value="">كل الأوراق</option></select></label>
          <label data-place="linked" hidden><input type="checkbox" name="withDependencies">تضمين المتغيرات الداخلية</label>
        </div>
        <input name="search" type="search" placeholder="ابحث بالاسم أو الرمز" aria-label="بحث">
        <div class="vs-filters"><select name="filter" aria-label="تصفية المتغيرات"></select><small data-place="count"></small></div>
        <div class="vs-list" data-place="list" aria-label="المتغيرات"></div>
      </aside>
      <main>
        <p data-place="empty" hidden></p>
        <fieldset>
          <div class="vs-id">
            <label>اسم المتغير<input name="label" maxlength="90" required></label>
            <label>الرمز<input name="key" dir="ltr" maxlength="64" required></label>
            <label>مصدر القيمة<select name="source"></select></label>
          </div>
          <section data-place="conditions" class="vs-conditions">
            <div class="vs-line"><strong>ارتباطات الشركة والمركبة</strong>
              <button type="button" name="addCase">＋ شرط</button></div>
            <small data-place="ruleHint"></small>
            <div data-place="cases"></div>
            <div data-place="otherwise" hidden>
              <small>يُطبّق أول شرط مطابق من الأعلى. استخدم {{value}} للقيمة الأصلية أو رمز متغير آخر بين قوسين مزدوجين.</small>
              <label>عند عدم التطابق<select name="otherwise"><option value="show">عرض القيمة الأصلية</option><option value="hide">إخفاء</option></select></label>
            </div>
          </section>
          <div data-place="literal" class="vs-literal" hidden>
            <div class="vs-line"><strong>النص المعروض</strong><button type="button" name="formatSource" aria-expanded="false">تنسيق النتيجة</button></div>
            <div data-place="rows" class="vs-rows"></div>
          </div>
          <div class="vs-expression" data-place="math">
            <div class="vs-line"><strong>معادلة الحساب</strong><bdi data-place="computed" dir="auto"></bdi><select name="format" aria-label="تنسيق النتيجة"><option value="number">رقم</option><option value="money">مبلغ بفواصل</option><option value="words">المبلغ كتابةً</option></select></div>
            <textarea dir="ltr" rows="2" name="expression" spellcheck="false" maxlength="500" aria-label="معادلة الحساب" placeholder="total - deposit - extras"></textarea>
            <div class="vs-line vs-functions" data-place="functions"></div>
            <small>مثال <bdi dir="ltr">MAX(0, total - deposit - extras)</bdi> · أدخل الرمز دون أقواس مزدوجة. معادلة العرض لا تغيّر رصيد الأرشيف أو جدول السداد.</small>
          </div>
          <div class="vs-text" data-place="presentation">
            <label data-place="variant" hidden><span data-place="variantLabel"></span><select name="settlementPart"></select></label>
            <small data-place="variantHint" hidden></small>
            <div class="vs-line"><strong data-place="textTitle">النص المعروض</strong>
              <button name="bold" type="button" aria-label="عريض" title="عريض" aria-pressed="false"><b>B</b></button>
              <span data-place="palette"></span>
              <input type="color" name="color" value="#aa2434" aria-label="لون مخصص" title="لون مخصص">
              <button name="clear" type="button">مسح التنسيق</button>
            </div>
            <textarea name="text" dir="rtl" rows="4" spellcheck="false" maxlength="6000" aria-label="النص المعروض"></textarea>
            <div class="vs-line vs-insert"><select name="insert" aria-label="اختر متغيراً للإدراج"></select>
              <button type="button" name="add">إدراج</button><small data-place="selection">اللون والعريض للنص كله أو للجزء المحدد</small></div>
            <small data-place="valueHint" hidden>استخدم <bdi dir="ltr">{{value}}</bdi> لإدخال قيمة هذا المتغير عند ملء العقد أو الكتاب.</small>
            <label data-place="ownValue" hidden>القيمة الافتراضية لهذا المتغير
              <textarea name="ownValue" dir="auto" rows="2" maxlength="2000" placeholder="اختياري"></textarea>
            </label>
          </div>
          <div data-place="fill" class="vs-fill">
            <label>يظهر في<select name="scope"></select></label>
            <label data-place="group">مجموعة الملء<select name="group"></select></label>
            <label data-place="order">الترتيب<input name="order" type="number" min="1" max="999" step="1"></label>
            <label data-place="hidden"><input type="checkbox" name="hidden"> إخفاء الخانة</label>
          </div>
          <div class="vs-links"><strong>المتغيرات المستخدمة</strong><div data-place="deps"></div></div>
          <div class="vs-preview"><div class="vs-line"><strong>المعاينة</strong><small data-place="condition"></small></div>
            <div class="vs-sample" data-place="try">
              <select name="sampleCompany" aria-label="الشركة للمعاينة"></select>
              <select name="sampleVehicle" aria-label="المركبة للمعاينة"></select>
              <small data-place="matched"></small>
            </div>
            <div data-place="output" dir="auto"></div></div>
          <details data-place="impact"><summary>العقود والكتب المتأثرة</summary>
            <small>حسب رموز القوالب، بما فيها الأوراق المشروطة. تبقى النسخ المؤرشفة على إعدادات إصدارها.</small>
            <div data-place="uses"></div></details>
          <details class="vs-code"><summary>مصدر القيمة وطريقة الحساب</summary><p data-place="hint"></p><pre dir="ltr" data-place="code"></pre></details>
        </fieldset>
      </main>
    </div>
    <footer><button name="remove" type="button"></button><output name="status" role="status"></output><button type="button" class="primary" name="save">حفظ التعديلات</button></footer>`,
  types:{native:"قيمة النظام",input:"خانة ملء",text:"نص مركّب",formula:"معادلة",company:"حسب الشركة",vehicle:"حسب المركبة",toggle:"تشغيل وإيقاف"},
  // Editing a word shifts the following ranges. Tokens are indivisible, even in RTL text.
  style(text,marks,start,end,change){
    if(start===end){start=0;end=text.length;}
    for(const token of text.matchAll(/\{\{\w+\}\}/g)){
      const tail=token.index+token[0].length;
      if(start<tail&&end>token.index){start=Math.min(start,token.index);end=Math.max(end,tail);}
    }
    const edges=[...new Set([start,end,...marks.flatMap(m=>[m.start,m.end])])].sort((a,b)=>a-b);
    const out=[];
    for(let i=1;i<edges.length;i++){
      const a=edges[i-1],b=edges[i],old=marks.find(m=>m.start<=a&&a<m.end);
      const mark={...old,...(a>=start&&b<=end?change:{}),start:a,end:b};
      if(!mark.bold)delete mark.bold;
      if(!mark.color)delete mark.color;
      if(!mark.bold&&!mark.color)continue;
      const last=out.at(-1);
      if(last?.end===a&&last.bold===mark.bold&&last.color===mark.color)last.end=b;
      else out.push(mark);
    }
    return out;
  },
  moveMarks(before,after,marks){
    let pos=0,tail=0;
    while(pos<before.length&&before[pos]===after[pos])pos++;
    while(tail<Math.min(before.length,after.length)-pos&&before.at(-1-tail)===after.at(-1-tail))tail++;
    const stop=before.length-tail,delta=after.length-before.length;
    return marks.map(m=>({...m,start:m.start>=stop?m.start+delta:Math.min(m.start,pos),
      end:m.end<=pos?m.end:m.end>=stop?m.end+delta:pos})).filter(m=>m.end>m.start);
  },
  // Old formatting rules can wrap an entire original clause in {{value}}.
  // Expand only authored templates, never the resolved data of a customer.
  editableText(key,spec,type){
    const template=VariableRules.defaultText(key);
    const text=spec.text??(type==="text"?spec.value??"":spec.expression||key==="warrantyService"?"{{value}}":template);
    const marks=clone(spec.marks||[]);
    if(type!=="native"||spec.expression||key==="warrantyService"||template==="{{value}}"||!text.includes("{{value}}"))
      return {text,marks};
    const tokens=[...text.matchAll(/\{\{value\}\}/g)];
    const expanded=text.replaceAll("{{value}}",()=>template);
    if(expanded.length>6000)return {text,marks};
    const offset=pos=>tokens.reduce((next,token)=>pos<=token.index?next:next+template.length-Math.min(token[0].length,pos-token.index),pos);
    return {text:expanded,marks:marks.map(m=>({...m,start:offset(m.start),end:offset(m.end)})).filter(m=>m.end>m.start)};
  },
  settlementExample(key){
    const payments=key==="settlementPayments"||key==="settleRows",single=key==="settlementSingle";
    const extras=["01","02","03"].map((month,i)=>({amount:["500000","1000000","1500000"][i],date:"2027-"+month+"-15",enabled:true}));
    const sample={total:payments?"3000000":"3500000",payment:"1000000",count:single?"1":"3",contractDate:"2026-12-15",firstDate:"2027-01-15",
      extras:payments?extras:[],bookValues:{settlementMode:payments?"payments":"installments"}};
    if(key==="settlementSummary")sample.bookValues.settlementText="تفاصيل إضافية";
    return BookModels.repayment(sample,false).fields;
  },
  async open(initial){
    if(seed.offline||$("variableStudio"))return;
    await SharedDefaults.ready();
    if($("variableStudio"))return;
    const dialog=document.createElement("dialog");
    dialog.id="variableStudio";dialog.dir="rtl";dialog.setAttribute("aria-labelledby","vsTitle");
    dialog.innerHTML=this.markup;
    const q=name=>dialog.querySelector('[name="'+name+'"]'),slot=name=>dialog.querySelector('[data-place="'+name+'"]');
    const button=(host,text,action)=>{
      const b=document.createElement("button");b.type="button";b.textContent=text;b.onclick=action;host.append(b);return b;
    };
    const admin=SheetLibrary.canManage();
    const shared=SharedDefaults.enabled&&(!SharedDefaults.pages||!!PagesTemplates.endpoint||Cloud.enabled);
    slot("scope").textContent=admin?(shared?"إعدادات مشتركة للعقود والكتب":"إعدادات محفوظة على هذا الجهاز"):"عرض فقط · الحفظ لمدير النظام";
    const balance=calculate(d),base=variableBase(balance);
    if(Schedule.entries?.length)Object.assign(base,Schedule.values({id:-1}));
    const native=new Set([...Object.keys(base).filter(k=>typeof base[k]!=="object"&&!Object.hasOwn(d.bookValues||{},k)),...Object.keys(VariableRules.templates),...Object.keys(VariableRules.clauses),"warrantyService","extras",
      ...Object.values(dataDefs).flat().map(([k])=>k),...fixedDefs.map(([k])=>k)]);
    // Scan the effective sheets, not obsolete copies inside unrelated layouts.
    // The same index drives the impact list and the deletion guard.
    const index=SheetLibrary.sources().map(([scope,name])=>{
      try{
        const sheets=SheetLibrary.pages(scope);
        if(scope==="contract:external"&&!sheets.some(p=>p.id===0))
          sheets.push(TransferLetter.template(ContractTemplates.scoped(cfg.design,scope)));
        const pages=sheets.map(p=>{
          if(p.id===1&&scope==="contract:exchange")Exchange.stagedPayment(p);
          const keys=VariableRules.pageKeys(p);
          return {name:p.name,keys};
        });
        return {scope,name,pages};
      }catch{return {scope,name};}
    });
    const used=new Set(index.flatMap(item=>item.pages?.flatMap(page=>[...page.keys])||[]));
    const protectedKeys=new Set(["branch","number","numberBranch"]);
    const omit=new Set("customerPhoto updatedAt recordId formSellerId templateId printCompanyId numberYear numberRequest numberUnconfirmed companyId".split(" "));
    let rules=VariableRules.rules(),current="",dirty=false,saving=false,marks=[],original="",target=q("text");
    const part=q("settlementPart"),summary="settlementSummary";
    let owner="";
    const options=key=>{
      const scope=documentFilter.value;
      if(!VariableWording.applies(key,scope))return [];
      if(key===summary)return Object.keys(BookModels.settlementClauses);
      if(key==="warrantyService")return ["deepalService","changanService"];
      if(key==="bankName"&&scope==="book:184101")return ["openBankName"];
      if(key==="bankName"&&scope==="book:184102")return ["closeBankName"];
      return VariableWording.options(key);
    };
    const isPart=key=>Object.hasOwn(BookModels.settlementClauses,key)||VariableWording.isPart(key);
    const groupKey=key=>key===current&&owner?owner:key;
    const activeKey=()=>current||q("key").value.trim();
    part.onchange=async()=>{
      const key=part.value;
      if(await allowed())load(key,true,owner);
      else part.value=current;
    };
    const title=key=>rules[key]?.label||FieldStudio.label(key);
    for(const key of [...used,...Object.keys(VariableWording.groups),...Object.keys(VariableWording.parts)])if(VariableRules.systemKey(key))native.add(key);
    const kind=key=>VariableRules.companyKey(key)?"company":rules[key]?.source||(native.has(key)?"native":"input");
    const keys=()=>[...new Set([...Object.keys(rules),...used,...native])].filter(k=>VariableRules.validKey(k)&&!omit.has(k)&&
      !BookModels.settlementPart(k)&&!VariableWording.isPart(k)&&!/^external(Buyer|Seller)Represented$/.test(k));
    const status=(msg="",bad=false)=>{q("status").textContent=msg;q("status").classList.toggle("is-error",bad);};
    const allowed=async()=>!saving&&(!dirty||await Feedback.ask("لديك تعديلات غير محفوظة. هل تريد تجاهلها؟","تجاهل التعديلات"));
    const close=async()=>{if(await allowed())dialog.close();};
    dialog.onclose=()=>dialog.remove();
    dialog.oncancel=e=>{e.preventDefault();close();};
    q("close").onclick=close;
    q("new").hidden=q("save").hidden=!admin;
    dialog.querySelector("fieldset").disabled=!admin;
    q("filter").add(new Option("كل المتغيرات",""));
    q("filter").add(new Option("المعدّلة والمضافة","changed"));
    q("filter").add(new Option("ارتباطات الشركة والمركبة","linkedRules"));
    q("filter").add(new Option("النصوص والصيغ","wording"));
    q("filter").add(new Option("تحتوي على متغيرات","nested"));
    q("filter").add(new Option("جدول الأقساط","schedule"));
    for(const [key,label] of Object.entries(this.types))q("filter").add(new Option(label,key));
    q("scope").add(new Option("كل المستندات",""));
    const documentFilter=q("documentFilter"),sheetFilter=q("sheetFilter");
    const groups=new Map();
    for(const {scope,name} of index){
      q("scope").add(new Option(name,scope));
      const kind=scope.split(":")[0];
      if(!groups.has(kind)){
        const group=document.createElement("optgroup");
        group.label=kind==="contract"?"العقود":"الكتب";
        groups.set(kind,group);documentFilter.append(group);
      }
      groups.get(kind).append(new Option(name,scope));
    }
    // Filtering is a view over the existing shared definitions. It never
    // changes their binding, permitted documents or deletion checks.
    const chosenDocument=()=>index.find(item=>item.scope===documentFilter.value);
    const visibleFields=()=>{
      const doc=chosenDocument();
      if(!doc)return null;
      const pages=sheetFilter.value===""?doc.pages:[doc.pages?.[Number(sheetFilter.value)]];
      const direct=new Set((pages||[]).flatMap(page=>page?[...page.keys]:[]));
      const included=q("withDependencies").checked?VariableRules.fieldsFor(direct,rules,doc.scope):direct;
      return {direct,included};
    };
    for(const [key,label] of Object.entries(FieldStudio.groups))q("group").add(new Option(label,key));
    const select=async key=>{
      if((groupKey(current)!==key||!key)&&await allowed()){
        if(isPart(key)&&options(owner).includes(key))load(key,true,owner);
        else load(key);
      }
    };
    const relations=(k,source=rules)=>{
      const types=new Set();
      for(const id of VariableRules.fieldsFor([k],source)){
        const type=source[id]?.source||kind(id);
        if(type==="company"||source[id]?.cases?.some(r=>r.company))types.add("الشركة");
        if(type==="vehicle"||["warrantyService","deepalService","changanService"].includes(id)||
           source[id]?.cases?.some(r=>r.vehicle||r.brand))types.add("المركبة");
      }
      return [...types].join(" و");
    };
    const origin=(key,source,linked)=>{
      if(Object.hasOwn(TransferLetter.contactFields,key))
        return "جدول أحمد شهاب يعرض وكلاء أربيل والسليمانية ودهوك فقط. يمكنك تخصيص القيمة لكل شركة، وتُؤخذ الخانات غير المحدّدة من دليل الكتاب.";
      if(key==="competentCourt")return "تظهر محكمة أربيل لشركة أحمد شهاب ومحكمة بغداد/الكرادة للشركتين الأخريين ما لم تغيّر النص.";
      if(key==="transferAddressee")return "يُستخدم اسم وكيل الفرع عند توفره، وإلّا يظهر المخاطَب المحدّد للشركة. القيمة المخصّصة هنا لها الأولوية.";
      if(key==="warrantyText"||owner==="warrantyService"||["deepalService","changanService"].includes(key))
        return "يختار النظام فقرة الصيانة لشانجان أو ديبال حسب علامة المركبة. يُحذف بند الضمان عند تحديد «خارج الضمان».";
      if(source==="company")return "تظهر القيمة المقابلة للشركة المطبوعة على الورقة.";
      if(source==="vehicle")return "تظهر قيمة المركبة المختارة من قائمة المركبات، بما في ذلك أسماؤها البديلة.";
      return linked?"يتغيّر النص حسب "+linked+".":"أضف شرطاً لربط النص بشركة أو علامة أو مركبة محدّدة.";
    };
    const list=()=>{
      const filter=q("filter").value,term=searchKey(q("search").value);
      const matches=k=>!filter||(filter==="changed"?!!rules[k]||options(k).some(id=>rules[id]):
        filter==="wording"?options(k).length>0||VariableRules.defaultText(k)!=="{{value}}"||!!rules[k]?.text||["company","vehicle","toggle","text"].includes(kind(k))||!!rules[k]?.value:
        filter==="linkedRules"?relations(k):
        filter==="nested"?VariableRules.dependencies(k,rules[k]).length>0:
        filter==="schedule"?VariableRules.scheduleKey(k):kind(k)===filter);
      const scoped=visibleFields();
      const visible=keys().filter(k=>(!scoped||scoped.included.has(k))&&matches(k)&&
        searchKey(k+"\u001f"+title(k)).includes(term)).sort((a,b)=>title(a).localeCompare(title(b),"ar"));
      slot("count").textContent=visible.length;
      const fragment=document.createDocumentFragment();
      for(const key of visible){
        const b=button(fragment,title(key),()=>select(key));
        b.dataset.key=key;b.setAttribute("aria-current",String(key===groupKey(current)));
        const code=document.createElement("bdi");code.dir="ltr";code.textContent=key;b.append(code);
        if(filter==="linkedRules"){
          const tag=document.createElement("small");tag.textContent=relations(key);b.append(tag);
        }
        if(scoped&&!scoped.direct.has(key)){
          const tag=document.createElement("small");tag.textContent="متغير داخلي";b.append(tag);
        }
        b.title=this.types[kind(key)];
      }
      slot("list").replaceChildren(fragment);
      if(!visible.length)slot("list").textContent=chosenDocument()&&!chosenDocument().pages?
        "تعذّر قراءة أوراق هذا النموذج.":"لا توجد متغيرات مطابقة";
      return visible;
    };
    const refreshFilter=()=>{
      const visible=list();
      if(dirty)return; // A filter must never discard edits in progress.
      if(!visible.length){
        slot("empty").textContent=slot("list").textContent;
        slot("empty").hidden=false;
        dialog.querySelector("fieldset").hidden=q("remove").hidden=q("save").hidden=true;
        status();
      }else if(!visible.includes(groupKey(current))||!slot("empty").hidden||
        options(owner).length!==Math.max(0,part.options.length-1)||current!==owner&&!options(owner).includes(current))
        load(visible.includes(groupKey(current))?groupKey(current):visible[0]);
      slot("list").scrollTop=0;
    };
    documentFilter.onchange=()=>{
      const pages=chosenDocument()?.pages||[];
      sheetFilter.replaceChildren(new Option("كل الأوراق",""));
      pages.forEach((page,i)=>sheetFilter.add(new Option((i+1)+" · "+(page.name||"ورقة بلا عنوان"),String(i))));
      sheetFilter.disabled=!pages.length;
      slot("linked").hidden=!pages.length;
      refreshFilter();
    };
    sheetFilter.onchange=q("withDependencies").onchange=q("filter").onchange=refreshFilter;
    q("search").oninput=refreshFilter;
    const showPresentation=show=>{
      slot("presentation").hidden=!show;
      q("formatSource").setAttribute("aria-expanded",String(show));
      q("formatSource").textContent=show?"إخفاء التنسيق":"تنسيق النتيجة";
    };
    q("formatSource").onclick=()=>showPresentation(slot("presentation").hidden);
    const picker=q("insert");
    const syncInsert=()=>{q("add").disabled=picker.disabled||!picker.value;};
    picker.onchange=syncInsert;
    const populateInsert=type=>{
      const composite=type==="text";
      q("text").placeholder=composite?"مثال: المركبة {{car}}، الشاصي {{vin}}":"";
      picker.disabled=protectedKeys.has(current);
      picker.replaceChildren();
      if(composite){
        const prompt=new Option("اختر متغيراً لإدراجه في النص","",true,true);
        prompt.disabled=true;
        picker.add(prompt);
      }
      if(owner!==summary&&!isPart(current))picker.add(new Option(composite?"قيمة هذا المتغير · value":"القيمة الأصلية · value","value"));
      const local=owner===summary?VariableRules.dependencies(current,null):
        [...new Set([...VariableWording.localFields(current,VariableRules.defaultText(current)),...VariableWording.extraFields(current)])];
      const available=keys().filter(k=>k!==owner&&k!==current&&!local.includes(k)).sort((a,b)=>title(a).localeCompare(title(b),"ar"));
      const nested=document.createElement("optgroup");
      nested.label="نصوص مركّبة محفوظة";
      if(composite)picker.append(nested);
      for(const id of [...local,...available]){
        const label=VariableWording.isLocal(current,id)?VariableWording.fields[id]:title(id);
        const option=new Option(label+" · "+id,id);
        if(composite&&rules[id]?.source==="text")nested.append(option);
        else picker.add(option);
      }
      if(!nested.childElementCount)nested.remove();
      syncInsert();
    };
    const displaySource=()=>{
      const type=q("source").value,spec=rules[current]||{};
      populateInsert(type);
      const math=type==="formula"||type==="computed"||Object.hasOwn(VariableRules.outputs,current);
      slot("math").hidden=!math;
      slot("fill").hidden=["native","computed"].includes(type)||VariableRules.companyKey(current);
      slot("rows").replaceChildren();
      const items=type==="company"?cfg.companies:type==="vehicle"?cfg.cars:type==="toggle"?[{id:"on",name:"عند التفعيل"},{id:"off",name:"عند الإلغاء"}]:type==="input"?[{id:"value",name:"القيمة الافتراضية"}]:[];
      slot("literal").hidden=!items.length;
      slot("textTitle").textContent=items.length?"تنسيق القيمة وإضافة نص حولها":"النص المعروض";
      showPresentation(!items.length||type==="input"||q("text").value!=="{{value}}"||marks.length>0);
      for(const item of items){
        const row=document.createElement("label"),input=document.createElement("textarea");
        input.rows=2;input.dir="auto";
        row.textContent=type==="company"?BranchBrands.choice(item,items):item.name;input.dataset.value=item.id;input.maxLength=2000;
        const actual=type==="company"?VariableRules.companyText(current,item):item.values?.[current];
        input.value=type==="input"?q("ownValue").value:type==="toggle"?spec[item.id]??"":spec.values?.[item.id]??actual??"";
        if(type==="company"&&VariableRules.companyKey(current)&&spec.values?.[item.id]==null)input.defaultValue=input.value;
        input.placeholder="قيمة نصية";row.append(input);slot("rows").append(row);
      }
      const calculation=["total","deposit","remaining","last","balancingLast","extras","count","payment","lastDate","phaseCount","phaseSecondCount","duration"].includes(current);
      const code=VariableWording.isPart(current)?(owner.startsWith("exchange")?VariableWording.exchange:owner==="duration"?VariableWording.term:VariableWording.render):
        calculation?(["cash","external"].includes(d.contractType)?calculateCash:calculate):
        current.endsWith("Words")?words:current.startsWith("bill")?splitBills:
        current==="warrantyService"?selectedBrand:type==="formula"?arithmetic:
        current.startsWith("exchange")?VariableWording.exchange:
        current.startsWith("cash")?Cash.context:current.startsWith("external")?External.context:
        current.startsWith("settlement")?BookModels.repayment:VariableRules.scheduleKey(current)?Schedule.values:
        current in VariableRules.templates?null:current.endsWith("Date")||current==="date"?dateLabel:type==="native"?variableBase:null;
      slot("code").textContent=code?String(code):VariableRules.templates[current]||"";
      slot("code").hidden=!slot("code").textContent;
      slot("hint").textContent=(math?"عدّل معادلة العرض في الأعلى. الحسابات المالية في الأرشيف وجدول السداد تبقى وفق حساب النظام. ":"")+
        (type==="text"?"اكتب النص مع الرموز بين أقواس مزدوجة. ":type==="native"?"يعني {{value}} القيمة الأصلية لهذا المتغير. ":"تُقرأ القيمة حسب المصدر المحدد في الأعلى. ")+
        (code?"الكود الأصلي للقراءة فقط.":"");
    };
    const companies=cfg.companies.map(c=>[c.id,BranchBrands.choice(c,cfg.companies)]);
    const cars=cfg.cars.map(c=>["car:"+c.id,c.name]);
    const effects={show:"إظهار القيمة",hide:"إخفاء",replace:"تغيير النص"};
    const choices=(el,items,selected="")=>{
      for(const [value,label] of items)el.add(new Option(label,value));
      el.value=selected;
      if(el.selectedIndex<0)el.add(new Option("غير متاح · "+selected,selected,true,true));
    };
    choices(q("sampleCompany"),[["","شركة المستند"],...companies]);
    choices(q("sampleVehicle"),[["","مركبة المستند"],...cars]);
    const caseList=slot("cases");
    const appendCase=(rule={})=>{
      const row=document.createElement("div");row.className="vs-case";
      row.innerHTML='<select aria-label="الشركة"></select><select aria-label="العلامة أو المركبة"></select><select aria-label="الإجراء"></select><span></span><textarea aria-label="النص البديل" maxlength="2000" dir="auto" rows="2" placeholder="النص البديل"></textarea>';
      const [company,vehicle,effect]=row.querySelectorAll("select"),text=row.querySelector("textarea"),tools=row.querySelector("span");
      choices(company,[["","كل الشركات"],...companies],rule.company);
      choices(vehicle,[["","كل المركبات"],["brand:changan","شانجان"],["brand:deepal","ديبال"],...cars],
        rule.brand?"brand:"+rule.brand:rule.vehicle?"car:"+rule.vehicle:"");
      choices(effect,Object.entries(effects),rule.effect||"hide");
      text.value=rule.text||"";text.hidden=effect.value!=="replace";
      effect.oninput=()=>text.hidden=effect.value!=="replace";
      const move=(label,icon,fn)=>{
        const b=button(tools,icon,()=>{fn();dirty=true;preview();});
        b.title=label;b.setAttribute("aria-label",label);
      };
      move("تقديم الشرط","↑",()=>row.previousElementSibling?.before(row));
      move("تأخير الشرط","↓",()=>row.nextElementSibling?.after(row));
      move("حذف الشرط","×",()=>row.remove());
      caseList.append(row);
    };
    q("addCase").onclick=()=>{appendCase();dirty=true;preview();caseList.lastChild.firstChild.focus();};
    const readCases=()=>Array.from(caseList.children,row=>{
      const [company,vehicle,effect]=row.querySelectorAll("select");
      const rule={effect:effect.value};
      if(company.value)rule.company=company.value;
      if(vehicle.value)rule[vehicle.value.startsWith("brand:")?"brand":"vehicle"]=vehicle.value.split(":").slice(1).join(":");
      if(effect.value==="replace")rule.text=row.querySelector("textarea").value;
      return rule;
    });
    const specFor=()=>{
      const source=q("source").value,label=q("label").value.trim();
      const spec={source:source==="computed"?"native":source,label:current!==owner?title(current):label};
      if(!slot("fill").hidden)spec.scope=q("scope").value;
      // Editing one company must not freeze the other companies' current names,
      // or replace a branch-specific addressee with the shared fallback.
      const vals=Object.fromEntries([...slot("rows").querySelectorAll("[data-value]")].filter(input=>
        source!=="company"||!VariableRules.companyKey(current)||rules[current]?.values?.[input.dataset.value]!=null||input.defaultValue!==input.value
      ).map(input=>[input.dataset.value,input.value]));
      if(q("text").value!==(current==="warrantyService"?"{{value}}":VariableRules.defaultText(current))||source==="text")spec.text=q("text").value;
      if(VariableRules.hasInput(spec)){
        Object.assign(spec,vals,{group:q("group").value,order:Number(q("order").value),hidden:q("hidden").checked});
        if(source==="text")spec.value=q("ownValue").value;
      }else if(["company","vehicle"].includes(source))spec.values=vals;
      if(!slot("math").hidden){
        const expr=q("expression").value.trim(),format=q("format").value;
        if(source==="formula"||source==="computed"||expr!==VariableRules.outputs[current]||format!==(current.endsWith("Words")?"words":"money")){
          spec.expression=expr;spec.format=format;
        }
      }
      if(marks.length)spec.marks=marks;
      if(caseList.childElementCount){
        spec.cases=readCases();
        if(q("otherwise").value==="hide")spec.otherwise="hide";
      }
      return spec;
    };
    // Build the template index only on request. Cache keys, never customer data or DOM nodes.
    let impactFrame;
    const showImpact=()=>{
      cancelAnimationFrame(impactFrame);
      if(!slot("impact").open)return;
      const host=slot("uses");
      host.textContent="جارٍ فحص القوالب…";
      impactFrame=requestAnimationFrame(()=>{
        if(!dialog.open||!slot("impact").open)return;
        const key=activeKey();
        if(!VariableRules.validKey(key)){host.textContent="أدخل رمز المتغير أولاً.";return;}
        const spec=specFor(),proposed={...rules,[key]:spec};
        host.replaceChildren();
        for(const {scope,name,pages} of index){
          if(!FieldStudio.applies(spec,scope))continue;
          const affected=pages?.filter(page=>VariableRules.fieldsFor(page.keys,proposed,scope).has(key));
          if(affected&&!affected.length)continue;
          const row=document.createElement("div"),heading=document.createElement("strong"),names=document.createElement("span");
          row.dataset.scope=scope;heading.textContent=name;
          names.textContent=affected?[...new Set(affected.map(p=>p.name||"صفحة بلا عنوان"))].join("، "):"تعذّر فحص هذا القالب";
          row.append(heading,names);host.append(row);
        }
        if(!host.childElementCount)host.textContent="لم يُستخدم هذا الرمز في نصوص القوالب المتاحة.";
      });
    };
    slot("impact").ontoggle=showImpact;
    const preview=()=>{
      showImpact();
      const key=activeKey(),spec=specFor(),area=slot("output");
      const fillable=VariableRules.hasInput(spec);
      slot("valueHint").hidden=spec.source!=="text"||fillable;
      slot("ownValue").hidden=spec.source!=="text"||!fillable;
      for(const name of ["order","hidden","group"])slot(name).hidden=!fillable;
      area.replaceChildren();slot("deps").replaceChildren();
      slot("computed").textContent="";
      q("text").classList.toggle("vs-compact",q("text").value.length<65&&!q("text").value.includes("\n"));
      const fail=message=>{status(message,true);q("save").disabled=true;return false;};
      status();q("save").disabled=false;
      slot("otherwise").hidden=!spec.cases;
      q("addCase").disabled=caseList.childElementCount>=50;
      const proposed={...rules,[key]:spec},linked=relations(key,proposed);
      slot("ruleHint").textContent=origin(key,spec.source,linked)+(spec.cases?" الشروط تخصّ العرض والطباعة، وتبقى بيانات الملء والحسابات كما هي.":"");
      slot("try").hidden=!linked&&!spec.cases&&!["vehicle","company"].includes(spec.source);
      slot("matched").textContent="";
      const targets=new Set();
      for(const [i,r] of (spec.cases||[]).entries()){
        const id=JSON.stringify([r.company,r.vehicle,r.brand]);
        if(!r.company&&!r.vehicle&&!r.brand)return fail("اختر شركة أو مركبة للشرط "+(i+1)+".");
        if(targets.has(id))return fail("تكرّر الشرط "+(i+1)+". احذفه أو عدّل الاختيار.");
        targets.add(id);
        if(r.effect!=="replace")continue;
        if(!r.text.trim()||/\{\{|\}\}/.test(r.text.replace(/\{\{\w+\}\}/g,"")))return fail("راجع النص والرموز في الشرط "+(i+1)+".");
        for(const [,name] of r.text.matchAll(/\{\{(\w+)\}\}/g))
          if(name!=="value"&&!native.has(name)&&!Object.hasOwn(rules,name)&&!VariableWording.isLocal(key,name)&&!VariableRules.systemKey(name))
            return fail("متغير غير معروف «"+name+"» في الشرط "+(i+1)+".");
      }
      if(!VariableRules.validKey(key)||(!current&&(keys().includes(key)||BookModels.settlementPart(key)||VariableWording.isPart(key)||$(key)||key in base)))return fail("اختر رمزاً فريداً يبدأ بحرف إنجليزي ويحتوي على حروف وأرقام وشرطة سفلية فقط.");
      if(!slot("math").hidden&&!q("expression").value.trim())return fail("أدخل معادلة الحساب.");
      if(spec.source==="text"&&!spec.text.trim())return fail("أدخل نص المتغير.");
      if(spec.order!==undefined&&!q("order").checkValidity())return fail("الترتيب من ١ إلى ٩٩٩.");
      if(protectedKeys.has(key)&&spec.text!==undefined)return fail("العدد والفرع محجوزان للنظام. يمكنك تنسيق القيمة الأصلية.");
      if(!q("text").value.trim())return fail("اكتب النص أو أدرج القيمة الأصلية.");
      if(marks.length>256)return fail("عدد أجزاء التنسيق كبير. امسح بعض التنسيقات.");
      const sample=groupKey(key)===summary&&key!=="settlementManual"&&!base[key];
      const example=VariableWording.isPart(key);
      const previewBase=sample?{...base,...this.settlementExample(key)}:example?VariableWording.exampleBase(base):{...base};
      const company=cfg.companies.find(c=>c.id===q("sampleCompany").value);
      const car=cfg.cars.find(c=>"car:"+c.id===q("sampleVehicle").value);
      if(company)for(const id of Object.keys(previewBase))if(VariableRules.companyKey(id))previewBase[id]=VariableRules.companyText(id,company)??"";
      if(car)previewBase.car=car.name;
      const context=VariableRules.contextFor(company,car);
      const match=VariableRules.condition(spec,context);
      const index=spec.cases?.indexOf(match)??-1;
      if(spec.cases)slot("matched").textContent=(index<0?"النتيجة الافتراضية":"الشرط "+(index+1))+" · "+effects[match?.effect||"show"];
      const previewBalance=example?{...balance,earlyCount:2,secondCount:4,interval:2}:balance;
      const result=VariableRules.resolve(previewBase,previewBalance,proposed,key,context);
      try{VariableRules.checkLinks(key,proposed);}catch(error){return fail(error.message);}
      const deps=[...new Set([...VariableRules.dependencies(key,spec).filter(id=>!VariableWording.isPart(id)||options(key).includes(id)),
        ...VariableWording.localFields(key,q("text").value)])];
      const choices=new Set(keys());
      for(const id of deps){
        const local=VariableWording.isLocal(key,id);
        const inline=local||Object.hasOwn(BookModels.settlementFields,id);
        const label=local?VariableWording.fields[id]:title(id);
        const chip=button(slot("deps"),label,()=>inline?insert(q("text"),"{{"+id+"}}"):select(id));
        const v=local?VariableWording.examples[id]:result.cache.get(id)?.raw??result.values[id]??"";
        const code=document.createElement("bdi");code.dir="ltr";code.textContent=id;chip.append(code);
        chip.disabled=!inline&&!choices.has(id)&&!isPart(id);
        chip.title=inline?"إدراج "+label:String(v).slice(0,300)||"لا توجد قيمة حالية";
        if(String(v).length&&String(v).length<=28){
          const value=document.createElement("span");value.textContent=String(v);chip.append(value);
        }
      }
      if(!deps.length)slot("deps").textContent="قيمة مباشرة";
      const problem=result.errors.get(key);
      if(problem)return fail(problem.message);
      const dependent=[...result.errors].find(([other])=>VariableRules.fieldsFor([other],proposed).has(key));
      if(dependent)return fail(title(dependent[0])+" · "+dependent[1].message);
      const item=result.cache.get(key);
      if(item){
        VariableRules.paint(area,item.runs);
        if(!slot("math").hidden)slot("computed").textContent=String(item.formatted??"");
      }
      if(!area.textContent)area.textContent=result.values[VariableRules.hidden]?.has(key)?"مخفي وفق الشرط":"لا توجد قيمة في المستند الحالي";
      if(!spec.label)return fail("أدخل اسم المتغير.");
      const differences=result.differences.get(key);
      if(differences)status([...differences].join(" · ")+" · جدول السداد يبقى على الحساب الأصلي.");
      return true;
    };
    const load=(key,explicit=false,root=key)=>{
      owner=root;
      const variants=options(owner);
      if(variants.length&&!explicit){
        const custom=rules[owner];
        if(!custom?.expression&&(!custom?.text||custom.text.includes("{{value}}"))){
          const preferred=owner===summary?variants.find(k=>base[k]):owner==="warrantyService"?selectedBrand()+"Service":
            VariableWording.preferred(owner,base,balance);
          key=variants.includes(preferred)?preferred:variants[0];
        }
      }
      slot("empty").hidden=true;dialog.querySelector("fieldset").hidden=false;q("save").hidden=!admin;
      current=key;dirty=false;target=q("text");
      const spec=rules[key]||{},type=key?kind(key):"text";
      slot("conditions").hidden=protectedKeys.has(key);
      caseList.replaceChildren();
      for(const rule of spec.cases||[])appendCase(rule);
      q("otherwise").value=spec.otherwise||"show";
      q("sampleCompany").value=q("sampleVehicle").value="";
      slot("variant").hidden=slot("variantHint").hidden=!variants.length;
      part.replaceChildren();
      if(variants.length){
        slot("variantLabel").textContent=owner===summary?"صيغة السداد":"الصيغة المراد تعديلها";
        part.replaceChildren(...variants.map(id=>new Option(title(id),id)));
        part.add(new Option(owner===summary?"ترتيب النص والتفاصيل الإضافية":owner==="cashTransferNote"?"الملاحظة اليدوية":
          Object.hasOwn(VariableRules.outputs,owner)?"معادلة المبلغ وتنسيق النتيجة":"تنسيق النتيجة كاملة",owner));
        part.value=key;
        slot("variantHint").textContent=VariableWording.hint(owner,key);
      }
      q("key").readOnly=!!key;q("key").value=groupKey(key);
      q("label").readOnly=key!==owner;q("label").value=key?title(groupKey(key)):"";
      q("source").replaceChildren();
      const locked=type==="native"||VariableRules.companyKey(key);
      for(const [k,name] of Object.entries(this.types))if(locked?k===type:k!=="native")q("source").add(new Option(name,k));
      const customCalc=type==="native"&&key===owner&&!Object.hasOwn(VariableRules.outputs,key)&&!protectedKeys.has(key);
      if(customCalc)q("source").add(new Option("معادلة بديلة","computed"));
      q("source").value=customCalc&&spec.expression?"computed":type;
      q("source").disabled=!!locked&&!customCalc;
      q("text").readOnly=protectedKeys.has(key);
      q("scope").value=spec.scope&&!spec.scope.includes(":")?"contract:"+spec.scope:spec.scope||"";
      if(q("scope").selectedIndex<0)q("scope").add(new Option("نموذج غير متاح",spec.scope,true,true));
      q("group").value=spec.group||"buyerInputs";q("order").value=spec.order||1;q("hidden").checked=!!spec.hidden;
      q("expression").value=spec.expression??VariableRules.outputs[key]??"";
      q("format").value=spec.format||(key.endsWith("Words")?"words":type==="formula"?"number":"money");
      const editable=this.editableText(key,spec,type);
      original=q("text").value=editable.text;
      q("ownValue").value=spec.value??"";
      marks=editable.marks;
      q("remove").hidden=!admin||!rules[key];
      q("remove").textContent=native.has(key)||VariableRules.companyKey(key)?"استعادة الأصل":"حذف المتغير";
      slot("condition").textContent=key==="settlementWaiverText"?"تظهر عند تفعيل فقرة التنازل":key==="warrantyText"?"يُخفى خارج الضمان":key==="warrantyService"?"حسب علامة المركبة":key.startsWith("phase")?"حسب مرحلتي الأقساط":VariableRules.scheduleKey(key)?"تختلف القيمة حسب صفحة الجدول":"";
      if(key==="settlementManual")slot("condition").textContent="يُستخدم عند ترك وصف السداد فارغاً";
      else if(groupKey(key)===summary)slot("condition").textContent=base[key]?"بيانات التسوية الحالية":"مثال توضيحي · تتغيّر الأرقام والتواريخ حسب التسوية";
      else if(VariableWording.isPart(key))slot("condition").textContent="مثال توضيحي · تُستبدل الرموز عند الملء";
      dialog.querySelector("details").open=false;
      dialog.querySelector("main").scrollTop=0;
      displaySource();list();preview();selection();
      const selected=slot("list").querySelector('[aria-current=true]');
      if(selected)selected.scrollIntoView({block:"nearest",inline:"nearest"});
      if(!key){status();q("label").focus();}
    };
    function selection(){
      const t=q("text"),a=t.selectionStart,b=t.selectionEnd;
      q("bold").setAttribute("aria-pressed",String(marks.some(m=>m.bold&&m.start<=(a===b?0:a)&&m.end>=(a===b?t.value.length:b))));
      slot("selection").textContent=a===b?"التنسيق للنص كله أو للجزء المحدد":"التنسيق للجزء المحدد";
    }
    const apply=change=>{
      const t=q("text"),a=t.selectionStart,b=t.selectionEnd;
      marks=this.style(t.value,marks,a,b,change);
      dirty=true;preview();selection();t.focus();t.setSelectionRange(a,b);
    };
    const insert=(field,text,offset=0)=>{
      field.setRangeText(text,field.selectionStart,field.selectionEnd,"end");
      field.focus();field.selectionStart=field.selectionEnd-=offset;
      field.dispatchEvent(new Event("input",{bubbles:true}));
    };
    q("text").onselect=q("text").onclick=q("text").onkeyup=selection;
    q("expression").onfocus=q("text").onfocus=e=>{target=e.target;};
    q("bold").onclick=()=>apply({bold:q("bold").getAttribute("aria-pressed")!=="true"});
    q("clear").onclick=()=>apply({bold:false,color:""});
    q("color").onchange=e=>apply({color:e.target.value});
    for(const [color,label] of [["#203449","كحلي"],["#aa2434","أحمر"],["#116547","أخضر"],["#195dba","أزرق"]]){
      const b=button(slot("palette"),"",()=>apply({color}));b.style.setProperty("--swatch",color);b.title=label;b.ariaLabel=label;
    }
    q("add").onclick=()=>insert(target,target===q("expression")?picker.value:"{{"+picker.value+"}}");
    const help={SUM:"المجموع",MIN:"أصغر قيمة",MAX:"أكبر قيمة",ABS:"القيمة المطلقة",ROUND:"التقريب إلى عدد من المنازل العشرية",
      FLOOR:"التقريب لأسفل",CEIL:"التقريب لأعلى",POS:"واحد إن كان العدد موجباً، وصفر فيما عدا ذلك",IF:"الشرط، النتيجة عند تحققه، النتيجة عند عدم تحققه"};
    for(const [id,caption] of Object.entries(help))button(slot("functions"),id,()=>insert(q("expression"),id+"()",1)).title=caption;
    dialog.querySelector("fieldset").oninput=e=>{
      if(["sampleCompany","sampleVehicle"].includes(e.target.name)){preview();return;}
      if(["color","insert","settlementPart"].includes(e.target.name))return;
      // Keep the same unsaved default when switching between a field and a composite.
      if(q("source").value==="input"&&e.target.dataset.value==="value")q("ownValue").value=e.target.value;
      if(e.target===q("source")){
        const before=original;
        if(q("source").value!=="text"&&!q("text").value)original=q("text").value="{{value}}";
        if(q("source").value==="computed"){
          if(!q("expression").value)q("expression").value="value";
          if(original===VariableRules.defaultText(current))original=q("text").value="{{value}}";
        }
        if(before!==original)marks=[];
        displaySource();target=q("text");
      }
      if(e.target===q("text")){
        marks=this.moveMarks(original,e.target.value,marks);original=e.target.value;selection();
      }
      dirty=true;preview();
    };
    const persist=async(next,key,message)=>{
      if(saving||!admin)return;
      if(!validVariableRules(next))return status("راجع القيم وطول النص ونطاقات تنسيق المتغيرات قبل الحفظ.",true);
      saving=true;dialog.querySelector(".vs-body").inert=true;
      q("save").disabled=q("remove").disabled=q("new").disabled=true;status("جارٍ الحفظ…");
      try{
        if(shared)await SheetLibrary.changeCatalog(layout=>{layout.variableRules=next;});
        else{
          const old=cfg.design,formulas=cfg.formulas;
          const scope=SheetLibrary.catalogScope,layout=SheetLibrary.catalogLayout(old);
          cfg.design={...old,fieldRegistry:next};
          if(layout.variableRules)cfg.design.documentLayouts={...old.documentLayouts,[scope]:{...layout,variableRules:next}};
          cfg.formulas=[];
          try{await saveConfig();}catch(err){cfg.design=old;cfg.formulas=formulas;throw err;}
        }
        rules=VariableRules.rules();dirty=false;
        App.scene=null;Workbench.bookSchema=null;ContractPaper.data=null;buildInputs();render();
        q("search").value="";q("filter").value="";load(key,true,key===current&&owner?owner:key);status(message);
      }catch(error){status(error.message,true);}
      finally{
        saving=false;dialog.querySelector(".vs-body").inert=false;
        q("remove").disabled=q("new").disabled=false;
        if(dirty)q("save").disabled=false;
      }
    };
    q("save").onclick=()=>{
      if(!preview())return;
      const key=activeKey();
      return persist({...rules,[key]:specFor()},key,isPart(key)?"حُفظت صيغة «"+title(key)+"»":"حُفظ المتغير {{"+key+"}}");
    };
    q("remove").onclick=async()=>{
      const key=current,reset=native.has(key)||VariableRules.companyKey(key);
      if(!reset){
        const link=Object.keys(rules).find(k=>k!==key&&VariableRules.dependencies(k,rules[k],true).includes(key));
        if(link)return status("يستخدمه المتغير «"+title(link)+"». عدّل المرجع أولاً.",true);
        const owner=index.find(item=>FieldStudio.applies(rules[key],item.scope)&&item.pages?.some(page=>page.keys.has(key)));
        if(owner){
          const page=owner.pages.find(page=>page.keys.has(key));
          return status("المتغير مستخدم في «"+owner.name+"» على ورقة «"+(page.name||"بلا عنوان")+"». احذف مرجعه أولاً.",true);
        }
        if(index.some(item=>!item.pages&&FieldStudio.applies(rules[key],item.scope)))
          return status("تعذّر التحقق من جميع القوالب. أعد فتح الإعدادات قبل حذف المتغير.",true);
      }
      if(!await Feedback.ask(reset?"استعادة القيمة والتنسيق الأصليين؟":"حذف المتغير «"+title(key)+"»؟",null,{destructive:!reset}))return;
      const next={...rules};delete next[key];
      return persist(next,reset?key:"warrantyText",reset?"استُعيد الأصل":"حُذف المتغير");
    };
    q("new").onclick=()=>select("");
    dialog.addEventListener("keydown",e=>{
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s"){e.preventDefault();q("save").click();}
      if(e.target===q("text")&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="b"){e.preventDefault();q("bold").click();}
    });
    document.body.append(dialog);dialog.showModal();load(keys().includes(initial)?initial:"warrantyText");
    q("search").focus();
  }
};
