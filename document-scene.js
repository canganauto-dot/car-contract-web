// Shared A4 output for the editor, preview, archive, offline edition and printing.
class DocumentSceneRenderer {
  // Reflow only the built-in payment rows. Never mutate a saved layout.
  paymentRows(nodes, data, balance) {
    const cash=data.contractType==="cash";
    if(!cash&&data.contractType!=="installment")return nodes;
    const prefix=cash?"cash-":"";
    const byId=new Map(nodes.map(n=>[n.id,n]));
    const summary=cash?"cash-balance":"installment-balance";
    const row=byId.get(summary),first=byId.get(prefix+"extra-money-0");
    const second=byId.get(prefix+"extra-money-1");
    if(!row||!first||!second||row.y<=first.y||second.y<=first.y)return nodes;
    const step=second.y-first.y;
    const slots=cash?(balance.cashRows||[]).map((r,i)=>r.slot??i)
      :(data.extras||[]).flatMap((r,i)=>amount(r.amount)>0?[i]:[]);
    const shift=(4-slots.length)*step;
    return nodes.map(n=>{
      if(n.id===summary||n.id.startsWith(summary+"-"))
        return {...n,y:first.y+(n.y-row.y)};
      const match=/^(?:cash-)?extra-(?:money|label|date|words)-(\d)$/.exec(n.id);
      if(match){
        const slot=Number(match[1]),index=slots.indexOf(slot);
        const anchor=byId.get(prefix+"extra-money-"+slot);
        if(index>=0&&anchor)return {...n,y:first.y+step*(index+1)+(n.y-anchor.y)};
      }
      if(cash&&n.id==="cash-status")return {...n,y:first.y+step*(slots.length+1)};
      if(!cash&&/^(installmentIntro|installment-phase-(one|two)|payment(-label|Words)?|last(-label|Words|-date)?)$/.test(n.id))
        return {...n,y:n.y-shift};
      return n;
    });
  }
  documentPages(scene, design, include = () => true, archived = false, balance = calculate(d), frozenCodes = false, letterValues = null) {
    if(scene.documentLayouts)scene=ContractTemplates.scoped(scene);
    const cash = d.contractType === "cash";
    const papers = document.createDocumentFragment();
    const showTransfer = TransferLetter.applies(d, {preview: !archived});
    const paymentTransfer = TransferLetter.paymentContract(d);
    let displayPages = External.active()
      ? External.pages(scene)
      : [
          ...scene.pages
            .filter(
              (p) =>
                (!cash || ![3, 6].includes(p.id)) &&
                (design || !d.noWarranty || ![2, 5].includes(p.id)),
            )
            .map((p) =>
              p.id === 1 &&
              d.contractType === "exchange" &&
              (!archived || scene.exchangeTemplate)
                ? Exchange.template(scene, archived)
                : cash && p.id === 1
                  ? archived && scene.cashTemplate
                    ? scene.cashTemplate
                    : Cash.template(scene)
                  : p,
            ),
          ...Schedule.pages(scene, design, archived),
          ...(!archived || scene.companySheets
            ? CompanySheets.pages(scene)
            : []),
          ...((showTransfer || (design && paymentTransfer)) &&
              (!archived || scene.transferLetter || paymentTransfer || d.standaloneBook)
            ? [archived && scene.transferLetter ? scene.transferLetter : TransferLetter.template(scene)]
            : []),
        ];
    if (External.active() && showTransfer)
      displayPages.push(archived && scene.transferLetter ? scene.transferLetter : TransferLetter.template(scene));
    displayPages = ContractTemplates.pages(scene, displayPages, design);
    if (paymentTransfer && showTransfer && !displayPages.some(p=>p.id===0))
      displayPages.push(scene.transferLetter || TransferLetter.template(scene));
    displayPages = Letters.pages(scene, displayPages).filter(p=>!p.addedFor);
    displayPages.push(...scene.pages.filter(p=>p.addedFor===ContractTemplates.scopeKey()));
    if (!design) displayPages = displayPages.filter(p =>
      !Schedule.requiresGuarantor(p.id,d) &&
      !(BankTerms.is(d)&&d.bookValues?.nomPreliminary===false&&BankTerms.preliminarySheet(p)) &&
      (p.id !== 0 || !paymentTransfer || showTransfer),
    );
    if(!archived){
      const published=ContractTemplates.sheetHeads(cfg.design||{});
      for(const page of displayPages){
        const code=ContractTemplates.code(page,ContractTemplates.scopeKey(),External.active());
        const head=published.get(code);
        if(head&&head.sheetVersion>(page.sheetVersion||0)){
          ContractTemplates.applySheet(page,head);
          if(page.id<0){
            Schedule.prepareColumns(page);
            if(!design)page.nodes=Schedule.layout(page.nodes,Schedule.visibleColumns(page.id));
          }
        }
      }
    }
    if(!archived)for(const page of displayPages){
      BookModels.upgradeWording(page);
      BookModels.nim(page);
    }
    if(BankDelivery.is(d)&&(design||typeof d.bookValues?.nomLien==="boolean"))
      for(const page of displayPages)BankDelivery.addPledge(page);
    if(BookModels.isSettlement(d)){
      if(!design&&BookModels.debtOnly(d))
        displayPages=displayPages.map(p=>BookModels.isSettlementId(p.id)?BookModels.debtPage(p,d):p);
      displayPages.splice(1,0,...BookModels.schedule(d,design,scene));
      if(!design&&BookModels.withBill(d))displayPages.push(BookModels.settlementBill(scene));
    }
    // Includes live shared sheets, cached archive models and contract inserts.
    for(const page of displayPages)TransferLetter.upgradeAddressee(page);
    Workbench.pages(displayPages, scene);
    // Apply to every transfer sheet, including copies attached to other books.
    // Issued records retain the directory as it appeared at signing.
    if (!TransferLetter.archivedData)
      for (const page of displayPages) TransferLetter.updateAgentRows(page);
    SmartTables.prepare(displayPages,archived);
    const mixed=!External.active()&&ContractTemplates.find(d.templateId,scene)?.pages.some(r=>r.source==="external");
    ctx=context(balance,archived&&!scene.cashTemplate?.fixedLayout,displayPages,design,mixed);
    if(letterValues)for(const [key,value] of Object.entries(letterValues))if(Object.hasOwn(ctx,key))ctx[key]=value;
    displayPages = SmartTables.expand(displayPages, design);
    const baseCtx = ctx;
    const rules=VariableRules.rules();
    const styledSchedule=Object.entries(rules).some(([key,spec])=>VariableRules.scheduleKey(key)||
      VariableWording.scheduleParts.includes(key)||key==="schedulePagination"||
      VariableRules.dependencies(key,spec).some(id=>VariableRules.scheduleKey(id)));
    const phase=design?this.phasePreview??balance.phase:balance.phase&&balance.earlyCount>0&&balance.earlyPayment>0;
    let externalPage;
    const documentData=d;
    try{
    for (const page of displayPages) {
      d=documentData;
      if(!archived||d.verificationCodes?.[page.id])DocumentQR.ensure(page);
      if((!archived||cfg.issuedBranchOnLetters)&&page.id>=0&&
        (String(page.id)===String(d.standaloneBook)||[0,3,4].includes(page.sourcePage??page.id)||
         cfg.letterTemplates?.some(t=>t.id===(page.sourcePage??page.id))))
        BookModels.branchHeader(page);
      if (!archived) EditorEnhancements.upgradePage(page);
      if (!archived && page.id >= 0) PaperLayout.apply(page);
      if(page.id===1){
        Exchange.stagedPayment(page);
        Services.alignInstallmentStages(page);
      }
      if(!archived && page.id===1 && !d.standaloneBook && d.contractType==="exchange")Exchange.numberClauses(page);
      if (!include(page.tableParent ?? page.id)) continue;
      ctx = baseCtx;
      // Lock the letterhead AND the company's text only for the minutes sheet.
      // All other sheets keep the selected brand, including on archive reprints.
      if(BankDelivery.fixed(page)){
        d={...documentData,bookNoCompany:false,printCompanyId:"bakheet"};
        ctx=context(balance,false,[page],design);
      }
      if(page.sourceScope==="contract:external"&&!External.active()){
        externalPage??=context(balance,false,displayPages,design,"page");
        ctx={...externalPage,...letterValues};
      }
      if(page.id<0||page.sourcePage<0){
        const row=Schedule.values({id:page.sourcePage<0?page.sourcePage:page.id});
        ctx=styledSchedule?VariableRules.resolve({...variableBase(balance),...row},balance,rules).values:{...baseCtx,...row};
      }
      if(design&&phase&&!balance.earlyCount&&page.id===1){
        const sample=context({...balance,phase:true,earlyCount:6,earlyPayment:1000000,secondCount:12,
          payment:750000,secondDate:addMonths(d.firstDate,6),interval:1},false,displayPages,design);
        ctx={...ctx,phaseFirstLine:sample.phaseFirstLine,phaseSecondLine:sample.phaseSecondLine,
          [VariableRules.ink]:{...ctx[VariableRules.ink],phaseFirstLine:sample[VariableRules.ink]?.phaseFirstLine,
            phaseSecondLine:sample[VariableRules.ink]?.phaseSecondLine}};
      }
      if (page.id === 0 || page.sourcePage===0) ctx = {
        ...TransferLetter.withNote(baseCtx),
        ...(External.active()&&!DocumentQR.parties(page) ? {buyer:baseCtx.externalBuyer} : {}),
      };
      const paper = document.createElement("article");
      paper.className = "paper scene-page";
      paper.dataset.page = page.id;
      const checked=ctx[VariableRules.issues]||ctx[VariableRules.differences]?[]:null;
      if(!archived&&!design&&(d.standaloneBook||DocumentQR.mandatory(page))){
        paper.transferValues=Object.fromEntries([...documentVariables(page)].filter(key=>["string","number","boolean"].includes(typeof ctx[key]))
          .map(key=>[key,String(ctx[key]).slice(0,10000)]));
      }
      if (page.id < 0) paper.classList.add("schedule-page");
      const nodes=page.id===1&&!design&&balanceFirst(d)&&!PrintPlan.isBook(d)
        ?this.paymentRows(page.nodes,d,balance):page.nodes;
      for (const original of [...nodes].sort(
        (a, b) => (a.z || 0) - (b.z || 0),
      )) {
        const n = original;
        if(n.tableSkip)continue;
        if(!design&&ctx[VariableRules.hidden]&&["text","shape"].includes(n.type)){
          const token=n.tokenRich?.token||/^\s*\{\{(\w+)\}\}\s*$/.exec(String(n.html||n.caption||"").replace(/<[^>]*>/g,""))?.[1];
          if(token&&ctx[VariableRules.hidden].has(token))continue;
        }
        if(n.id===BankDelivery.pledgeId&&(!BankDelivery.is(d)||(!design&&typeof d.bookValues?.nomLien!=="boolean")))continue;
        if (
          !design &&
          d.noWarranty &&
          (n.id === "warranty" ||
            (/\{\{warrantyText\}\}/.test(n.html || "") &&
              (n.html || "").trim() === "{{warrantyText}}"))
        )
          continue;
        if ((n.condition==="phase"&&!phase)||(n.condition==="standard"&&phase))
          continue;
        if (n.condition === "cargo" && (!["exchange","installment"].includes(d.contractType) || d.standaloneBook || page.id !== 1)) continue;
        const show =
          !n.condition ||
          ["phase", "standard"].includes(n.condition) ||
          (n.condition==="book-notes" ? !!d.notes?.trim() :
            n.condition==="book-waiver" ? BookModels.withWaiver(d) :
            n.condition === "cargo" ? cargoClauseApplies(d) : n.condition.startsWith("cash-due-")
            ? archived && !scene.cashTemplate?.fixedLayout
              ? !!balance.cashRows?.[Number(n.condition.slice(9))]
              : balance.cashRows?.some(
                  (row, i) => (row.slot ?? i) === Number(n.condition.slice(9)),
                )
            : n.condition === "transfer-note"
              ? !!ctx.cashTransferNote?.trim()
              : n.condition === "agent"
                ? contractAgent().hasAgent
                : amount(d.extras[Number(n.condition.split("-")[1])]?.amount) >
                  0);
        if (show || design) {
          if (!design && n.hideEmpty && n.type === "image" && !Images.source(n))
            continue;
          if (
            d.standaloneBook &&
            d.bookNoCompany &&
            n.type === "image" &&
            ["company", "companySlot"].includes(n.binding)
          )
            continue;
          if(frozenCodes&&n.binding==="documentQR"&&!d.verificationCodes?.[page.id])continue;
          const element = this.renderNode(n,page.id,frozenCodes,page);
          const ordinal =
            (n.id==="exchange-phase-intro"?page.nodes.find(p=>p.id==="exchange-payment-title")?.clauseNumber:n.clauseNumber) ||
            (!archived && page.id === 1 && /^البند (\d+)$/.exec(n.name)?.[1]);
          if (ordinal)
            element.dataset.clauseNumber =
              n.clauseDash ||
              (page.id === 1 && d.contractType === "installment")
                ? "-"
                : Number(ordinal).toLocaleString("ar-IQ") + ".";
          if(ordinal)DocumentInk.ordinal(element,n);
          if (!show) element.style.opacity = ".3";
          if(checked)checked.push(n);
          paper.append(element);
        }
      }
      if(checked)paper.variableCheck=VariableRules.checkPage(ctx,checked);
      papers.append(paper);
    }
    }finally{d=documentData;ctx=baseCtx;}
    Services.formulaErrors=VariableRules.report(papers.children).errors;
    return { papers, displayPages };
  }
  renderNode(n,pageId,frozenCodes=false,page=null) {
    n = SmartTables.model(n);
    const el = document.createElement("div");
    el.className = "scene-node";
    el.dataset.node = n.id;
    el.dataset.type = n.type;
    if (n.vehicleCell) el.classList.add("vehicle-cell");
    if (n.liveTable || n.tableSetup) {
      el.classList.add("smart-node");
      if(n.liveTable)el.classList.add("fillable-node");
      if ((n.liveTable || n.tableSetup).style === "cards")
        el.classList.add("smart-card-node");
    }
    this.nodeStyle(el, n);
    if (n.headerCut && !n.firstFormHeader)
      el.style.clipPath = "inset(" + n.headerCut + "mm 0 0)";
    if (n.fontStyle) el.style.fontStyle = n.fontStyle;
    if (n.textDecoration && n.textDecoration !== "underline")
      el.style.textDecoration = n.textDecoration;
    if (
      n.type === "text" &&
      n.textDecoration === "underline" &&
      n.underlineEnabled !== false
    ) {
      el.classList.add("field-underlined");
      el.style.setProperty(
        "--field-underline",
        n.decorationColor || n.color || "#172c35",
      );
      el.style.setProperty(
        "--field-underline-width",
        EditorSettings.display("underlineWidth", n.underlineWidth) + "px",
      );
    }
    if (n.decorationColor) el.style.textDecorationColor = n.decorationColor;
    if(n.binding==="documentQR"){DocumentQR.draw(el,n,pageId,ctx,frozenCodes,page);return el;}
    if (n.type === "text") {
      el.dataset.valign = n.verticalAlign || (n.vehicleCell ? "middle" : "top");
      el.append(documentTextContent(n, TransferLetter.addresseeValues(n,ctx)));
    } else if (n.type === "image") {
      const src = Images.source(n);
      // The automotive company's stationery starts empty. Only use its vacant
      // heading area, without writing a new element into the shared template.
      if (!src && n.binding === "company" && page && n.y < 20 && n.w >= 180 &&
          co().id === BranchBrands.cars && !d.bookNoCompany && ctx.company &&
          DocumentQR.mandatory(page) && !documentVariables(page).has("company") &&
          !page.removedBindings?.includes("company") &&
          !page.nodes.some(other => other !== n && other.y < 25 && other.y + other.h > 8)) {
        const heading=BookModels.text(n.id,"اسم الشركة","{{company}}",12,8,186,17,22);
        return this.renderNode(heading,pageId,frozenCodes,page);
      }
      if (src) {
        const img = document.createElement("img");
        let stock;
        if (n.firstFormHeader && n.cropHeight) {
          const asset = ContractAssets.headers[co().id];
          if (asset && src.length === asset.length && src.endsWith(asset.tail))
            stock = asset.image;
        }
        img.src = WebResources.image(safeImage(stock || src));
        img.alt = n.name;
        img.draggable = false;
        img.style.objectFit = n.fit || "contain";
        if (n.binding === "companySlot" && n.slot === "headerLogo")
          img.dataset.printLogo = img.style.objectFit === "contain" ? n.w / (n.h * (n.cropRatio || 1)) : 0;
        if (!stock && (n.cropRatio || n.cropHeight))
          img.style.height = (n.cropRatio || n.cropHeight / n.h) * 100 + "%";
        el.append(img);
      } else {
        const blank = document.createElement("div");
        blank.className = "blank-image";
        blank.textContent = n.name + " · لم تُضف صورة";
        el.append(blank);
      }
    } else if (n.type === "shape") {
      el.innerHTML = shapeMarkup(n);
      const text = document.createElement("div");
      text.className = "shape-text";
      el.dataset.valign = n.verticalAlign || "middle";
      const caption={...n,html:n.html||esc(n.caption||"")};
      text.append(documentTextContent(caption,TransferLetter.addresseeValues(caption,ctx)));
      el.append(text);
    } else if (n.type === "table") {
      // Table values are already resolved. Pasted text is never template markup.
      renderMarkup(el, n.html, true, n.liveTable ? null : ctx);
      const table = el.querySelector("table");
      if (table) {
        table.dir =
          n.liveTable?.direction ||
          n.tableSetup?.direction ||
          n.direction ||
          "rtl";
        TableTools.decorate(n, table);
        if((n.directory||n.id==="transfer-agents")&&App.mode!=="design"){
          TransferLetter.renderContacts(table,ctx,printedCompany(d));
          if(printedCompany(d)===BranchBrands.cars)el.style.height=Math.min(n.h,25)+"mm";
        }
        if (pageId < 0 && /^schedule-col-[0-2]$/.test(n.id)) {
          // Include the heading and leave room for collapsed borders even at
          // small preview scales. A short final column keeps the same pitch.
          const pitch = (n.h * MM - 4) / (Schedule.rowsPerColumn + 1);
          el.style.setProperty("--schedule-pitch", Math.min(6 * MM, pitch) + "px");
        }
      }
      if (n.letterGrid) el.classList.add("letter-grid");
      if (n.directory) el.classList.add("letter-directory");
      el.style.setProperty("--table-border", n.stroke || "#aebdc7");
      el.querySelectorAll("td,th").forEach(
        (c, i) => (c.dataset.cell = String(i)),
      );
    }
    if(n.type!=="image")arabicPaperDates(el);
    DocumentInk.apply(el,n,pageId);
    return el;
  }
  nodeStyle(el, n) {
    if (n.cropHeight && !n.cropRatio) n.cropRatio = n.cropHeight / n.h;
    Object.assign(el.style, {
      left: roundMM(n.x) + "mm",
      top: roundMM(n.y) + "mm",
      width: roundMM(n.w) + "mm",
      height: roundMM(n.h) + "mm",
      zIndex: String(n.z || 0),
      opacity: String(n.type === "text" ? 1 : EditorSettings.display("opacity", n.opacity)),
      fontFamily: CONTRACT_FONT,
      fontSize: EditorSettings.display("fontSize", n.fontSize) + "px",
      lineHeight: String(EditorSettings.display("lineHeight", n.lineHeight)),
      fontWeight: n.weight || "400",
      color: n.color || "#172c35",
      textDecorationColor: n.decorationColor || n.color || "#172c35",
      textAlign: n.align || (n.type === "shape" ? "center" : "right"),
      direction: n.direction === "ltr" ? "ltr" : "rtl",
      background:
        n.type === "shape" || n.fillEnabled === false
          ? "transparent"
          : n.fill || "transparent",
      border:
        n.type === "shape" || n.strokeEnabled === false
          ? "none"
          : EditorSettings.display("strokeWidth", n.strokeWidth) +
            "px " +
            (n.dash || "solid") +
            " " +
            (n.stroke || "transparent"),
      borderRadius: EditorSettings.display("radius", n.radius) + "mm",
    });
  }
}
