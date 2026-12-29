/* Payment dates always use the original first-date anchor (including month-end). */
const Schedule = {
  rowsPerColumn: 36,
  get capacity() {
    return this.rowsPerColumn * 3;
  },
  rows(data) {
    const r = calculate(data),
      rows = [];
    const add = (label, value, date, key, number) =>
      rows.push({ label, value, date: date || "", key, number });
    const priorDate = archivedCalculations.has(data) && data.depositDate;
    if (r.deposit > 0 && priorDate) add("المقدمة", r.deposit, priorDate,"scheduleDeposit");
    for (const x of data.extras || [])
      if (amount(x.amount) > 0)
        add(x.label || "دفعة إضافية", amount(x.amount), x.date,!x.label||x.label==="دفعة إضافية"?"scheduleExtra":null);
    if (
      Number.isInteger(r.count) &&
      r.count <= 1200 &&
      Number.isInteger(r.interval) &&
      r.interval >= 1 &&
      r.interval <= 24
    )
      for (let i = 0; i < r.count; i++) {
        const last = i === r.count - 1;
        add(
          last ? "الأخير · " + (i + 1) : "قسط " + (i + 1),
          last
            ? (r.omitFinalAmount ? null : r.last)
            : r.phase && i < r.earlyCount
              ? r.earlyPayment
              : r.payment,
          addMonths(data.firstDate, i * r.interval),
          last?"scheduleLast":"scheduleRegular",i+1,
        );
      }
    rows.sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
    if (r.deposit > 0 && !priorDate) rows.unshift({label:"المقدمة",value:r.deposit,date:"",key:"scheduleDeposit"});
    return rows;
  },
  template(scene) {
    if (scene.scheduleTemplate) {
      this.prepareColumns(scene.scheduleTemplate);
      return scene.scheduleTemplate;
    }
    const text = (id, name, html, x, y, w, h, size) => ({
      id,
      type: "text",
      name,
      html,
      x,
      y,
      w,
      h,
      fontSize: size,
      align: "center",
      lineHeight: 1.1,
      z: 2,
    });
    const nodes = [
      {
        id: "schedule-form",
        type: "image",
        name: "ترويسة الشركة",
        binding: "company",
        fit: "fill",
        x: 0,
        y: 0,
        w: 210,
        h: 297,
        z: -100,
      },
      text(
        "schedule-title",
        "عنوان الكشف",
        "كشف دفعات وأقساط العقد",
        5,
        30,
        200,
        8,
        26,
      ),
      text(
        "schedule-meta",
        "بيانات الكشف",
        "العقد {{number}}   ·   الزبون: {{buyer}}   ·   {{date}}   ·   {{schedulePage}}",
        5,
        40,
        200,
        7,
        18,
      ),
    ];
    for (let col = 0; col < 3; col++) {
      const body = Array.from({ length: this.rowsPerColumn }, (_, i) => {
        const k = col * this.rowsPerColumn + i;
        return (
          "<tr><td>{{scheduleLabel" +
          k +
          "}}</td><td>{{scheduleDate" +
          k +
          "}}</td><td>{{scheduleValue" +
          k +
          "}}</td></tr>"
        );
      }).join("");
      nodes.push({
        id: "schedule-col-" + col,
        name: "عمود الأقساط " + (col + 1),
        type: "table",
        x: 141 - col * 68,
        y: 50,
        w: 64,
        h: 231,
        fontSize: 14,
        lineHeight: 1.05,
        align: "center",
        stroke: "#a4b7bf",
        z: 3,
        html:
          "<table><thead><tr><th>الدفعة</th><th>التاريخ</th><th>المبلغ / د.ع.</th></tr></thead><tbody>" +
          body +
          "</tbody></table>",
      });
    }
    scene.scheduleTemplate = { id: -1, name: "كشف الأقساط", nodes };
    this.paymentColumn(scene.scheduleTemplate);
    return scene.scheduleTemplate;
  },
  prepareColumns(page) {
    this.paymentColumn(page);
    // A published sheet may have been saved from the centred, single-column
    // preview. Rebuild only missing columns on the working copy of that sheet.
    const columns = [0, 1, 2].map(i =>
      page.nodes.find(n => n.id === "schedule-col-" + i && n.type === "table"));
    if (columns.every(Boolean)) return;
    const source = columns.find(Boolean);
    if (!source) return;
    const first = columns.indexOf(source) * this.rowsPerColumn;
    const missing = [];
    for (let i = 0; i < columns.length; i++) {
      if (columns[i]) continue;
      const column = clone(source);
      column.id = "schedule-col-" + i;
      column.name = "عمود الأقساط " + (i + 1);
      column.html = source.html.replace(/(schedule(?:Label|Date|Value|Check))(\d+)/g,
        (_, key, index) => key + (Number(index) - first + i * this.rowsPerColumn));
      columns[i] = column;
      missing.push(column);
    }
    // Preserve the approved right edge when it fits. A centred or oversized
    // original needs to be fitted to A4 before the visible subset is centred.
    const gap = 2.5, margin = 8;
    const width = columns.reduce((sum, n) => sum + n.w, 0);
    const scale = Math.min(1, (210 - margin * 2 - gap * 2) / width);
    const span = width * scale + gap * 2;
    let right = columns[0].x + columns[0].w;
    if (right - span < margin || right > 210 - margin) right = (210 + span) / 2;
    for (const n of columns) {
      n.w = roundMM(n.w * scale);
      n.x = roundMM(right - n.w);
      right = n.x - gap;
    }
    page.nodes.push(...missing);
  },
  visibleColumns(pageId) {
    const remaining = this.entries.length - (-pageId - 1) * this.capacity;
    return Math.min(3, Math.max(1, Math.ceil(remaining / this.rowsPerColumn)));
  },
  paymentColumn(page) {
    // The fourth cell is for a handwritten mark. Keep saved column widths and
    // custom labels, but remove the symbols generated by previous templates.
    for (const n of page.nodes) {
      if (!/^schedule-col-/.test(n.id) && !n.paymentCheck) continue;
      if (n.paymentCheck && !/✓|□|scheduleCheck/.test(n.html)) continue;
      const template = document.createElement("template");
      template.innerHTML = n.html;
      for (const row of template.content.querySelectorAll("tr")) {
        if (!n.paymentCheck && row.cells.length === 3) {
          const cell = document.createElement(row.querySelector("th") ? "th" : "td");
          cell.style.width = "9%";
          row.append(cell);
        }
        const cell = row.cells[3];
        if (cell && /^(?:✓|□|\{\{scheduleCheck\d+\}\})$/.test(cell.textContent.trim()))
          cell.replaceChildren();
      }
      n.html = template.innerHTML;
      n.paymentCheck = true;
    }
  },
  pages(scene, design, archived = false) {
    if (d.contractType === "cash") {
      this.entries = [];
      return [];
    }
    this.entries = this.rows(d);
    const count = design ? 1 : Math.ceil(this.entries.length / this.capacity);
    if (!count) return [];
    const template = this.template(scene);
    if (!archived) PaperLayout.apply(template);
    return Array.from({ length: count }, (_, i) => {
      return {
        ...template,
        nodes: design
          ? template.nodes
          : this.layout(template.nodes, this.visibleColumns(-i - 1)),
        id: -i - 1,
        name: count === 1 ? "كشف الأقساط" : "كشف الأقساط · " + (i + 1),
      };
    });
  },
  layout(nodes, count) {
    if (count === 3) return nodes;
    const active = nodes.filter(
      (n) =>
        !/^schedule-col-[0-2]$/.test(n.id) || Number(n.id.slice(-1)) < count,
    );
    const columns = active.filter((n) => /^schedule-col-[0-2]$/.test(n.id));
    if (!columns.length) return active;
    const left = Math.min(...columns.map((c) => c.x));
    const right = Math.max(...columns.map((c) => c.x + c.w));
    const offset = (210 - left - right) / 2;
    return active.map((n) =>
      columns.includes(n) ? { ...n, x: n.x + offset } : n,
    );
  },
  values(page) {
    const start = (-page.id - 1) * this.capacity,
      rows = this.entries.slice(start, start + this.capacity);
    const values = {
      [VariableWording.scheduleRows]:{...rows,page:{pageNumber:-page.id,pageCount:Math.max(1,Math.ceil(this.entries.length/this.capacity))}},
      schedulePage:
        "صفحة " +
        -page.id +
        " / " +
        Math.max(1, Math.ceil(this.entries.length / this.capacity)),
    };
    for (let col = 0; col < 3; col++)
      for (let i = 0; i < this.rowsPerColumn; i++) {
        const k = col * this.rowsPerColumn + i,
          row = rows[k];
        values["scheduleLabel" + k] = row?.label || "";
        values["scheduleDate" + k] = row ? dateLabel(row.date) : "";
        values["scheduleValue" + k] = row ? (row.value===null ? "—" : row.value < 0 ? "-" : money(row.value)) : "";
        values["scheduleCheck" + k] = "";
      }
    return values;
  },
  requiresGuarantor(id, data) {
    return !data.standaloneBook && data.standaloneBook !== 0 && ["installment","exchange"].includes(data.contractType)
      && [6,8].includes(Number(id)) && !String(data.guarantor || "").trim();
  },
  enabled(id) {
    if(id===0&&!TransferLetter.visibleToIssuer(d))return false;
    if (this.requiresGuarantor(id,d)) return false;
    if (SmartTables.parents.has(id))
      return this.enabled(SmartTables.parents.get(id));
    if (SheetLibrary.isAdded(id)) return !(d.omittedSheets||"").split(",").includes(String(id));
    if (id===7&&BookModels.isSettlement(d)) return BookModels.withBill(d);
    if (d.standaloneBook || d.standaloneBook === 0) return id === Number(d.standaloneBook) ||
      (BookModels.isSettlement(d)&&id<0&&!(d.skipSchedule||"").split(",").includes(String(id)));
    const ref = ContractTemplates.find()?.pages.find(p=>p.id===(id<0?-1:id));
    if (ref && ref.source !== d.contractType && id > 0 && !CompanySheets.ids.includes(id))
      return d.pages.includes(id) && !(d.noWarranty && [2,5].includes(id));
    if (id === 0 && TransferLetter.paymentContract(d)) return TransferLetter.applies(d);
    if (ref && id === 0) return !d.skipTransferLetter;
    if (d.contractType === "external" && !ref)
      return id === 0 ? TransferLetter.applies(d) && !d.skipTransferLetter : [1, 3].includes(id) && d.pages.includes(id);
    if (CompanySheets.ids.includes(id))
      return !(d.skipCompanySheets || "").split(",").includes(String(id));
    if (id === 0) return TransferLetter.applies(d) && !d.skipTransferLetter;
    if (
      d.contractType === "cash" &&
      (id < 0 ||
        id === 3 ||
        id === 6 ||
        id === 8 ||
        (id === 7 && (calculate(d).outstanding ?? calculate(d).remaining) <= 0))
    )
      return false;
    return id < 0
      ? !(d.skipSchedule || "").split(",").includes(String(id))
      : d.pages.includes(id) && !(d.noWarranty && [2, 5].includes(id));
  },
};
