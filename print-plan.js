const PrintPlan = {
  mode() {
    return $("printSides")?.value || "simplex";
  },
  isBook(data){return !!data.standaloneBook||data.standaloneBook===0;},
  layoutKey(data) {
    return this.isBook(data)
      ? "book:" + data.standaloneBook : data.templateId || data.contractType;
  },
  arrange(papers, data, face = false, mode = this.mode(), scene = App.scene, layoutEditor = false) {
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
      if (book) { ordered.push({p}); continue; }
      const id = Number(p.dataset.page);
      if (id === 1 || (external ? id === 3 : id === 2 && byId.has(1))) continue;
      if (id === 9002 && byId.has(5)) continue;
      const cashTransfer = id === 0 && cash;
      const count = cashTransfer && TransferLetter.paidInFull(data) ? 2 : 1;
      for (let i = 0; i < count; i++)
        ordered.push({ p, single: cashTransfer || [3, 4, 6, 7, 8].includes(id) || face });
      if (id === 5 && byId.has(9002)) ordered.push({ p: byId.get(9002) });
    }
    const counts = new Map();
    const keyed = new Map();
    for (const item of ordered) {
      const id = item.p.dataset.page;
      const count = (counts.get(id) || 0) + 1;
      counts.set(id,count);
      item.key = id + ":" + count;
      keyed.set(item.key,item);
    }
    const custom = !face && scene?.printLayouts?.[this.layoutKey(data)];
    const sequence = [];
    for (const key of custom || []) {
      if (keyed.has(key)) {
        sequence.push(keyed.get(key));
        keyed.delete(key);
      } else if (mode === "duplex" && key.startsWith("blank:") && !key.startsWith("blank:auto-")) {
        sequence.push({blank:key});
      }
    }
    sequence.push(...keyed.values());
    const result = [];
    let blankIndex = 0;
    const blank = (key = "blank:auto-" + blankIndex++) => {
      const sheet = document.createElement("article");
      sheet.className = "paper print-blank";
      sheet.dataset.blank = "true";
      sheet.dataset.printKey = key;
      result.push(sheet);
    };
    const emit = item => {
      const sheet = item.p.cloneNode(true);
      if(item.p.variableCheck)sheet.variableCheck=item.p.variableCheck;
      if(item.p.transferValues)sheet.transferValues=item.p.transferValues;
      sheet.dataset.printKey = item.key;
      sheet.classList.remove("print-skip");
      sheet.style.display = "block";
      sheet.style.zoom = "1";
      result.push(sheet);
    };
    const pairedBacks = new Map();
    if (mode === "duplex" && !book && !external && !face) {
      for (const [front,back] of [[1,2],[5,9002]]) {
        if (!byId.has(front) || !byId.has(back)) continue;
        for (const item of ordered.filter(i=>Number(i.p.dataset.page)===front)) {
          const copy=item.key.split(":")[1];
          const partner=ordered.find(i=>i.key===back+":"+copy);
          if(partner)pairedBacks.set(item.key,partner);
        }
      }
    }
    const backs=new Set(pairedBacks.values());
    for (const item of sequence) {
      if(item.blank){blank(item.blank);continue;}
      if(backs.has(item))continue;
      const partner=pairedBacks.get(item.key);
      if(mode==="duplex" && (item.single || partner) && result.length%2)blank();
      emit(item);
      if(partner)emit(partner);
      else if(mode==="duplex" && item.single)blank();
    }
    if(!book && mode==="duplex" && result.length%2)blank();
    // The printer leaves the last sheet's reverse unused. Batch printing pads
    // between documents separately when a new sheet needs to start.
    if (cash && !layoutEditor && result.at(-2)?.dataset.page === "0" &&
        result.at(-1)?.dataset.printKey?.startsWith("blank:auto-")) result.pop();
    return result;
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
