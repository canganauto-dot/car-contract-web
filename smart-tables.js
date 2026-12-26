const SmartTables = {
  columns: [
    ["trim", "الطراز", 10],
    ["model", "الموديل", 4],
    ["type", "النوع", 8],
    ["specs", "المواصفات", 18],
    ["qty", "العدد", 4],
    ["price", "السعر", 10],
    ["fuel", "نوع الوقود", 8],
    ["attachments", "المرفقات", 12],
    ["notes", "الملاحظات", 18],
  ],
  parents: new Map(),
  snapshot(data) {
    const result = clone(data);
    for (const rows of Object.values(result.tableData || {}))
      for (const row of rows) {
        if (!row.priceLink) continue;
        const item = cfg.priceCatalogs
          ?.find((c) => c.id === row.priceLink.catalog)
          ?.items.find((i) => i.id === row.priceLink.item);
        if (item) Object.assign(row, item, { qty: row.qty || 1 });
        delete row.priceLink;
      }
    return result;
  },
  init() {
    $("homeCreate").hidden = true;
    const mark = document.createElement("strong");
    mark.id = "toolbarBrand";
    mark.textContent = "Contracts";
    $("toolbar").append(mark);
    const setup = document.createElement("button");
    setup.id = "tableSetupButton";
    setup.textContent = "إعدادات الجدول والأعمدة";
    setup.onclick = () => this.wizard(App.selected()[0]);
    $("tablePanel").prepend(setup);
    const catalog = document.createElement("button");
    catalog.id = "priceCatalogButton";
    catalog.textContent = "قوائم الأسعار المعتمدة";
    catalog.onclick = () => this.catalogs();
    $("catalogActions").append(catalog);
    const form = Workbench.form.bind(Workbench);
    Workbench.form = () => {
      if (this.committingCell) return;
      form();
      this.inputs();
    };
    this.inputs();
  },
  dialog(title) {
    const el = document.createElement("dialog");
    el.className = "smart-dialog";
    el.innerHTML =
      "<header><h3>" +
      esc(title) +
      '</h3><button type="button" aria-label="إغلاق">×</button></header><div class="smart-body"></div>';
    el.querySelector("header button").onclick = () => el.close();
    el.onclose = () => el.remove();
    document.body.append(el);
    return el;
  },
  customKeys(row){
    return Object.keys(row||{}).filter(k=>/^col_[a-f0-9]{32}$/.test(k)).sort();
  },
  title(c,key) {
    return c.titles?.[key] || this.columns.find(col=>col[0]===key)?.[1] || key;
  },
  defaultName(c) {
    if(c.columns.includes("trim")&&c.columns.includes("model"))
      return c.columns.includes("price")?"جدول أسعار المركبات":"جدول المركبات";
    return "جدول "+c.columns.map(k=>this.title(c,k)).join(" / ");
  },
  label(n) {
    const c=n.liveTable;
    const oldName="جدول "+c.columns.map(k=>this.title(c,k)).join(" / ");
    return !n.name||n.name===oldName?this.defaultName(c):n.name;
  },
  linkedMessage(count) {
    return count===2?"هذا الجدول مرتبط في موضعين.":"عدد المواضع المرتبطة "+count+".";
  },
  key(node) {
    return String(node.tableKey || node.tableSource || node.id);
  },
  instances(pages=App.displayPages) {
    return (pages||[]).filter(p=>p.tableParent==null).flatMap(p=>p.nodes||[]).filter(n=>n.liveTable);
  },
  tables(pages=App.displayPages) {
    const result=new Map();
    for(const n of this.instances(pages))if(!result.has(this.key(n)))result.set(this.key(n),n);
    return [...result.values()];
  },
  // Copies in older designs kept their column IDs and aliases but lost their
  // source ID. Only reunite those copies if there are no conflicting records.
  prepare(pages,archived=false) {
    const instances=this.instances(pages);
    // Older tables inherited the text box's right alignment. A deliberate
    // choice in the alignment grid already has both axes set.
    for(const n of instances){
      n.weight||="700";
      if(n.verticalAlign)continue;
      if(!n.align||n.align==="right")n.align="center";
      n.verticalAlign="middle";
    }
    if(instances.length<2)return;
    const groups=new Map(), byKey=new Map();
    for(const n of instances){
      const c=n.liveTable;
      if(!n.tableKey && c.columns.some(k=>c.bindings?.[k])){
        const signature=JSON.stringify([...c.columns].sort().map(k=>[k,c.bindings?.[k]||""]));
        const group=groups.get(signature)||[];
        group.push(n);groups.set(signature,group);
      }
    }
    const filled=id=>d.tableData?.[id]?.some(row=>Object.values(row).some(v=>v!=null&&v!==""));
    for(const group of groups.values()){
      if(group.length<2)continue;
      const used=group.filter(n=>filled(n.id)), source=used[0]||group[0];
      // Older print snapshots recorded both node IDs, even for a blank table.
      // Leave those independent. New fills store one record for all occurrences.
      if(archived&&group.filter(n=>Object.hasOwn(d.tableData||{},n.id)).length!==1)continue;
      if(used.some(n=>JSON.stringify(d.tableData[n.id])!==JSON.stringify(d.tableData[source.id])))continue;
      const ids=[...new Set(group.map(n=>n.id))];
      for(const n of group){n.tableKey=source.id;n.tableLegacyIds=ids;}
    }
    for(const n of instances){
      const key=this.key(n),first=byKey.get(key);
      if(!first)byKey.set(key,n);
      else if(first.liveTable!==n.liveTable)n.tableSetup=n.liveTable=first.liveTable;
    }
  },
  records(node) {
    const data=d.tableData||{},key=this.key(node);
    if(Array.isArray(data[key])&&data[key].length)return data[key];
    for(const old of node.tableLegacyIds||[])if(Array.isArray(data[old])&&data[old].length)return data[old];
    return [];
  },
  link(target, source) {
    // Each occurrence owns its position and layer. All content, styles and
    // column definitions come from one editable table in this document.
    const placement={id:target.id,x:target.x,y:target.y,z:target.z};
    Object.assign(target,clone(source),placement,{tableKey:this.key(source)});
    target.tableSetup=target.liveTable=source.liveTable;
    target.x=Math.min(target.x,Math.max(0,210-target.w));
  },
  sync(node) {
    if(!node?.liveTable)return;
    node.tableKey=this.key(node);
    node.tableSetup=node.liveTable;
    node.w=this.validWidth(node);
    node.h=this.height(node,this.initial(node));
    for(const other of this.instances()){
      if(other!==node && this.key(other)===node.tableKey)this.link(other,node);
    }
  },
  // Keep the original spelling and punctuation of a choice, even if two
  // values have the same search key. Tabs allow pasting a spreadsheet row.
  optionLines(text) {
    return [...new Set(text.split(/[\r\n\t]+/).map(s=>s.trim()).filter(Boolean))];
  },
  columnChoices(line,current,key,caption,sync) {
    const toggle=document.createElement("input"),box=document.createElement("div");
    toggle.type="checkbox";
    toggle.dataset.dropdown="";
    const values=current.choices?.[key];
    toggle.checked=Array.isArray(values)&&values.length>0;
    box.className="smart-choice-editor";
    box.innerHTML='<div><strong></strong><small>كل خيار في سطر. يمكنك أيضاً كتابة قيمة أخرى عند الملء.</small></div>'+
      '<textarea data-options rows="3" dir="auto" placeholder="أبيض&#10;أسود&#10;فضي"></textarea>';
    const field=box.querySelector("textarea"),count=box.querySelector("strong");
    if(toggle.checked)field.value=values.join("\n");
    const refresh=()=>{
      const title=caption.value.trim()||"العمود";
      toggle.ariaLabel=toggle.title="قائمة منسدلة · "+title;
      field.ariaLabel="خيارات "+title;
      box.hidden=!toggle.checked;
      field.rows=Math.max(3,Math.min(6,field.value.split("\n").length));
      count.textContent="الخيارات ("+this.optionLines(field.value).length+")";
    };
    toggle.onchange=()=>{refresh();sync();if(toggle.checked)field.focus();};
    field.oninput=()=>{refresh();sync();};
    caption.addEventListener("input",refresh);
    line.append(toggle,box);
    refresh();
  },
  // Column IDs are storage keys. A caption or an alias can change without
  // rewriting draft rows or exposing arbitrary object keys to a template.
  columnEditor(body,current,existing) {
    const list=body.querySelector(".column-options"),presets=document.createElement("div");
    presets.className="smart-presets";
    body.querySelector(".smart-column-head").before(presets);
    const sync=()=>{body.querySelector(".smart-error").textContent="";};
    const move=(line,step)=>{
      const visible=[...list.children].filter(row=>!row.hidden);
      const other=visible[visible.indexOf(line)+step];
      if(other)step<0?other.before(line):other.after(line);
    };
    const add=(key,title,width,selected,custom=false)=>{
      const line=document.createElement("div");
      line.className="smart-column";
      line.innerHTML='<button type="button" aria-label="إزالة العمود">×</button><input data-caption aria-label="عنوان العمود" maxlength="60" placeholder="عنوان العمود"><input data-binding aria-label="رمز المتغير" dir="ltr" maxlength="56" placeholder="VIN"><input type="number" min="2" max="210" step="any" aria-label="عرض العمود"><button type="button" aria-label="تقديم العمود">↑</button><button type="button" aria-label="تأخير العمود">↓</button>';
      const [remove,caption,code,size,up,down]=line.children;
      line.hidden=!selected;line.dataset.key=key;
      caption.value=title;code.value=current.bindings?.[key]||"";
      size.dataset.width=key;size.value=width;
      this.columnChoices(line,current,key,caption,sync);
      if(custom){
        line.dataset.custom="true";
        remove.onclick=()=>{line.remove();sync();};
      }else{
        code.placeholder="اختياري";
        const tag=document.createElement("label"),toggle=document.createElement("input");
        toggle.type="checkbox";toggle.checked=selected;toggle.dataset.column=key;
        tag.append(toggle,this.columns.find(c=>c[0]===key)[1]);presets.append(tag);
        toggle.onchange=()=>{line.hidden=!toggle.checked;if(toggle.checked)list.append(line);sync();};
        remove.onclick=()=>toggle.click();
      }
      for(const field of [caption,code,size])field.oninput=sync;
      up.onclick=()=>move(line,-1);
      down.onclick=()=>move(line,1);
      list.append(line);
      return caption;
    };
    const chosen=current.columns?this.keys(current).filter(key=>key!=="serial"):["trim","model","price"];
    const available=this.columns.map(([key])=>key);
    for(const key of new Set([...chosen,...available])){
      const preset=this.columns.find(c=>c[0]===key);
      add(key,this.title(current,key),current.widths?.[key]||preset?.[2]||12,chosen.includes(key),!preset);
    }
    sync();
    body.querySelector(".smart-add-column").onclick=()=>{
      const key="col_"+crypto.randomUUID().replaceAll("-","");
      add(key,"",12,true,true).focus();
    };
    return ()=>{
      const titles={},bindings={},choices={},columns=[],aliases=new Set(),otherTables=new Set();
      const reserved=new Set([...Object.keys(variableBase(undefined,false,{})),...Object.keys(VariableRules.rules())]);
      for(const n of this.tables()){
        if(existing && this.key(n)===this.key(existing))continue;
        for(const key of n.liveTable.columns){
          const code=n.liveTable.bindings?.[key];if(code)otherTables.add(code);
        }
      }
      for(const line of list.children){
        if(line.hidden)continue;
        const [,caption,code]=line.children;
        const key=line.dataset.key,name=caption.value.trim(),alias=code.value.trim();
        columns.push(key);
        if(!name){caption.focus();throw Error("اكتب عنواناً لكل عمود محدد.");}
        titles[key]=name;
        if(line.querySelector("[data-dropdown]").checked){
          const field=line.querySelector("[data-options]"),values=this.optionLines(field.value);
          if(body.querySelector("[name=mode]").value==="fillable"){
            if(!values.length){field.focus();throw Error("أضف خياراً واحداً على الأقل إلى قائمة «"+name+"».");}
            if(values.some(v=>v.length>500)){field.focus();throw Error("يجب ألا يتجاوز الخيار الواحد في «"+name+"» ٥٠٠ حرف.");}
          }
          if(values.length)choices[key]=values;
        }
        if(!alias&&!line.dataset.custom)continue;
        if(!VariableRules.validKey(alias)||/\d$/.test(alias)||alias.length>56){
          code.focus();throw Error("اكتب رمزاً مثل VIN يبدأ بحرف إنكليزي ولا ينتهي برقم. أرقام الصفوف تُضاف تلقائياً.");
        }
        const taken=otherTables.has(alias)&&current.bindings?.[key]!==alias;
        if(aliases.has(alias)||taken||[...reserved].some(k=>k===alias||k.startsWith(alias)&&/^\d+$/.test(k.slice(alias.length)))){
          code.focus();throw Error("الرمز "+alias+" مستخدم. اختر رمزاً آخر للعمود.");
        }
        aliases.add(alias);bindings[key]=alias;
      }
      if(!columns.length)throw Error("اختر عموداً واحداً على الأقل.");
      return {titles,bindings,columns,choices};
    };
  },
  variables(values,pages,design=false) {
    const rules=VariableRules.rules();
    for(const node of this.tables(pages)){
      const c=node.liveTable;
      if(!c.bindings)continue;
      const rows=this.rows(node);
      for(const key of c.columns){
        const alias=c.bindings[key];
        if(!alias||!VariableRules.validKey(alias)||/\d$/.test(alias))continue;
        const count=design||!rows.length?Math.max(1,c.initialRows||1):rows.length;
        for(let i=0;i<count;i++){
          const code=alias+(i||"");
          if(!Object.hasOwn(values,code)&&!Object.hasOwn(rules,code))values[code]=rows[i]?.[key]??"";
        }
      }
    }
    return values;
  },
  variableLabel(code,pages=App.displayPages){
    const [,alias,num]=/^(.*?)(\d*)$/.exec(code);
    for(const {liveTable:c} of this.tables(pages)){
      const key=c.columns.find(k=>c.bindings?.[k]===alias);
      if(key)return this.title(c,key)+" · صف "+(Number(num)+1);
    }
  },
  // The regular text inspector controls the base font. Only differences
  // for headings and totals need to be stored in the table definition.
  fonts(node={}) {
    const custom=node.liveTable?.fonts;
    const read=(style={},fallbackWeight="700")=>{
      const ink=BoxAppearance.parse(String(style.color||node.color||"#213b47"));
      return {
        fontSize:EditorSettings.display("fontSize",style.fontSize??node.fontSize??18),
        color:BoxAppearance.rgba(ink.hex,ink.alpha),
        weight:String(style.weight??fallbackWeight)==="400"?"400":"700"
      };
    };
    return {header:read(custom?.header),body:read({},node.weight),total:read(custom?.total)};
  },
  fontControls(body,node) {
    const fonts=this.fonts(node),panel=body.querySelector(".table-fonts");
    const controls={};
    for(const [section,label] of [["header","عناوين الأعمدة"],["body","البيانات"],["total","المجموع"]]){
      const font=fonts[section],row=document.createElement("div");
      row.className="table-font-line";
      row.innerHTML='<span>'+label+'</span><input type="number" dir="ltr" name="'+section+'Size" aria-label="حجم خط '+label+'" required>'+
        '<input type="color" name="'+section+'Color" aria-label="لون خط '+label+'">'+
        '<button type="button" name="'+section+'Bold" aria-label="خط عريض '+label+'">B</button><output>أب 123</output>';
      const [,size,color,bold,preview]=row.children;
      EditorSettings.input(size,EditorSettings.text.fontSize);
      const ink=BoxAppearance.parse(font.color);
      size.value=font.fontSize;color.value=ink.hex;
      if(size.validity.stepMismatch)size.step="any";
      bold.setAttribute("aria-pressed",String(font.weight==="700"));
      const read=()=>({fontSize:EditorSettings.display("fontSize",size.value),color:BoxAppearance.rgba(color.value,ink.alpha),
        weight:bold.getAttribute("aria-pressed")==="true"?"700":"400"});
      const paint=()=>{
        const value=read();
        preview.style.setProperty("font-size",value.fontSize+"px","important");
        preview.style.setProperty("font-weight",value.weight,"important");
        preview.style.color=value.color;
        preview.style.backgroundColor=UIPreferences.luminance(color.value)>.18?"#182733":"#f5f7fa";
      };
      size.oninput=color.oninput=paint;
      bold.onclick=()=>{bold.setAttribute("aria-pressed",String(read().weight!=="700"));paint();};
      controls[section]={row,size,read};
      panel.append(row);paint();
    }
    return ()=>{
      for(const {row,size} of Object.values(controls))if(!row.hidden&&!size.reportValidity())return null;
      const base=controls.body.read(),overrides={};
      for(const section of ["header","total"]){
        const value=controls[section].read(),defaults={...base,weight:"700"};
        const diff=Object.entries(value).filter(([key,v])=>v!==defaults[key]);
        if(diff.length)overrides[section]=Object.fromEntries(diff);
      }
      return {base,overrides};
    };
  },
  wizard(existing) {
    const current=existing?.liveTable || existing?.tableSetup || {};
    const dialog=this.dialog(existing?"إعدادات الجدول":"إضافة جدول");
    dialog.classList.add("table-designer");
    const body=dialog.querySelector(".smart-body");
    body.innerHTML=`
      <label class="table-source">مصدر الجدول<select name="source"><option value="">إنشاء جدول جديد</option></select></label>
      <div class="table-link-note" hidden></div>
      <div class="table-definition">
        <label>اسم الجدول<input name="tableName" maxlength="80" placeholder="مثلاً بيانات المركبات"></label>
        <div class="smart-grid">
          <label>قالب جاهز<select name="preset"><option value="custom">جدول مخصص</option><option value="vehicle">بيانات مركبة — مثل تخويل القيادة</option><option value="prices">أسعار السيارات</option></select></label>
          <label>شكل الجدول<select name="style"><option value="grid">جدول بخطوط</option><option value="cards">خانات منفصلة</option></select></label>
          <label>المحتوى<select name="mode"><option value="fillable">قابل للملء</option><option value="fixed">ثابت</option></select></label>
          <label>اتجاه الأعمدة<select name="direction"><option value="rtl">من اليمين لليسار</option><option value="ltr">من اليسار لليمين</option></select></label>
          <label><input name="numbered" type="checkbox"> عمود ترقيم (ت)</label>
          <label><input name="total" type="checkbox"> مجموع السعر × العدد</label>
          <label>أدنى ارتفاع للصف (مم)<input name="rowHeight" type="number" min="6" max="20" value="9"></label>
          <label>عدد الصفوف الأولي<input name="initialRows" type="number" min="1" max="100" value="3"></label></div>
        <fieldset class="table-fonts"><legend>خطوط الجدول</legend>
          <div class="table-font-line table-font-head"><span>القسم</span><span>الحجم</span><span>اللون</span><span>عريض</span><span>معاينة</span></div>
        </fieldset>
        <div class="smart-columns-bar"><strong>أعمدة الجدول</strong><button type="button" class="smart-add-column">＋ عمود مخصص</button></div>
        <p>حدّد الأعمدة واكتب رمزاً لإدراج قيمها في نص الكتاب. مثال للصفوف بالترتيب <bdi dir="ltr">{{VIN}} · {{VIN1}} · {{VIN2}}</bdi></p>
        <div class="smart-column-head"><span></span><span>عنوان العمود</span><span>رمز المتغير</span><span>العرض</span><span>ترتيب</span><span class="smart-choice-title" title="قائمة منسدلة">قائمة</span></div><div class="column-options"></div>
      </div>
      <footer><p class="smart-error" role="alert"></p><button class="primary save-table" type="button"></button></footer>`;
    const get=name=>body.querySelector('[name="'+name+'"]');
    const save=body.querySelector(".save-table"), source=get("source"),note=body.querySelector(".table-link-note");
    const choices=this.tables(), copies=existing?.liveTable?this.instances().filter(n=>this.key(n)===this.key(existing)).length:0;
    get("tableName").value=existing?.liveTable?this.label(existing):existing?.name||"";
    for(const n of choices){
      const page=App.displayPages.find(p=>p.nodes.includes(n));
      source.add(new Option(this.label(n)+" · "+(page?.name||"الورقة "+page?.id),this.key(n)));
    }
    source.parentElement.hidden=!!existing||!choices.length;
    const selectedSource=()=>choices.find(n=>this.key(n)===source.value);
    source.onchange=()=>{
      const n=selectedSource();
      body.querySelector(".table-definition").hidden=!!n;
      note.hidden=!n&&copies<2;
      note.textContent=n
        ? "ترتبط الأعمدة والصفوف والبيانات بالجدول الأصلي. يمكنك تغيير مكانه هنا بشكل مستقل.\n"+n.liveTable.columns.map(k=>this.title(n.liveTable,k)).join(" · ")
        : copies>1?this.linkedMessage(copies)+" تسري التعديلات على جميع النسخ.":"";
      save.textContent=n?"إضافة جدول مرتبط":existing?"تطبيق الإعدادات":"إضافة الجدول";
      body.querySelector(".smart-error").textContent="";
    };
    source.onchange();
    for (const name of [
      "style",
      "mode",
      "direction",
      "rowHeight",
      "initialRows",
    ])
      if (current[name] != null) get(name).value = current[name];
    const readColumns=this.columnEditor(body,current,existing);
    get("numbered").checked = !!current.numbered;
    get("total").checked = !!current.total;
    get("preset").onchange = () => {
      if (get("preset").value === "prices") {
        for (const c of body.querySelectorAll("[data-column]")){
          c.checked = ["trim", "model", "price"].includes(c.dataset.column);
          c.dispatchEvent(new Event("change"));
        }
        for(const line of body.querySelectorAll("[data-custom]"))line.hidden=true;
        get("total").checked = false;
      }
      if (get("preset").value === "vehicle") get("style").value = "cards";
    };
    const readFonts=this.fontControls(body,existing);
    const refresh=()=>{
      const fillable=get("mode").value==="fillable"&&get("preset").value!=="vehicle";
      body.querySelector(".table-definition").classList.toggle("with-column-choices",fillable);
      body.querySelector(".table-fonts").hidden=!fillable;
      get("totalSize").closest(".table-font-line").hidden=!get("total").checked;
    };
    for(const name of ["mode","total","preset"])get(name).addEventListener("change",refresh);
    refresh();
    if(copies>1)get("mode").disabled=true;
    if(existing)get("preset").querySelector('option[value="vehicle"]').disabled=true;
    save.onclick = () => {
      const linked=selectedSource();
      if(linked){
        const node=App.create("table","rect","",true);
        this.link(node,linked);
        node.x=Math.max(0,(210-node.w)/2);
        this.place(node,App.current());
        App.render();App.persist();dialog.close();
        return;
      }
      if (get("preset").value === "vehicle") {
        App.commitText();
        App.checkpoint();
        const page = App.current(),
          grid = TransferLetter.vehicleGrid(
            "vehicle-" + crypto.randomUUID(),
            20,
            85,
            170,
            45,
          );
        const holder = { nodes: [grid] };
        TransferLetter.cards(holder);
        page.nodes.push(...holder.nodes);
        App.selection = new Set(holder.nodes.map((n) => n.id));
        App.render();
        App.persist();
        dialog.close();
        return;
      }
      let definition;
      try{definition=readColumns();}
      catch(e){body.querySelector(".smart-error").textContent=e.message;return;}
      const fonts=get("mode").value==="fillable"?readFonts():null;
      if(get("mode").value==="fillable"&&!fonts)return;
      const {columns}=definition,order=[...columns];
      if(get("numbered").checked)order.splice(Math.max(0,current.columnOrder?.indexOf("serial")||0),0,"serial");
      const config = {
        ...current,...definition,
        columns,columnOrder:order,
        widths: Object.fromEntries(
          [...body.querySelectorAll("[data-width]")].map((el) => [
            el.dataset.width,
            Math.max(2, Math.min(210, Number(el.value) || 10)),
          ]),
        ),
        style: get("style").value,
        mode: get("mode").value,
        direction: get("direction").value,
        numbered: get("numbered").checked,
        total: columns.includes("price") && get("total").checked,
        rowHeight: Math.max(
          6,
          Math.min(20, Number(get("rowHeight").value) || 9),
        ),
        initialRows: Math.max(
          1,
          Math.min(100, Math.floor(Number(get("initialRows").value) || 3)),
        ),
      };
      let node = existing;
      if (!node) node = App.create("table","rect","",true);
      else {
        App.commitText();
        App.checkpoint();
      }
      node.tableSetup = config;
      node.name=get("tableName").value.trim()||this.defaultName(config);
      if(!existing)Object.assign(node,{w:170,fill:"transparent",fontSize:18,strokeWidth:1,stroke:"#8299ad"});
      node.direction = config.direction;
      node.radius = config.style === "cards" ? 1.5 : 0;
      if (config.mode === "fillable"){
        Object.assign(node,fonts.base);
        config.fonts=fonts.overrides;
        if(!existing?.liveTable)Object.assign(node,{align:"center",verticalAlign:"middle"});
        node.liveTable=config;
        if(current.cellStyles){
          const before=this.keys(current),after=this.keys(config);
          config.cellStyles={};
          for(const [pos,style] of Object.entries(current.cellStyles)){
            const [y,x]=pos.split(":").map(Number),next=after.indexOf(before[x]);
            const footer=current.total&&y===current.initialRows+1;
            if(next>=0&&(footer?config.total:y<=config.initialRows))
              config.cellStyles[(footer?config.initialRows+1:y)+":"+next]=style;
          }
        }
        if(config.rowHeight!==current.rowHeight)delete config.rowHeights;
        else if(current.rowHeights){
          config.rowHeights=current.rowHeights.slice(0,Math.min(config.initialRows,current.initialRows)+1);
          if(config.total&&current.total)config.rowHeights[config.initialRows+1]=current.rowHeights[current.initialRows+1];
        }
        if(config.explicitWidths && columns.some(k=>config.widths[k]!==current.widths?.[k]))delete config.explicitWidths;
      }else delete node.liveTable;
      const blank=Array.from({length:config.initialRows},()=>({}));
      node.html=this.html(node,blank);
      if(node.liveTable)this.sync(node);
      else node.h=this.height(node,blank);
      if (!existing) this.place(node, App.current());
      App.render();
      App.persist();
      dialog.close();
    };
    dialog.showModal();
  },
  initial(node) {
    return Array.from({length:Math.max(1,node.liveTable.initialRows||1)},()=>({}));
  },
  editableRows(node) {
    const rows=this.records(node);
    return rows.length?rows:this.initial(node);
  },
  commitRows(node,rows) {
    const key=this.key(node);
    (d.tableData||={})[key]=rows;
    this.changed();
  },
  rows(node, records=this.records(node)) {
    return records.map((row) => {
      if (!row.priceLink) return row;
      const catalog = cfg.priceCatalogs?.find(
        (c) => c.id === row.priceLink.catalog,
      );
      const item = catalog?.items.find((i) => i.id === row.priceLink.item);
      return item ? { ...row, ...item, qty: row.qty || 1 } : row;
    });
  },
  // CSS grid lines, card gaps and the outer stroke consume part of the
  // printable area. Ink layout and page breaking must use the same width.
  metrics(node) {
    const c=node.liveTable||node.tableSetup,keys=this.keys(c);
    const fonts=this.fonts(node);
    const w=roundMM(node.w),gap=c.style==="cards"?1:0;
    const stroke=node.strokeEnabled===false?0:EditorSettings.display("strokeWidth",node.strokeWidth);
    const serial=c.numbered?Math.min(Number(c.serialWidth)||8,w/2):0;
    const weight=k=>Math.max(1,Number(c.widths?.[k])||10);
    const sum=c.columns.reduce((s,k)=>s+weight(k),0);
    const fractions=keys.map(k=>k==="serial"?serial/w:(1-serial/w)*weight(k)/sum);
    const available=Math.max(1,w*MM-2*stroke-(gap?MM*(keys.length+1):1));
    const widths=fractions.map(f=>f*available);
    // Preserve manual millimetre widths. With proportional widths, reserve
    // room for short headings before sharing the remaining space.
    if(node.liveTable&&!c.explicitWidths){
      const size=fonts.header.fontSize;
      const limits=keys.map((key,x)=>{
        if(key==="serial")return widths[x];
        const title=this.title(c,key);
        if(title.length>10||/\s/.test(title))return 0;
        return Math.min(22*MM,Math.ceil(title.length*size*.44+0.8*MM+(gap?2:1)+2));
      });
      const need=limits.reduce((s,min,i)=>s+Math.max(0,min-widths[i]),0);
      const free=widths.reduce((s,px,i)=>s+Math.max(0,px-limits[i]),0);
      if(need>0&&free>=need){
        widths.forEach((px,i)=>{
          widths[i]=px<limits[i]?limits[i]:px-(px-limits[i])*need/free;
          fractions[i]=widths[i]/available;
        });
      }
    }
    const cellWidth=(x,span=1)=>Math.max(1,widths.slice(x,x+span).reduce((a,b)=>a+b,0)
      +gap*MM*(span-1)-(node.liveTable?0.8:2)*MM-(gap?2:1));
    return {keys,fractions,widths,cellWidth,fonts,gap,frame:(2*stroke+(gap?0:1))/MM+gap};
  },
  values(row,keys) {
    return keys.map(k=>k==="serial"?row._serial:
      k==="price"&&row[k]!==""&&row[k]!=null?money(amount(row[k])):row[k]??"");
  },
  header(c,keys) {
    return keys.map(k=>k==="serial"?"ت":this.title(c,k));
  },
  footer(rows,keys) {
    const total=money(this.total(rows));
    return keys.length===1?["المجموع الكلي · "+total]:["المجموع الكلي",total];
  },
  html(node,rows,offset=0,final=true,allRows=rows) {
    const c=node.liveTable||node.tableSetup,layout=this.metrics(node),{keys,fractions}=layout;
    const line=(values,y,foot=false)=>{
      const h=this.lineHeight(node,values,y,layout,foot);
      const cells=values.map((text,i)=>{
        const tag=y===0||foot&&!i?"th":"td";
        const span=foot&&!i&&keys.length>2?' colspan="'+(keys.length-1)+'"':"";
        return "<"+tag+span+">"+esc(text)+"</"+tag+">";
      });
      return '<tr style="height:'+h+'mm">'+cells.join("")+"</tr>";
    };
    const cols=fractions.map(f=>'<col style="width:'+100*f+'%">').join("");
    const body=rows.map((row,i)=>{
      const y=row._serial??offset+i+1;
      return line(this.values({...row,_serial:y},keys),y);
    }).join("");
    const foot=c.total&&final?"<tfoot>"+line(this.footer(allRows,keys),c.initialRows+1,true)+"</tfoot>":"";
    return '<table dir="'+(c.direction==="ltr"?"ltr":"rtl")+'"><colgroup>'+cols+"</colgroup><thead>"+
      line(this.header(c,keys),0)+"</thead><tbody>"+body+"</tbody>"+foot+"</table>";
  },
  keys(c) {
    const keys = c.numbered ? ["serial", ...c.columns] : [...c.columns];
    return c.columnOrder
      ? [
          ...c.columnOrder.filter((k) => keys.includes(k)),
          ...keys.filter((k) => !c.columnOrder.includes(k)),
        ]
      : keys;
  },
  total(rows) {
    return rows.reduce(
      (sum, r) =>
        sum +
        amount(r.price) * (r.qty === "" || r.qty == null ? 1 : amount(r.qty)),
      0,
    );
  },
  measurements:new Map(),
  textHeight(node,text,width,size,weight) {
    const rtl=Plate.direction(String(text))==="rtl";
    if(!String(text).trim())return size*1.1;
    width=Math.round(width*64)/64;
    if(!DocumentInk.k||!DocumentInk.fonts){
      return String(text).split("\n").reduce((s,line)=>s+Math.max(1,Math.ceil(line.length*size*.55/width)),0)*size*1.1;
    }
    const style={size,weight,color:node.color||"#172c35",italic:node.fontStyle==="italic"};
    const key=JSON.stringify([text,width,size,weight,style.italic,rtl]);
    if(this.measurements.has(key))return this.measurements.get(key);
    const {height}=DocumentInk.raster([{text:String(text),style}],width,1.1,node.align||"center",rtl,true);
    if(this.measurements.size>=4096)this.measurements.delete(this.measurements.keys().next().value);
    this.measurements.set(key,height);
    return height;
  },
  lineHeight(node,values,y,layout,foot=false) {
    const c=node.liveTable||node.tableSetup;
    const font=foot?layout.fonts.total:y===0?layout.fonts.header:layout.fonts.body;
    const styled=foot||y<=c.initialRows;
    let height=(styled&&Number(c.rowHeights?.[y]))||Number(c.rowHeight)||9;
    for(let i=0;i<values.length;i++){
      const x=foot&&i?layout.keys.length-1:i;
      const span=foot&&!i?Math.max(1,layout.keys.length-1):1;
      const size=EditorSettings.display("fontSize",(styled&&parseFloat(c.cellStyles?.[y+":"+x]?.fontSize))||font.fontSize);
      const px=this.textHeight(node,values[i],layout.cellWidth(x,span),size,font.weight);
      height=Math.max(height,2+(px+(layout.gap?2:1)+.5)/MM);
    }
    return Math.ceil(height*100)/100;
  },
  rowHeight(node,row,index=Number(row._serial||1)-1,layout=this.metrics(node)) {
    return this.lineHeight(node,this.values(row,layout.keys),index+1,layout);
  },
  place(n, page) {
    let at = 38;
    const gaps = [];
    for (const x of page.nodes
      .filter(
        (x) =>
          x.id !== n.id && x.type !== "image" && x.y < 275 && x.y + x.h > 38,
      )
      .sort((a, b) => a.y - b.y)) {
      if (x.y - 3 > at) gaps.push([at, x.y - 3 - at]);
      at = Math.max(at, x.y + x.h + 3);
    }
    if (at < 275) gaps.push([at, 275 - at]);
    const gap =
      gaps.find((g) => g[1] >= n.h) || gaps.sort((a, b) => b[1] - a[1])[0];
    if (gap) n.y = gap[0];
  },
  rowExtent(n,row,layout=this.metrics(n)) {
    return this.rowHeight(n,row,Number(row._serial||1)-1,layout)+layout.gap;
  },
  overhead(n,total,rows=[],layout=this.metrics(n)) {
    const c=n.liveTable||n.tableSetup;
    let h=layout.frame+this.lineHeight(n,this.header(c,layout.keys),0,layout)+layout.gap;
    if(total)h+=this.lineHeight(n,this.footer(rows,layout.keys),c.initialRows+1,layout,true)+layout.gap;
    return h;
  },
  height(n,rows,final=true,all=rows) {
    const layout=this.metrics(n);
    return roundMM(rows.reduce((h,row,i)=>h+this.rowExtent(n,{_serial:i+1,...row},layout),
      this.overhead(n,(n.liveTable||n.tableSetup).total&&final,all,layout)));
  },
  validWidth(n) {
    if(Number.isFinite(Number(n.w))&&Number(n.w)>0)return Number(n.w);
    // Recover the width before measuring or paginating older resized tables.
    const setup=n.liveTable||n.tableSetup;
    const widths=(setup?.columns||[]).map(key=>Number(setup.widths?.[key]));
    const measured=widths.length&&widths.every(w=>Number.isFinite(w)&&w>0)
      ?widths.reduce((sum,w)=>sum+w,setup.numbered?Number(setup.serialWidth)||8:0):170;
    return Math.min(measured,Math.max(1,210-(Number(n.x)||0)));
  },
  model(n) {
    if(n.type==="table"&&!(n.w>0))n={...n,w:this.validWidth(n)};
    if (!n.liveTable) {
      if (!n.tableSetup) return n;
      const holder = document.createElement("div");
      renderMarkup(holder, n.html, true);
      if (n.tableSetup.numbered || n.tableSetup.serialColumnIndex >= 0)
        holder.querySelectorAll("tbody tr").forEach((tr, i) => {
          const serial = n.tableSetup.numbered
            ? 0
            : n.tableSetup.serialColumnIndex;
          if (tr.cells[serial]) tr.cells[serial].textContent = i + 1;
        });
      const cols = n.tableSetup.columns,
        priceIndex = cols.indexOf("price") + Number(n.tableSetup.numbered),
        qtyIndex = cols.indexOf("qty");
      const rows = [...holder.querySelectorAll("tbody tr")].map((tr) => ({
        price: tr.cells[priceIndex]?.textContent || "",
        qty:
          qtyIndex < 0
            ? 1
            : tr.cells[qtyIndex + Number(n.tableSetup.numbered)]?.textContent ||
              1,
      }));
      const cell =
        holder.querySelector("tfoot td") || holder.querySelector("tfoot th");
      if (cell)
        cell.textContent =
          (cols.length + Number(n.tableSetup.numbered) === 1
            ? "المجموع الكلي · "
            : "") + money(this.total(rows));
      return { ...n, html: holder.innerHTML };
    }
    const rows=n.tableSlice||(App.mode==="design"?this.initial(n):this.rows(n,this.editableRows(n)));
    const final=n.tableFinal!==false;
    const all=n.tableSlice&&final&&n.liveTable.total?this.rows(n):rows;
    return {...n,h:n.tableHeight||this.height(n,rows,final,all),
      html:this.html(n,rows,n.tableOffset||0,final,all)};
  },
  expand(pages, design) {
    this.parents.clear();
    let nextId = 40000000;
    if(design){
      for(const n of this.instances(pages)){
        n.w=this.validWidth(n);
        n.h=this.height(n,this.initial(n));
      }
      return pages;
    }
    const output = [];
    for (const original of pages) {
      if (!original.nodes.some((n) => n.liveTable)) {
        output.push(original);
        continue;
      }
      const page = clone(original);
      output.push(page);
      for (const n of page.nodes.filter((n) => n.liveTable)) {
        n.w=this.validWidth(n);
        const c=n.liveTable,layout=this.metrics(n),all=this.rows(n,this.editableRows(n));
        const overhead=this.overhead(n,c.total,all,layout);
        const budgetMax=Math.max(1,220-overhead);
        const rows=all.flatMap((row,i)=>this.splitRow(n,{...row,_serial:i+1},budgetMax,layout));
        const below = page.nodes
          .filter(
            (x) =>
              x.id !== n.id &&
              x.y > n.y + 1 &&
              x.x < n.x + n.w &&
              x.x + x.w > n.x &&
              x.type !== "image",
          )
          .map((x) => x.y - 3);
        const limit = Math.min(276, ...below);
        const chunks = [];
        let chunk = [],
          used = 0,
          budget = limit-n.y-overhead-1;
        for (const row of rows) {
          const height = this.rowExtent(n,row,layout);
          if (!chunks.length && !chunk.length && height > budget) {
            chunks.push([]);
            budget = budgetMax;
          }
          if (chunk.length && used + height > budget) {
            chunks.push(chunk);
            chunk = [];
            used = 0;
            budget = budgetMax;
          }
          chunk.push(row);
          used += height;
        }
        chunks.push(chunk);
        let offset = 0;
        chunks.forEach((chunk, i) => {
          const target = i
            ? { ...n, id: n.id + "-part-" + i, tableSource: this.key(n), y: 55 }
            : n;
          target.tableSlice = chunk;
          target.tableOffset = offset;
          offset += chunk.length;
          target.tableFinal = i === chunks.length - 1;
          target.tableHeight=this.height(n,chunk,target.tableFinal,all);
          target.tableSkip=chunk.length===0;
          if (i) {
            const id = nextId++;
            this.parents.set(id, original.id);
            output.push({
              id,
              name: original.name + " · تابع " + i,
              tableParent: original.id,
              paperLayout: 3,
              nodes: [
                ...clone(
                  original.nodes.filter((x) => x.type === "image" && x.z < 0),
                ),
                {
                  id: "continued-" + id,
                  type: "text",
                  x: 20,
                  y: 35,
                  w: 170,
                  h: 12,
                  fontSize: 20,
                  html: "تابع — العدد: {{number}} — {{date}}",
                  align: "center",
                },
                target,
              ],
            });
          }
        });
      }
    }
    return output;
  },
  splitRow(n,row,budget,layout=this.metrics(n)) {
    if(this.rowExtent(n,row,layout)<=budget)return [row];
    // Split only oversized rows. Count a wrapped row once in numbering and totals.
    const columns=n.liveTable.columns;
    const parts=columns.map(key=>{
      const text=String(row[key]??"");
      if(!text||key==="qty"||key==="price")return [text];
      const chars=Array.from(text),chunks=[];
      for(let start=0;start<chars.length;){
        let low=start+1,high=chars.length;
        while(low<high){
          const mid=Math.ceil((low+high)/2),part=chars.slice(start,mid).join("");
          const candidate={_serial:row._serial,[key]:part};
          if(this.rowExtent(n,candidate,layout)<=budget)low=mid;
          else high=mid-1;
        }
        chunks.push(chars.slice(start,low).join(""));start=low;
      }
      return chunks;
    });
    return Array.from({length:Math.max(1,...parts.map(a=>a.length))},(_,i)=>({
      _serial:row._serial,...Object.fromEntries(columns.map((k,x)=>[k,parts[x][i]??""]))
    }));
  },
  changed() {
    render();
    saveDraft();
  },
  clipboardRows(clipboard,maxRows=2000,maxColumns=100) {
    // Spreadsheet text is tab-delimited. Quoted line breaks belong to a cell.
    const text=clipboard.getData("text/plain");
    if(text.length>2000000)throw Error("البيانات المنسوخة كبيرة جداً. الصقها على دفعات.");
    const source=text.replace(/\r\n?/g,"\n");
    const overflow="تتجاوز البيانات المنسوخة مساحة الجدول. قلّل عدد الصفوف أو الأعمدة.";
    if(!source.includes("\t")&&!source.includes("\n")){
      const html=clipboard.getData("text/html");
      if(html.length>2000000)throw Error("الجدول المنسوخ كبير جداً. الصقه على دفعات.");
      if(!/<table[\s>]/i.test(html))return null;
      const template=document.createElement("template");
      template.innerHTML=html;
      const table=template.content.querySelector("table");
      if(!table)return null;
      if(table.rows.length>maxRows||Array.from(table.rows).some(row=>row.cells.length>maxColumns))throw Error(overflow);
      return Array.from(table.rows,r=>Array.from(r.cells,c=>c.textContent.trim()));
    }
    const rows=[];let row=[],cell="",quoted=false;
    for(let i=0;i<source.length;i++){
      const ch=source[i];
      if(quoted){
        if(ch!=='"')cell+=ch;
        else if(source[i+1]==='"'){cell+='"';i++;}
        else quoted=false;
      }else if(ch==='"'&&!cell&&/^"(?:[^"]|"")*"(?=\t|\n|$)/.test(source.slice(i,i+1004)))quoted=true;
      else if(ch==="\t"||ch==="\n"){
        row.push(cell);cell="";
        if(ch==="\n"){rows.push(row);row=[];}
      }else cell+=ch;
      if(cell.length>500)throw Error("تحتوي إحدى الخلايا على أكثر من ٥٠٠ حرف. لم يتغير الجدول.");
      if(row.length>=maxColumns || rows.length>maxRows)throw Error(overflow);
    }
    if(row.length||cell||!source.endsWith("\n"))rows.push([...row,cell]);
    return rows;
  },
  paste(node,index,column,event) {
    const keys=this.keys(node.liveTable).filter(k=>k!=="serial");
    let rows;
    try{
      rows=this.clipboardRows(event.clipboardData,2000-index,keys.length-column);
    }catch(error){
      event.preventDefault();
      return Feedback.notice(error.message);
    }
    if(!rows && event.clipboardData.getData("text/plain").length>500){
      event.preventDefault();
      return Feedback.notice("لا يمكن لصق أكثر من ٥٠٠ حرف في خلية واحدة.");
    }
    if(!rows?.length)return;
    event.preventDefault();
    if(index+rows.length>2000)return Feedback.notice("يتجاوز اللصق حد الجدول البالغ ٢٠٠٠ صف.");
    if(rows.some(r=>column+r.length>keys.length))
      return Feedback.notice("عدد الأعمدة المنسوخة أكبر من المساحة المتاحة. ابدأ من العمود الأول أو أضف أعمدة.");
    if(rows.some(r=>r.some(v=>v.length>500)))return Feedback.notice("تحتوي إحدى الخلايا على أكثر من ٥٠٠ حرف. لم يتغير الجدول.");
    event.target.blur();
    const records=this.editableRows(node),resolved=this.rows(node,records);
    rows.forEach((cells,i)=>{
      const next={...resolved[index+i]};
      delete next.priceLink;
      cells.forEach((value,j)=>{next[keys[column+j]]=value;});
      records[index+i]=next;
    });
    this.commitRows(node,records);
    const table=[...document.querySelectorAll(".table-entry")].find(el=>el.dataset.tableId===this.key(node));
    const target=table?.querySelector("tbody")?.rows[index]?.querySelectorAll("input")[column];
    target?.focus({preventScroll:true});
    if(target?.getAttribute("role")==="combobox")Workspace.closeChoices(target);
    const status=table?.querySelector("[role=status]");
    if(status)status.textContent="تم لصق "+rows.length+" صف · "+Math.max(...rows.map(r=>r.length))+" عمود";
  },
  // Manual values are suggestions only within this document. Read them from
  // the current rows so deleting or editing a row never leaves a stale option.
  choiceSource(options,rows,key) {
    if(!Array.isArray(options)||!options.length)return null;
    return query=>{
      const values=new Set(options),term=searchKey(query);
      for(const row of rows){
        const value=String(row[key]??"").trim();
        if(value&&!/[\r\n\t]/.test(value))values.add(value);
      }
      return [...values].filter(v=>!term||searchKey(v).includes(term)).map(value=>({value}));
    };
  },
  choiceCell(td,input,source) {
    td.classList.add("table-choice-cell");
    // Leave equal room on both sides so the text stays under its heading.
    input.style.minWidth="calc("+input.style.minWidth+" + 56px)";
    const trigger=document.createElement("button");
    trigger.type="button";
    trigger.tabIndex=-1;
    trigger.className="table-choice-trigger";
    trigger.ariaLabel=trigger.title="خيارات "+input.ariaLabel;
    const open=Workspace.bindChoices(input,source,()=>{
      input.dir=Plate.direction(input.value);
      input.dispatchEvent(new Event("change",{bubbles:true}));
    });
    trigger.onpointerdown=e=>e.preventDefault();
    trigger.onclick=()=>{
      if(document.activeElement!==input)input.focus({preventScroll:true});
      else if(input.ariaExpanded==="true")Workspace.closeChoices(input);
      else open();
    };
    td.append(trigger);
  },
  inputs() {
    let root = $("smartTableInputs");
    if (App.mode === "design" || Services.home) {
      root?.remove();
      document.body.classList.remove("has-smart-tables");
      return;
    }
    if (
      root?.contains(document.activeElement) &&
      document.activeElement.matches("input,textarea")
    )
      return;
    const tables = this.tables();
    document.body.classList.toggle("has-smart-tables", !!tables.length);
    if (!tables.length) {root?.remove();return;}
    const scroll=new Map([...root?.querySelectorAll(".table-entry")||[]].map(section=>{
      const view=section.querySelector(".table-entry-scroll");
      return [section.dataset.tableId,[view.scrollLeft,view.scrollTop]];
    }));
    root?.remove();
    root = document.createElement("section");
    root.id = "smartTableInputs";
    const host = d.standaloneBook ? $("bookFields") : $("fillPanel");
    host.append(root);
    for (const node of tables) {
      const section = document.createElement("section");
      section.className = "table-entry";
      const h = document.createElement("h4");
      h.textContent = this.label(node);
      const heading=document.createElement("div");
      heading.className="table-entry-heading";
      heading.append(h);section.append(heading);
      const id = this.key(node);
      section.dataset.tableId=id;
      const keys=this.keys(node.liveTable).filter(k=>k!=="serial");
      const rows=this.editableRows(node);
      const choices=keys.map(k=>this.choiceSource(node.liveTable.choices?.[k],rows,k));
      const catalogRow = document.createElement("div");
      catalogRow.className = "table-entry-tools";
      const select = document.createElement("select");
      select.setAttribute("aria-label", "قائمة الأسعار");
      select.add(new Option("اختر قائمة أسعار معتمدة", ""));
      const today = d.contractDate || new Date().toISOString().slice(0, 10);
      for (const c of cfg.priceCatalogs || [])
        if ((!c.from || c.from <= today) && (!c.to || c.to >= today))
          select.add(
            new Option(
              c.name +
                " · " +
                (c.category || "عام") +
                " · " +
                (c.from || "—") +
                " / " +
                (c.to || "—"),
              c.id,
            ),
          );
      select.value =
        d.priceCatalogId || cfg.bookPriceDefaults?.[d.standaloneBook] || "";
      const apply = document.createElement("button");
      apply.textContent = "اختيار الأصناف";
      apply.onclick = () => this.pickPrices(node, select.value);
      catalogRow.append(select, apply);
      if(select.options.length>1&&keys.some(key=>key==="price"||key==="trim"))section.append(catalogRow);
      const hint=document.createElement("small");
      hint.setAttribute("role","status");
      const copies=this.instances().filter(n=>this.key(n)===id).length;
      hint.textContent=(copies>1?this.linkedMessage(copies)+" ":"")+
        (choices.some(Boolean)?"اختر من السهم أو اكتب مباشرة. ":"")+"يمكنك لصق صف أو عمود أو جدول هنا.";
      section.append(hint);
      const wrap = document.createElement("div");
      wrap.className = "table-entry-scroll";
      const table = document.createElement("table");
      table.dir=node.liveTable.direction==="ltr"?"ltr":"rtl";
      const fonts=this.fonts(node);
      for(const section of ["header","body"]){
        const font=fonts[section],prefix="--table-"+section+"-";
        const hex=BoxAppearance.parse(font.color).hex;
        table.style.setProperty(prefix+"weight",font.weight);
        table.style.setProperty(prefix+"size",font.fontSize+"px");
        table.style.setProperty(prefix+"color",hex);
        table.style.setProperty(prefix+"surface",UIPreferences.luminance(hex)>.18?"#182733":section==="header"?"#e0eaf3":"#fff");
      }
      table.innerHTML =
        "<thead><tr><th>ت</th>" +
        keys
          .map(
            (k) =>
              "<th>" +
              esc(this.title(node.liveTable,k)) +
              "</th>",
          )
          .join("") +
        "<th></th></tr></thead><tbody></tbody>";
      const tbody = table.querySelector("tbody");
      const resolved = this.rows(node,rows);
      rows.forEach((row, i) => {
        const tr = document.createElement("tr");
        tr.insertCell().textContent=i+1;
        for (const [column,key] of keys.entries()) {
          const td = document.createElement("td"),
            input = document.createElement("input");
          input.value = resolved[i]?.[key] ?? "";
          input.setAttribute(
            "aria-label",
            this.title(node.liveTable,key) + " " + (i + 1),
          );
          const alias=node.liveTable.bindings?.[key];
          if(alias)input.title="{{"+alias+(i||"")+"}}";
          const align=()=>input.dir=Plate.direction(input.value);
          input.addEventListener("input",align);align();
          input.style.minWidth=/^vin$/i.test(alias)?"19ch":key==="model"||key==="qty"?"5ch":
            key==="trim"?"13ch":Math.max(7,Math.min(22,Number(node.liveTable.widths?.[key])||10))+"ch";
          input.onpaste=e=>this.paste(node,i,column,e);
          input.maxLength = 500;
          input.inputMode = ["price", "qty", "model"].includes(key)
            ? "decimal"
            : "text";
          input.onchange = () => {
            if (row.priceLink) {
              Object.assign(row, resolved[i]);
              delete row.priceLink;
            }
            row[key] = input.value;
            rows[i]=row;
            // Keep the next cell mounted while the browser transfers focus.
            this.committingCell = true;
            try { this.commitRows(node,rows); }
            finally { this.committingCell = false; }
          };
          td.append(input);
          if(choices[column])this.choiceCell(td,input,choices[column]);
          else if(key==="trim")Workspace.bindCar(input);
          tr.append(td);
        }
        const remove = document.createElement("button");
        remove.textContent = "×";
        remove.title = "حذف السطر";
        remove.ariaLabel="حذف السطر "+(i+1);
        remove.onclick = () => {
          rows.splice(i, 1);
          this.commitRows(node,rows.length?rows:[{}]);
        };
        const td = document.createElement("td");
        td.append(remove);
        tr.append(td);
        tbody.append(tr);
      });
      wrap.append(table);
      section.append(wrap);
      const add = document.createElement("button"),count=document.createElement("input");
      count.type="number";count.min="1";count.max="2000";count.value="1";
      count.setAttribute("aria-label","عدد الصفوف المضافة");
      add.type="button";
      add.textContent = "＋ سطر";
      add.onclick = () => {
        const amount=Number(count.value),start=rows.length;
        if(!Number.isInteger(amount)||amount<1||start+amount>2000)
          return Feedback.notice("اختر عدداً صحيحاً من الصفوف ضمن حد الجدول البالغ ٢٠٠٠ صف.");
        for(let i=0;i<amount;i++)rows.push(keys.includes("qty")?{qty:1}:{});
        this.commitRows(node,rows);
        [...document.querySelectorAll(".table-entry")].find(el=>el.dataset.tableId===id)
          ?.querySelector("tbody")?.rows[start]?.querySelector("input")?.focus();
      };
      heading.append(count,add);
      root.append(section);
      if(scroll.has(id))wrap.scrollTo(...scroll.get(id));
    }
  },
  pickPrices(node, catalogId) {
    const catalog = cfg.priceCatalogs?.find((c) => c.id === catalogId);
    if (!catalog) {
      Feedback.notice("اختر قائمة أسعار سارية أولاً.");
      return;
    }
    const dialog = this.dialog("اختيار أصناف · " + catalog.name),
      body = dialog.querySelector(".smart-body");
    for (const item of catalog.items) {
      const label = document.createElement("label");
      label.className = "price-pick";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.dataset.item = item.id;
      input.checked = this.records(node).some(
        (r) =>
          r.priceLink?.catalog === catalog.id && r.priceLink?.item === item.id,
      );
      label.append(
        input,
        document.createTextNode(
          [item.trim, item.model, money(amount(item.price)) + " د.ع"].join(
            " · ",
          ),
        ),
      );
      body.append(label);
    }
    const all = document.createElement("label");
    all.innerHTML = '<input type="checkbox"> تحديد الكل';
    all.querySelector("input").onchange = (e) =>
      body
        .querySelectorAll("[data-item]")
        .forEach((c) => (c.checked = e.target.checked));
    body.prepend(all);
    const apply = document.createElement("button");
    apply.textContent = "اعتماد الأصناف المحددة";
    apply.onclick = () => {
      const selected = new Set(
        [...body.querySelectorAll("[data-item]:checked")].map(
          (c) => c.dataset.item,
        ),
      );
      const rows = this.records(node);
      const existing = new Map(
        rows
          .filter((r) => r.priceLink?.catalog === catalog.id)
          .map((r) => [r.priceLink.item, r]),
      );
      const picked = [
        ...rows.filter((r) => r.priceLink?.catalog !== catalog.id && Object.keys(r).length),
        ...catalog.items
          .filter((i) => selected.has(i.id))
          .map(
            (i) =>
              existing.get(i.id) || {
                ...clone(i),
                qty: 1,
                priceLink: { catalog: catalog.id, item: i.id },
              },
          ),
      ];
      d.priceCatalogId = catalog.id;
      this.commitRows(node,picked);
      dialog.close();
    };
    body.append(apply);
    dialog.showModal();
  },
  catalogs() {
    const dialog = this.dialog("قوائم الأسعار والتصنيفات"),
      body = dialog.querySelector(".smart-body");
    const draft = clone(cfg.priceCatalogs || []),
      defaults = clone(cfg.bookPriceDefaults || {});
    let index = 0;
    const paint = () => {
      body.replaceChildren();
      const select = document.createElement("select");
      draft.forEach((c, i) =>
        select.add(new Option(c.name || "قائمة جديدة", String(i))),
      );
      select.value = String(index);
      select.onchange = () => {
        index = Number(select.value);
        paint();
      };
      const add = document.createElement("button");
      add.textContent = "＋ قائمة أسعار";
      add.onclick = () => {
        draft.push({
          id: crypto.randomUUID(),
          name: "قائمة جديدة",
          category: "",
          from: "",
          to: "",
          items: [],
        });
        index = draft.length - 1;
        paint();
      };
      body.append(select, add);
      const c = draft[index];
      if (c) {
        const fields = document.createElement("div");
        fields.className = "smart-grid";
        for (const [key, label, type] of [
          ["name", "اسم القائمة", "text"],
          ["category", "التصنيف", "text"],
          ["from", "سارية من", "date"],
          ["to", "سارية لغاية", "date"],
        ]) {
          const l = document.createElement("label");
          l.textContent = label;
          const input = document.createElement("input");
          input.type = type;
          input.value = c[key] || "";
          input.oninput = () => (c[key] = input.value);
          l.append(input);
          fields.append(l);
        }
        body.append(fields);
        const scroll = document.createElement("div");
        scroll.className = "table-entry-scroll";
        const table = document.createElement("table");
        table.innerHTML =
          "<thead><tr><th>الطراز</th><th>الموديل</th><th>النوع</th><th>المواصفات</th><th>السعر</th><th>الوقود</th><th></th></tr></thead><tbody></tbody>";
        c.items.forEach((item, i) => {
          const row = table.querySelector("tbody").insertRow();
          for (const key of [
            "trim",
            "model",
            "type",
            "specs",
            "price",
            "fuel",
          ]) {
            const input = document.createElement("input");
            input.value = item[key] || "";
            input.setAttribute("aria-label", key + " " + (i + 1));
            input.oninput = () => (item[key] = input.value);
            if(key==="trim")Workspace.bindCar(input,()=>input.oninput());
            row.insertCell().append(input);
          }
          const remove = document.createElement("button");
          remove.textContent = "×";
          remove.onclick = () => {
            c.items.splice(i, 1);
            paint();
          };
          row.insertCell().append(remove);
        });
        scroll.append(table);
        body.append(scroll);
        const itemAdd = document.createElement("button");
        itemAdd.textContent = "＋ صنف / سعر";
        itemAdd.onclick = () => {
          c.items.push({
            id: crypto.randomUUID(),
            trim: "",
            model: "",
            type: "",
            price: "",
            fuel: "",
          });
          paint();
        };
        body.append(itemAdd);
      }
      const heading = document.createElement("h4");
      heading.textContent = "قائمة الأسعار الافتراضية لكل كتاب";
      body.append(heading);
      for (const t of [
        { id: 4, name: "تخويل قيادة" },
        { id: 0, name: "نقل ملكية" },
        ...(cfg.letterTemplates || []),
      ]) {
        const label = document.createElement("label");
        label.textContent = t.name;
        const choice = document.createElement("select");
        choice.add(new Option("بدون قائمة افتراضية", ""));
        draft.forEach((c) =>
          choice.add(new Option(c.name + " · " + c.category, c.id)),
        );
        choice.value = defaults[t.id] || "";
        choice.onchange = () => (defaults[t.id] = choice.value);
        label.append(choice);
        body.append(label);
      }
      const status = document.createElement("p");
      status.className = "smart-error";
      body.append(status);
      const save = document.createElement("button");
      save.className = "primary";
      save.textContent = "حفظ قوائم الأسعار";
      save.onclick = async () => {
        if (
          draft.some(
            (c) =>
              !c.name.trim() ||
              (c.from && c.to && c.from > c.to) ||
              c.items.some(
                (i) =>
                  !i.trim?.trim() ||
                  String(i.price).trim() === "" ||
                  !Number.isFinite(amount(i.price)) ||
                  amount(i.price) < 0,
              ),
          )
        ) {
          status.textContent =
            "راجع الأسماء والأسعار وفترات السريان؛ اسم الطراز والسعر مطلوبان.";
          return;
        }
        cfg.priceCatalogs = draft;
        cfg.bookPriceDefaults = defaults;
        await saveConfig();
        render();
        dialog.close();
      };
      body.append(save);
    };
    paint();
    dialog.showModal();
  },
};
