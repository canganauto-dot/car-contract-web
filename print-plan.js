const PrintPlan = {
  mode() {
    return $("printSides")?.value || "simplex";
  },
  isBook(data){return !!data.standaloneBook||data.standaloneBook===0;},
  // Page checkboxes describe one print job. Restore them only on a working
  // copy of an issued contract. Schedule.enabled still applies eligibility,
  // warranty, guarantor, transfer and template rules.
  restoreContractPages(data) {
    if (this.isBook(data)) return;
    const template = ContractTemplates.find(data.templateId);
    const extra = [...(cfg.extraPages || []), ...(template?.pages || [])];
    data.pages = [...new Set([...fresh().pages, ...data.pages, ...extra.map(p=>p.id).filter(id=>id>0)])];
    data.skipSchedule = "";
    data.skipCompanySheets = "";
    data.omittedSheets = "";
  },
  layoutKey(data) {
    return this.isBook(data)
      ? "book:" + data.standaloneBook : data.templateId || data.contractType;
  },
  // Per-template settings stay independent even when two sheets share a design code.
  rules(scene, data) {
    const key = this.layoutKey(data), layouts = scene?.printLayouts;
    return {order: layouts?.[key] || [], sides: layouts?.[key + ":single"] || {}};
  },
  setSides(scene, data, sides) {
    const layouts = scene.printLayouts ??= {}, key = this.layoutKey(data) + ":single";
    if (Object.keys(sides).length) layouts[key] = {...sides};
    else delete layouts[key];
  },
  singleDefault(id, data) {
    if (this.isBook(data)) return !BookModels.isSettlement(data) && id >= 0 && !SmartTables.parents.has(id);
    return [3,4,6,7,8].includes(id) || id === 0 && data.contractType === "cash" ||
      id === 1 && data.contractType === "external";
  },
  arrange(papers, data, face = false, mode = this.mode(), scene = App.scene, layoutEditor = false) {
    return this.materialize(this.plan(papers, data, face, mode, this.rules(scene, data), layoutEditor));
  },
  plan(papers, data, face, mode, rules, layoutEditor = false) {
    const book = this.isBook(data);
    if(String(data.standaloneBook)==="0"&&!TransferLetter.visibleToIssuer(data))return [];
    const cash = !book && data.contractType === "cash";
    const includeTransfer = !TransferLetter.paymentContract(data) || layoutEditor || TransferLetter.applies(data);
    const original = [...papers].filter(p => {
      const id = Number(p.dataset.page);
      if (book) {
        const parent = SmartTables.parents.get(id);
        return id === Number(data.standaloneBook) || (!face &&
          (BookModels.isSettlement(data)&&id<0 || SheetLibrary.isAdded(id) || SheetLibrary.isAdded(parent) || parent === Number(data.standaloneBook)));
      }
      return (!face || id === 1) && (layoutEditor || (!Schedule.requiresGuarantor(id, data) &&
        !(data.noWarranty && id === 2))) && (id !== 0 || includeTransfer && TransferLetter.visibleToIssuer(data));
    });
    const byId = new Map(original.map(p => [Number(p.dataset.page), p]));
    const ordered = [],
      external = !book && data.contractType === "external";
    if (external) {
      // One set per party. Each signed original starts on its own sheet.
      for (let copy = 0; copy < 2; copy++) {
        for (const id of [1, 3]) {
          if (byId.has(id)) ordered.push({ p: byId.get(id), single: true });
        }
      }
    } else if (!book && byId.has(1)) {
      for (let copy = 0; copy < 2; copy++) {
        ordered.push({ p: byId.get(1), single: !byId.has(2) || face });
        if (!face && byId.has(2)) ordered.push({ p: byId.get(2) });
      }
    }
    for (const p of original) {
      if (book) { ordered.push({p, single:this.singleDefault(Number(p.dataset.page), data)}); continue; }
      const id = Number(p.dataset.page);
      if (id === 1 || (external ? id === 3 : id === 2 && byId.has(1))) continue;
      if (id === 9002 && byId.has(5)) continue;
      const cashTransfer = id === 0 && cash;
      const count = cashTransfer && TransferLetter.paidInFull(data) ? 2 : 1;
      for (let i = 0; i < count; i++)
        ordered.push({ p, single: this.singleDefault(id, data) || face });
      if (id === 5 && byId.has(9002)) ordered.push({ p: byId.get(9002) });
    }
    return this.impose(ordered, mode, rules, {book, external, cash, face, layoutEditor});
  },
  // Already-selected pages (blank models and archived ownership packets) need
  // identical side placement but must never receive additional contract copies.
  selected(papers, data, mode, rules, face = false) {
    const book = this.isBook(data);
    return this.materialize(this.impose(Array.from(papers, p => ({p, single:this.singleDefault(Number(p.dataset.page),data)})),
      mode, rules, {book, external:data.contractType==="external", face}));
  },
  impose(ordered, mode, {order, sides}, {book, external, cash, face, layoutEditor}) {
    const duplex = mode === "duplex", counts = new Map(), keyed = new Map();
    for (const item of ordered) {
      const id = item.p.dataset.page;
      const count = (counts.get(id) || 0) + 1;
      counts.set(id,count);
      item.key = id + ":" + count;
      if (typeof sides?.[id] === "boolean") item.single = sides[id];
      keyed.set(item.key,item);
    }
    const sequence = [];
    let keepBlank = true;
    for (const key of !face && Array.isArray(order) ? order : []) {
      if (typeof key !== "string") continue;
      if (!key.startsWith("blank:")) keepBlank = keyed.has(key);
      if (keyed.has(key)) {
        sequence.push(keyed.get(key));
        keyed.delete(key);
      } else if (duplex && keepBlank && key.startsWith("blank:") && !key.startsWith("blank:auto-")) {
        sequence.push({key, blank:true});
      }
    }
    sequence.push(...keyed.values());
    if (!duplex) return sequence;

    // Keep the warranty and service guide paired unless the designer
    // explicitly dedicates one side. A standalone front never starts on a back.
    const pairs = new Map(), backs = new Set(), separate = new Set();
    if (!book && !external && !face) {
      for (const [front,back] of [[1,2],[5,9002]]) {
        for (const item of ordered.filter(i=>Number(i.p.dataset.page)===front)) {
          const partner = ordered.find(i=>i.key===back+":"+item.key.split(":")[1]);
          if (partner && !item.single && !partner.single) {
            pairs.set(item,partner);
            backs.add(partner);
          } else if (partner || front === 1) separate.add(item);
        }
      }
    }
    const result = [], items = sequence.filter(item => !backs.has(item));
    const blank = () => result.push({key:"blank:auto-"+result.length, blank:true, auto:true});
    for (const [i,item] of items.entries()) {
      const partner = pairs.get(item), single = item.single || separate.has(item);
      if ((single || partner) && result.length % 2) blank();
      result.push(item);
      if (partner) result.push(partner);
      else if (single && !items[i+1]?.blank) blank();
    }
    if (!book && result.length % 2) blank();
    // Preserve the compact final cash transfer in older layouts. Batch
    // printing pads between entries and explicit front-only pages keep a back.
    if (cash && !layoutEditor && sides?.[0] !== true &&
        result.at(-2)?.p?.dataset.page === "0" && result.at(-1)?.auto) result.pop();
    return result;
  },
  materialize(plan) {
    return plan.map(item => {
      if (item.blank) {
        const sheet = document.createElement("article");
        sheet.className = "paper print-blank";
        sheet.dataset.blank = "true";
        sheet.dataset.printKey = item.key;
        return sheet;
      }
      const sheet = item.p.cloneNode(true);
      if(item.p.variableCheck)sheet.variableCheck=item.p.variableCheck;
      if(item.p.transferValues)sheet.transferValues=item.p.transferValues;
      sheet.dataset.printKey = item.key;
      sheet.classList.remove("print-skip");
      sheet.style.display = "block";
      sheet.style.zoom = "1";
      return sheet;
    });
  },
  formCover(entry,mode){
    const {data}=entry;
    if(entry.transferPacket||this.isBook(data))return document.createDocumentFragment();
    const cover=ArchiveOutput.formPages(entry);
    if(mode==="duplex"&&cover.childElementCount%2){
      const back=document.createElement("article");
      back.className="paper print-blank";back.dataset.blank="true";cover.append(back);
    }
    return cover;
  },
  prepare() {
    if (Services.home) return;
    const originals = [...$("pages").querySelectorAll(":scope > .paper[data-page]")].filter((p) =>
      Schedule.enabled(Number(p.dataset.page)),
    );
    const sheets=this.arrange(originals,d);
    const cover=sheets.some(p=>p.dataset.page==="1")?this.formCover({data:d},this.mode()):document.createDocumentFragment();
    $("pages").replaceChildren(cover,...sheets);
  },
};
