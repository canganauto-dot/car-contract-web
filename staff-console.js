// The directory handles staff memberships only. Contract data never enters this view.
const staffRoles = {
  administrator: "مدير الشركة",
  branch_manager: "مدير فرع",
  employee: "موظف",
};
const staffDepartments = {
  contracts:"العقود", sales:"المبيعات", finance:"المالية",
  hr:"الموارد البشرية", agent:"وكيل نقل الملكية",
};
function staffDepartmentPicker(role,member,request){
  const area=staffElement("fieldset"),help=staffElement("small");
  area.className="staff-departments";
  area.append(staffElement("legend","الأقسام الوظيفية"));
  const selected=new Set(member?Cloud.duties(member):[request?.requestedRole]);
  const checks=new Map();
  for(const [id,name] of Object.entries(staffDepartments)){
    const label=staffElement("label"),box=staffElement("input");
    box.type="checkbox";box.name="departments";box.value=id;
    box.checked=selected.has(id);
    label.append(box,name);checks.set(id,box);area.append(label);
  }
  help.setAttribute("aria-live","polite");area.append(help);
  const values=()=>role.value==="administrator"?["contracts"]:
    [...checks].filter(([,box])=>box.checked).map(([id])=>id);
  let employeeContracts=checks.get("contracts").checked;
  const update=()=>{
    area.hidden=role.value==="administrator";
    const contracts=checks.get("contracts");
    if(!contracts.disabled)employeeContracts=contracts.checked;
    contracts.disabled=role.value==="branch_manager";
    contracts.checked=contracts.disabled||employeeContracts;
    const list=values(),hint=[];
    if(list.includes("contracts"))hint.push("العقود والكتب والأرشيف حسب صلاحيات الفروع والموظف.");
    if(list.includes("sales"))hint.push("يظهر اسمه في قائمة البائعين ويمكنه كتابة فورماته وتعديلها.");
    if(list.includes("finance")&&!list.includes("contracts"))
      hint.push("يمكنه الاطلاع على جميع الفورمات المنشورة في فروعه.");
    if(list.includes("hr"))hint.push("عرض فورمات جميع الفروع وطباعتها واعتمادها أو رفضها، وتنزيل كشف المبيعات. لا يمكن مراجعة فورمة كتبتها أو سُجّلت باسمك.");
    if(list.includes("agent"))hint.push("للوكيل حق الاطلاع على نقل الملكية ومسح الباركود في كل الفروع.");
    if(list.length>1&&list.some(key=>key==="agent"||key==="hr"))
      hint.push("تظهر صلاحيات جميع الفروع في عرض منفصل من قائمة الأدوات.");
    help.textContent=hint.join(" ")||"اختر قسماً واحداً أو أكثر حسب عمل الموظف.";
  };
  area.addEventListener("change",update);
  role.addEventListener("change",update);
  update();
  return {area,values,first:checks.get("contracts")};
}
const staffRights = {
  archive: { label: "عرض الأرشيف والنسخ الموقعة", scope: "assigned" },
  drafts: { label: "إنشاء المسودات وتعديلها", scope: "assigned" },
  manageBranch: { label: "إدارة عمليات الفرع", scope: "managed" },
  memberships: { label: "إدارة عضويات الشركة", scope: "company" },
  templates: { label: "تعديل قوالب الشركة", scope: "company" },
};
// UI capability checks. The service must authorize every request independently.
function staffCan(company, action, branchId) {
  const right = staffRights[action];
  if (
    !Object.hasOwn(staffRights,action) ||
    !company ||
    company.active === false ||
    !Object.hasOwn(staffRoles, company.role)
  )
    return false;
  if (branchId && !company.branches.some((b) => b.id === branchId))
    return false;
  if (company.role === "administrator") return true;
  if (
    right.scope === "company" ||
    !branchId ||
    !company.branchIds.includes(branchId)
  )
    return false;
  const role = company.branchRoles?.[branchId] || company.role;
  return right.scope === "assigned" || role === "branch_manager";
}
function staffElement(tag, text) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  return el;
}
function staffRequestInfo(request) {
  const role=request?.requestedRole;
  if(!role||!Object.hasOwn(Cloud.accessRoles,role))return "";
  return "الدور المطلوب · "+Cloud.accessRoles[role]+(role==="other"&&request.roleNote?"\n"+request.roleNote:"");
}
function staffSelect(label, options, selected) {
  const select = staffElement("select");
  select.setAttribute("aria-label", label);
  for (const [id, name] of options) select.add(new Option(name, id));
  if (selected != null) select.value = selected;
  return select;
}
function employeeTemplateSelection(options,entry,update){
  const {writing,defaults}=entry,checks=new Map();
  const initial=writing.legacy?"legacy":writing.allowed===null?"branch":"custom";
  const modes=[["branch","حسب صلاحيات الفرع"],["custom","النماذج المحددة فقط"]];
  if(writing.legacy)modes.push(["legacy","القيود السابقة للموظف"]);
  const mode=staffSelect("صلاحية الكتابة",modes,initial);
  const hint=staffElement("p"),actions=staffElement("div"),count=staffElement("small");
  hint.className="permission-hint";actions.className="permission-selection";
  const chosen=new Set(writing.allowed||[]);
  const selectAll=value=>{
    for(const key of checks.keys())if(value)chosen.add(key);else chosen.delete(key);
    update();
  };
  actions.append(count,staffButton("تحديد الكل",()=>selectAll(true)),staffButton("إلغاء التحديد",()=>selectAll(false)));
  const selector=staffField("صلاحية الكتابة",mode);selector.className="permission-mode";
  options.append(selector,hint,actions);
  mode.onchange=update;
  return {
    add(group,key,name,category,base){
      const line=staffElement("label"),control=staffElement("input"),status=staffElement("small");
      line.className="document-permission-row permission-toggle";
      control.type="checkbox";control.value=key;control.setAttribute("aria-label",name);
      control.onchange=()=>{
        if(control.checked)chosen.add(key);else chosen.delete(key);
        update();
      };
      checks.set(key,{control,status,keys:[key,base,category]});
      line.append(staffElement("span",name),control,status);group.append(line);
    },
    refresh(){
      const custom=mode.value==="custom",legacy=mode.value==="legacy";
      hint.textContent=custom?"تسري اختياراتك على جميع فروع كتابة الموظف. لن يظهر أي نموذج غير محدد، حتى لو أضيف لاحقاً.":
        legacy?"تظهر القيود القديمة مع صلاحيات هذا الفرع. اختر النماذج المحددة لتوحيد الاختيار في جميع فروع الكتابة.":
        "تتبع الكتابة صلاحيات كل فرع. لتخصيص القائمة، اختر «النماذج المحددة فقط».";
      actions.hidden=!custom;
      for(const [key,{control,status,keys}] of checks){
        control.disabled=!custom;
        control.checked=custom?chosen.has(key):Cloud.ruleAllowed({defaults,overrides:legacy?writing.legacy:{}},keys);
        control.classList.toggle("is-allowed",control.checked);
        status.textContent=control.checked?"متاح":"محجوب";
      }
      count.textContent=chosen.size+" من "+checks.size;
    },
    change(){
      const custom=mode.value==="custom";
      if(mode.value===initial&&(!custom||writing.allowed.length===chosen.size&&writing.allowed.every(key=>chosen.has(key))))return null;
      return {version:writing.version,allowed:custom?[...chosen]:null};
    }
  };
}
function staffButton(text, action) {
  const button = staffElement("button", text);
  button.type = "button";
  button.onclick = action;
  return button;
}
function staffField(text, input) {
  if(input.type==="password")return PasswordEntry.field(text,input);
  const label = staffElement("label", text);
  label.append(input);
  return label;
}

// Disposable fixture data, never connected to a real staff account or archive.
class StaffPreview {
  constructor() {
    const branches = [...$("setupBranches").options].map((option) => ({
      id: option.value,
      name: option.value,
    }));
    this.company = cfg.companies.map((c) => ({
      id: c.id,
      name: c.name,
      branches,
    }));
    this.rows = new Map(
      this.company.map((c) => [
        c.id,
        Object.entries(staffRoles).map(([role, name], i) => ({
          id: c.id + "-" + role,
          name: name + " تجريبي",
          email: "member" + i + "@example.test",
          role,
          branchIds: role === "administrator" ? [] : [branches[0].id],
          active: true,
          version: 1,
        })),
      ]),
    );
    this.role = "administrator";
  }
  async session() {
    return {
      name: staffRoles[this.role] + " تجريبي",
      companies: this.company
        .map((c) => {
          const member = this.rows
            .get(c.id)
            .find((m) => m.id === c.id + "-" + this.role);
          return member?.active
            ? {
                ...c,
                role: member.role,
                branchIds: member.branchIds,
                branchRoles: member.branchRoles,
                writingBranchIds: member.writingBranchIds,
                defaultFormBranch: member.defaultFormBranch || null,
                memberId: member.id,
                branches:
                  member.role === "administrator"
                    ? c.branches
                    : c.branches.filter((b) => member.branchIds.includes(b.id)),
              }
            : null;
        })
        .filter(Boolean),
    };
  }
  async members(c) {
    return this.rows.get(c.id).map((m) => ({ ...m }));
  }
  async save(c, member, changes) {
    const rows = this.rows.get(c.id);
    if (!staffCan(c, "memberships") || member?.id === c.memberId)
      throw Error("لا يمكن تغيير هذه العضوية.");
    if (
      rows.some(
        (m) =>
          m.id !== member?.id &&
          m.email.toLowerCase() === changes.email.toLowerCase(),
      )
    )
      throw Error("البريد مسجل ضمن الشركة.");
    if (member) {
      const row = rows.find((m) => m.id === member.id);
      if (!row || row.version !== member.version)
        throw Error("تغيّرت العضوية. حدّث القائمة.");
      Object.assign(row, changes, { version: row.version + 1 });
    } else rows.push({ ...changes, id: crypto.randomUUID(), version: 1 });
  }
}

class StaffService {
  async request(path, method = "GET", body, version) {
    const headers = { Accept: "application/json" };
    if (method !== "GET") {
      headers["Content-Type"] = "application/json";
      headers["X-Staff-Request"] = "1";
      if (this.csrf) headers["X-CSRF-Token"] = this.csrf;
      if (version != null) headers["If-Match"] = '"' + String(version) + '"';
    }
    const response = await fetch(
      new URL("api/staff/" + path, document.baseURI),
      {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      },
    );
    if (response.status === 401 && path === "session") return null;
    if (!response.ok)
      throw Object.assign(
        Error(
          {
            401: "انتهت الجلسة أو بيانات الدخول غير صحيحة.",
            403: "الحساب لا يملك هذه الصلاحية.",
            409: "تغيّرت العضوية أو البريد مستخدم. حدّث القائمة.",
            412: "تغيّرت العضوية. حدّث القائمة قبل الحفظ.",
          }[response.status] || "تعذّر إكمال الطلب لدى خدمة المستخدمين.",
        ),
        { status: response.status },
      );
    return response.status === 204 ? null : response.json();
  }
  async session() {
    const value = await this.request("session");
    this.csrf = value?.csrf;
    return value;
  }
  login(email, password) {
    return this.request("login", "POST", { email, password });
  }
  logout() {
    return this.request("logout", "POST", {});
  }
  members(c) {
    return this.request("companies/" + encodeURIComponent(c.id) + "/members");
  }
  save(c, member, changes) {
    const path = "companies/" + encodeURIComponent(c.id) + "/members";
    return this.request(
      member ? path + "/" + encodeURIComponent(member.id) : path,
      member ? "PATCH" : "POST",
      changes,
      member?.version,
    );
  }
}

const StaffConsole = {
  init() {
    if (seed.offline) return;
    this.preview = !document.querySelector(
      'meta[name="contract-staff-api"][content="enabled"]',
    );
    if(Cloud.enabled){this.preview=false;this.companyId=Cloud.company.id;}
    this.api = Cloud.enabled ? Cloud.staff() : this.preview ? new StaffPreview() : new StaffService();
    const shortcut = staffButton("", () => Workspace.open("staff"));
    shortcut.id = "staffShortcut";
    shortcut.title = "حسابي وصلاحياتي";
    shortcut.setAttribute("aria-label", shortcut.title);
    shortcut.innerHTML = Archive.icon("staff");
    $("settingsShortcut").before(shortcut);
    const tab = staffButton("المستخدمون والصلاحيات", () =>
      Workspace.tab("staff"),
    );
    tab.id = "tab-staff";
    tab.dataset.settingsTab = "staff";
    tab.setAttribute("role", "tab");
    tab.tabIndex = -1;
    tab.setAttribute("aria-controls", "staffSettings");
    $("settingsTabs").append(tab);
    this.panel = staffElement("section");
    this.panel.id = "staffSettings";
    this.panel.dataset.settingsPanel = "staff";
    this.panel.hidden = true;
    this.panel.setAttribute("role", "tabpanel");
    this.panel.setAttribute("aria-labelledby", tab.id);
    $("settingsContent").append(this.panel);
    this.notice = staffElement("p");
    this.notice.setAttribute("role", "status");
    this.notice.className = "staff-status";
    this.body = staffElement("div");
    this.panel.append(this.notice, this.body);
    this.ticket = 0;
  },
  async refresh(message = "") {
    const ticket = ++this.ticket;
    this.body.replaceChildren();
    this.notice.textContent = "جارٍ تحميل الحساب…";
    try {
      let session = await this.api.session();
      if (ticket !== this.ticket) return;
      if(Cloud.enabled){
        if(!session?.userId||session.userId!==Cloud.account?.userId){this.revoke();return;}
        session=Cloud.setAccount(session);
        if(ticket!==this.ticket)return;
      }
      if (session)
        session.companies = (
          session.active === false ? [] : session.companies
        ).filter(
          (c) => c.active !== false && Object.hasOwn(staffRoles, c.role),
        );
      this.session = session;
      if (!session) {
        this.notice.textContent = "";
        this.login();
        return;
      }
      const current = session.companies.find((c) => c.id === (Cloud.enabled?Cloud.company?.id:this.companyId)) ||
        session.companies[0];
      const cars = Cloud.formsReady && current?.role==="administrator" && current.id!==BranchBrands.cars &&
        session.companies.find(item=>item.id===BranchBrands.cars && item.role==="administrator");
      this.regionalDirectory = !!cars && this.regionalDirectory === true;
      const c = this.regionalDirectory ? cars : current;
      this.companyId = c?.id;
      const rows = staffCan(c, "memberships") ? await this.api.members(c) : [];
      if (ticket !== this.ticket) return;
      this.notice.textContent = message;
      this.render(c, rows);
    } catch (error) {
      if (ticket !== this.ticket) return;
      if (error.status === 401) {
        this.revoke();
        this.login();
        this.notice.textContent = error.message;
        return;
      }
      this.body.replaceChildren(
        staffButton("إعادة الاتصال", () => this.refresh()),
      );
      if (!this.preview && this.session) this.body.append(this.logoutButton());
      this.notice.textContent = error.message;
    }
  },
  canManage(company) {
    return staffCan(company,"memberships")&&(!Cloud.enabled||
      (Cloud.tokens && Cloud.account?.userId===company.memberId && (Cloud.company?.id===company.id || (this.regionalDirectory && company.id===BranchBrands.cars && this.companyId===company.id)) && Cloud.company.memberId===company.memberId &&
       staffCan(Cloud.company,"memberships")));
  },
  revoke() {
    this.ticket=(this.ticket||0)+1;
    this.session=null;
    this.directoryFilters=this.directoryScope=null;
    this.body?.replaceChildren();
    if(this.notice)this.notice.textContent="تغيّرت الصلاحيات. أعد فتح الإعدادات.";
    document.querySelectorAll("dialog.staff-dialog[open],dialog.review-dialog[open]").forEach(dialog=>dialog.close());
    document.querySelectorAll("details.branch-option.document-permissions").forEach(host=>{
      host.open=false;host.querySelector("form")?.remove();
    });
  },
  logoutButton() {
    return staffButton("تسجيل الخروج", async () => {
      try {
        await this.api.logout();
        this.session = null;
        await this.refresh();
      } catch (error) {
        this.notice.textContent = error.message;
      }
    });
  },
  login() {
    const form = staffElement("form");
    form.className = "staff-form";
    const email = staffElement("input"),
      pass = staffElement("input");
    email.type = "email";
    email.maxLength = 254;
    email.autocomplete = "username";
    pass.type = "password";
    pass.maxLength = 128;
    pass.autocomplete = "current-password";
    email.required = pass.required = true;
    const go = staffElement("button", "تسجيل الدخول");
    form.append(
      staffElement("h3", "حساب الموظف"),
      staffField("البريد الإلكتروني", email),
      staffField("كلمة المرور", pass),
      go,
    );
    form.onsubmit = async (e) => {
      e.preventDefault();
      go.disabled = true;
      try {
        await this.api.login(email.value.trim(), pass.value);
        await this.refresh();
      } catch (error) {
        this.notice.textContent = error.message;
      } finally {
        pass.value = "";
        go.disabled = false;
      }
    };
    this.body.replaceChildren(form);
  },
  render(c, rows) {
    const head = staffElement("section");
    head.className = "staff-head";
    head.append(staffElement("h3", this.session.name));
    if (this.preview) {
      const role = staffSelect(
        "معاينة الدور",
        Object.entries(staffRoles),
        this.api.role,
      );
      role.onchange = () => {
        this.api.role = role.value;
        this.refresh();
      };
      head.append(
        staffElement(
          "small",
          "معاينة ببيانات تجريبية. تُمسح تغييرات المعاينة عند إغلاق الصفحة.",
        ),
        staffField("معاينة الدور", role),
      );
    } else head.append(this.logoutButton());
    if(Cloud.enabled)head.append(staffButton("حسابي",()=>EmployeeAccount.open()));
    this.body.replaceChildren(head);
    if (!c) {
      head.append(staffElement("p", "لا توجد عضوية شركة نشطة لهذا الحساب."));
      return;
    }
    const company = staffSelect(
      "الشركة",
      this.session.companies.map((x) => [x.id, x.name]),
      c.id,
    );
    company.onchange = () => {
      if(Cloud.enabled)return Cloud.switchCompany(company.value);
      this.companyId = company.value;
      this.refresh();
    };
    head.append(
      ...(!c.sharedBrand?[staffField("الشركة",company)]:[]),
      staffElement(
        "p",
        staffRoles[c.role] +
          " · " +
          (c.role === "administrator"
            ? "كل فروع الشركة"
            : c.branches
                .filter((b) => c.branchIds.includes(b.id))
                .map((b) => b.name)
                .join("، ") || "لم يُسند فرع"),
      ),
    );
    const assigned=c.branches.filter(b=>Cloud.formsReady||staffCan(c,"archive",b.id));
    if (assigned.length) {
      const branch = staffSelect(
        "صلاحياتي في الفرع",
        assigned.map((b) => [b.id, b.name]),
      );
      const rights = staffElement("p");
      rights.setAttribute("aria-live", "polite");
      branch.onchange = () => {
        if(Cloud.formsReady){
          const selected=assigned.find(item=>item.id===branch.value);
          const available=SheetLibrary.sources().filter(([key])=>{
            const id=key.split(":")[1],template=ContractTemplates.find(id);
            const data=key.startsWith("book:")?{standaloneBook:id}:{contractType:template?.baseType||id,templateId:template?.id};
            return Cloud.canCreateDocument({...data,companyId:c.id,numberBranch:selected.name});
          });
          rights.textContent=[Cloud.canBrowseArchive(c.id,selected.name)?"الأرشيف متاح":"الأرشيف محجوب",
            available.length?available.map(([,name])=>name).join("، "):"لا توجد نماذج متاحة للإنشاء"].join(" · ");
          return;
        }
        rights.textContent=Object.entries(staffRights).filter(([key])=>staffCan(c,key,branch.value)).map(([,right])=>right.label).join(" · ");
      };
      branch.onchange();
      const access = staffElement("details");
      access.className="staff-access";
      access.append(staffElement("summary","صلاحياتي حسب الفرع"),staffField("صلاحياتي في الفرع", branch), rights);
      head.append(access);
    }
    if (staffCan(c,"memberships")){
      this.directory(c,rows);
      if(Cloud.enabled&&!this.regionalDirectory)this.approvals(c);
      if(Cloud.formsReady&&c.sharedBrand){
        const details=staffElement("details");
        details.className="staff-personal";
        details.append(staffElement("summary","حسابي وصلاحياتي"),head);
        this.body.append(details);
      }
    }
    if(Cloud.formsReady)return;
    const details = staffElement("details");
    details.open = c.role !== "administrator";
    details.append(staffElement("summary", "صلاحيات الأدوار"));
    const table = staffElement("table");
    const h = table.createTHead().insertRow();
    for (const name of ["الصلاحية", ...Object.values(staffRoles)])
      h.append(staffElement("th", name));
    const body = table.createTBody();
    for (const { label, scope } of Object.values(staffRights)) {
      const tr = body.insertRow();
      for (const text of [
        label,
        scope === "company" ? "متاح" : "كل فروع الشركة",
        scope === "assigned"
          ? "الفروع المسندة"
          : scope === "managed"
            ? "الفروع التي يديرها"
            : "—",
        scope === "assigned" ? "الفروع المسندة" : "—",
      ])
        tr.insertCell().textContent = text;
    }
    details.append(table);
    this.body.append(details);
  },
  async approvals(c){
    const section=staffElement("section"),list=staffElement("ul");section.className="staff-directory";
    const title=staffElement("h3","طلبات الحسابات والتصاميم");
    section.append(title,list);this.body.append(section);
    try{
      const [rows,accounts]=await Promise.all([Cloud.call("pending",{company:c.id}),Cloud.call("account_pending",{company:c.id})]);
      if(!section.isConnected||!this.canManage(c))return;
      const count=rows.length+(accounts?.length||0);
      if(count){
        title.textContent+=" ("+count+")";
        this.body.insertBefore(section,this.body.querySelector(".staff-members"));
      }
      for(const q of accounts||[]){
        const row=staffElement("li");
        row.append(staffElement("b",EmployeeAccount.title(q)),staffElement("span",q.name+" · "+q.username+(q.handle?" ← "+q.handle:"")),
          staffButton("مراجعة الطلب",()=>EmployeeAccount.review(q,()=>this.refresh())));
        list.append(row);
      }
      for(const q of rows){
        const row=staffElement("li"),info=staffElement("div");
        const identity=[q.name,q.subject,q.phone].filter(Boolean).join(" · ");
        const requested=staffRequestInfo(q);
        info.append(staffElement("span",identity+(q.kind==="design"?" · "+q.pages+" صفحة":"")));
        if(requested)info.append(staffElement("span",requested));
        row.append(staffElement("b",q.kind==="access"?"طلب حساب":"تعديل تصميم"),info);
        let decisionSaved=false;
        const decision=async action=>{
          await Cloud.call(action,{company:c.id,requestId:q.id});
          decisionSaved=true;
        };
        if(q.kind==="design")row.append(staffButton("تنزيل التصميم للمراجعة",async event=>{
          const button=event.currentTarget;
          if(button.disabled||!this.canManage(c))return;
          button.disabled=true;
          try{
            const design=await Cloud.call("inspect",{company:c.id,requestId:q.id});
            if(section.isConnected&&this.canManage(c))download("design.json",JSON.stringify(design,null,2),"application/json");
          }catch(error){if(section.isConnected)this.notice.textContent=error.message;}
          finally{button.disabled=false;}
        }));
        row.append(staffButton("مراجعة الطلب",()=>ReviewDialog.open({
          title:q.kind==="access"?"مراجعة طلب الحساب":"مراجعة التصميم",subject:[identity,requested].filter(Boolean).join("\n"),
          choices:[q.kind==="access"
            ? {name:"الموافقة على الطلب",confirm:"تحديد الصلاحيات وكلمة المرور",apply:()=>this.edit(c,null,q)}
            : {name:"اعتماد التصميم",apply:()=>decision("approve_design")},
            {name:"رفض الطلب",confirm:"تأكيد الرفض",apply:()=>decision("reject")}],
          after:()=>decisionSaved&&this.body.isConnected&&this.refresh()
        })));
        list.append(row);
      }
      if(!rows.length&&!accounts?.length)list.append(staffElement("li","لا توجد طلبات بانتظار الموافقة."));
    }catch(error){list.textContent=error.message;}
  },
  directory(c, rows) {
    const {el,icon}=DeskControls;
    const section=el("section","staff-directory staff-members"),heading=el("header");
    section.setAttribute("aria-label","دليل الموظفين");
    const add=staffButton("إضافة مستخدم",()=>this.edit(c));
    add.className="primary";add.prepend(icon("plus"));
    if(!this.regionalDirectory)heading.append(add);
    if(Cloud.formsReady && Cloud.company?.role==="administrator" && Cloud.company.id!==BranchBrands.cars &&
       this.session.companies.some(item=>item.id===BranchBrands.cars && item.role==="administrator")){
      const switchDirectory=staffButton(this.regionalDirectory?"العودة إلى الدليل الرئيسي":"دليل لؤلؤة البخيت لتجارة السيارات",()=>{
        this.regionalDirectory=!this.regionalDirectory;
        this.refresh();
      });
      heading.append(switchDirectory);
      if(this.regionalDirectory)heading.append(staffElement("strong","لؤلؤة البخيت لتجارة السيارات"));
    }
    const manages=Cloud.formsReady&&c.role==="administrator";
    if(manages){
      const policies=staffButton("صلاحيات الفروع",()=>this.editDocumentPermissions(c));
      policies.prepend(icon("shield"));heading.append(policies);
    }
    const scopeKey=JSON.stringify([c.id,c.memberId]);
    if(this.directoryScope!==scopeKey){this.directoryScope=scopeKey;this.directoryFilters={order:"name",desc:false};}
    const state=this.directoryFilters;
    const bar=el("div","staff-filters"),searchBox=el("div","staff-find"),filters=el("div","staff-choices");
    const query=staffElement("input");query.type="search";query.maxLength=120;query.value=state.query||"";
    query.placeholder="بحث بالاسم أو الهاتف";query.setAttribute("aria-label","بحث بالاسم أو الحساب أو الهاتف");
    searchBox.append(icon("search"),query);
    const toggle=staffButton("",()=>{
      state.expanded=!state.expanded;
      toggle.setAttribute("aria-expanded",String(state.expanded));
    });
    toggle.className="staff-filter-toggle";toggle.title="تصفية الموظفين";
    toggle.setAttribute("aria-label",toggle.title);toggle.setAttribute("aria-expanded",String(!!state.expanded));
    toggle.setAttribute("aria-controls","staffFilters");filters.id="staffFilters";
    const filterCount=el("span");toggle.append(icon("sliders"),filterCount);
    const role=staffSelect("تصفية الدور",[["","كل الأدوار"],...Object.entries(staffRoles)],state.role);
    const department=staffSelect("تصفية القسم",[["","كل الأقسام"],...Object.entries(staffDepartments)],state.department);
    const branch=staffSelect("تصفية الفرع",[["","كل الفروع"],...c.branches.map(b=>[b.id,b.name])],state.branch);
    const status=staffSelect("حالة العضوية",[["","كل الحالات"],["active","نشط"],["inactive","موقوف"]],state.status);
    const reset=staffButton("",()=>{for(const field of [query,role,department,branch,status])field.value="";draw();query.focus();});
    reset.className="staff-reset";reset.title="مسح التصفية";reset.setAttribute("aria-label",reset.title);
    reset.append(icon("x"),el("span","","مسح التصفية"));
    filters.append(role,department,branch,status);
    bar.append(searchBox,toggle,filters);
    const meta=el("div","staff-meta"),count=el("output");
    count.setAttribute("aria-live","polite");
    const selected=new Set();
    let scheduling=false;
    const rotation=Cloud.enabled&&Cloud.account?.passwordRotation&&manages;
    const bulk=el("div","staff-bulk"),clear=staffButton("",()=>{selected.clear();draw();});
    clear.title="إلغاء التحديد";clear.setAttribute("aria-label",clear.title);clear.append(icon("x"));
    const schedule=staffButton("طلب تغيير كلمة المرور",async()=>{
      if(scheduling||!selected.size||!this.canManage(c))return;
      const targets=[...selected];
      const names=rows.filter(m=>selected.has(m.id)).map(m=>m.name);
      scheduling=true;syncSelection();
      try{
        const confirm=await Feedback.ask("عند منتصف الليل بتوقيت بغداد تنتهي جلسات الحسابات المحددة ويُطلب منها تغيير كلمة المرور.\n"+
          "عدد الحسابات "+targets.length+"\n"+names.slice(0,6).join("، ")+(names.length>6?"…":""));
        if(!confirm||!section.isConnected||!this.canManage(c)||selected.size!==targets.length||!targets.every(id=>selected.has(id)))return;
        const result=await Cloud.call("schedule_passwords",{company:c.id,targets});
        if(!section.isConnected)return;
        selected.clear();draw();
        this.notice.textContent="تم تأكيد طلب تغيير كلمة المرور للحسابات المحددة ("+result.count+").";
      }catch(error){if(section.isConnected)this.notice.textContent=error.message;}
      finally{scheduling=false;syncSelection();}
    });
    schedule.setAttribute("aria-label","طلب تغيير كلمة المرور");
    schedule.replaceChildren(icon("lock"),el("span","","تغيير كلمة المرور"));schedule.className="staff-schedule";
    const selectedCount=el("output");selectedCount.setAttribute("aria-label","عدد الحسابات المحددة");
    const syncSelection=()=>{
      schedule.disabled=scheduling||!selected.size;clear.disabled=scheduling;
      clear.hidden=!selected.size;
      bulk.classList.toggle("has-selection",selected.size>0);
      selectedCount.textContent=selected.size?String(selected.size):"";
      section.querySelectorAll(".staff-selectable input").forEach(box=>box.disabled=scheduling);
    };
    bulk.append(selectedCount,schedule,clear);
    const table=el("table","staff-table"),thead=table.createTHead().insertRow(),tbody=table.createTBody();
    table.setAttribute("aria-label","دليل الموظفين");
    const columns={name:"الموظف",role:"الدور والقسم",branch:"الفرع",status:"الحالة"};
    const headers=new Map(),collator=new Intl.Collator("ar",{numeric:true,sensitivity:"base"});
    const sortBy=key=>{state.desc=state.order===key&&!state.desc;state.order=key;draw();};
    const mobileSort=el("div","staff-sort");
    const order=staffSelect("ترتيب الموظفين",Object.entries(columns),state.order);
    const direction=staffButton("",()=>sortBy(state.order));
    order.onchange=()=>sortBy(order.value);
    mobileSort.append(order,direction);
    meta.append(count,reset,mobileSort);
    for(const [key,title] of Object.entries(columns)){
      const th=staffElement("th"),sort=staffButton(title,()=>sortBy(key));
      sort.setAttribute("aria-label",title);th.scope="col";th.append(sort);thead.append(th);headers.set(key,th);
    }
    const actions=staffElement("th","الإجراء");actions.scope="col";thead.append(actions);
    const entries=rows.map(member=>{
      const duties=Cloud.duties(member),admin=member.role==="administrator";
      const assigned=c.branches.filter(b=>admin||member.branchIds.includes(b.id));
      const all=admin||duties[0]==="agent";
      const branch=all?"كل الفروع":assigned.map(b=>b.name).join("، ")||"غير مسند";
      const dept=admin?"":duties.map(key=>staffDepartments[key]).filter(Boolean).join("، ");
      const role=staffRoles[member.role]||"موظف";
      const account=member.username||member.email||"";
      let writing="";
      if(Cloud.formsReady&&member.active&&(admin||duties.some(d=>["contracts","sales","management"].includes(d)))){
        const user={...member,branches:assigned};
        const preferred=SalesForms.defaultFormBranch(user);
        const allowed=Cloud.writingBranches(user);
        if(!preferred)writing="لا توجد فروع للكتابة";
        else if(admin||assigned.length>1)writing="الكتابة في "+preferred.name+(allowed.length>1?" و"+(allowed.length-1)+" أخرى":"");
      }
      const mobile=/^(?:00964|\+?964|0)?(7\d{9})$/.exec(searchKey(member.phone).replace(/[-()]/g,""));
      const phoneAliases=mobile?["0"+mobile[1],"+964"+mobile[1],"00964"+mobile[1]]:[];
      return {member,account,name:member.name,role,dept,branch,writing,all,duties,status:member.active?"نشط":"موقوف",
        search:searchKey([member.name,account,member.phone,...phoneAliases,role,dept,branch].join("\u001f"))};
    });
    const draw=()=>{
      Object.assign(state,{query:query.value,role:role.value,department:department.value,branch:branch.value,status:status.value});
      for(const [key,th] of headers)
        th.setAttribute("aria-sort",key!==state.order?"none":state.desc?"descending":"ascending");
      order.value=state.order;
      direction.title=state.desc?"ترتيب تنازلي، اضغط للترتيب التصاعدي":"ترتيب تصاعدي، اضغط للترتيب التنازلي";
      direction.setAttribute("aria-label",direction.title);
      direction.replaceChildren(icon(state.desc?"down":"up"));
      const search=searchKey(state.query),n=[state.role,state.department,state.branch,state.status].filter(Boolean).length;
      reset.hidden=!(search||n);filterCount.textContent=n?String(n):"";
      const visible=entries.filter(({member:m,search:text,all,duties})=>
        (!state.role||m.role===state.role)&&(!state.department||m.role!=="administrator"&&duties.includes(state.department))&&
        (!state.status||(state.status==="active")===m.active)&&(!state.branch||all||m.branchIds.includes(state.branch))&&
        text.includes(search));
      visible.sort((a,b)=>(state.desc?-1:1)*collator.compare(a[state.order],b[state.order])||collator.compare(a.name,b.name)||collator.compare(a.account,b.account));
      const targets=new Set(visible.filter(item=>item.member.active).map(item=>item.member.id));
      for(const id of selected)if(!targets.has(id))selected.delete(id);
      count.textContent=visible.length===entries.length?"الموظفون ("+entries.length+")":"النتائج "+visible.length+" من "+entries.length;
      tbody.replaceChildren();
      for(const item of visible){
        const m=item.member,row=tbody.insertRow(),identity=el("div","staff-identity");
        const info=el("div","staff-person"),contact=el("div","staff-contact");
        const account=el("bdi","staff-handle",item.account);account.dir="ltr";
        contact.append(account);
        if(m.phone){
          const phone=el("bdi","staff-phone",m.phone);phone.dir="ltr";
          phone.prepend(icon("phone"));contact.append(phone);
        }
        info.append(staffElement("strong",m.name),contact);
        if(rotation&&m.active){
          const box=staffElement("input");box.type="checkbox";box.checked=selected.has(m.id);
          box.setAttribute("aria-label","تحديد "+m.name+" لتغيير كلمة المرور");
          box.onchange=()=>{if(box.checked)selected.add(m.id);else selected.delete(m.id);syncSelection();};
          const check=el("label","staff-selectable");check.title=box.getAttribute("aria-label");check.append(box);identity.append(check);
        }
        identity.append(info);
        row.insertCell().append(identity);
        const roleCell=row.insertCell(),branchCell=row.insertCell();
        roleCell.className="staff-role";branchCell.className="staff-branch";
        roleCell.append(el("span","staff-title",item.role));
        if(item.dept)roleCell.append(el("span","staff-duties",item.dept));
        const locations=el("div","staff-locations");locations.append(icon("pin"),el("span","",item.branch));branchCell.append(locations);
        if(item.writing)branchCell.append(el("small","",item.writing));
        const badge=el("span","staff-state",item.status);badge.dataset.active=String(m.active);
        const statusCell=row.insertCell();statusCell.className="staff-status-cell";statusCell.append(badge);
        const cell=row.insertCell(),actions=el("div","staff-actions");cell.className="staff-action-cell";cell.append(actions);
        const action=(label,symbol,run)=>{
          const button=staffButton("",run);
          button.title=label+" "+m.name;
          button.setAttribute("aria-label",label==="تعديل"?label:"صلاحيات "+m.name);
          button.append(icon(symbol),el("span","",label));actions.append(button);
        };
        if(m.id!==c.memberId||manages)action("تعديل","edit",()=>this.edit(c,m));
        if(manages)action("الصلاحيات","shield",()=>this.editDocumentPermissions(c,m));
      }
      if(!visible.length){const empty=tbody.insertRow().insertCell();empty.colSpan=5;empty.textContent="لا توجد نتائج مطابقة.";empty.className="staff-empty";}
      syncSelection();
    };
    query.oninput=role.onchange=department.onchange=branch.onchange=status.onchange=draw;
    const scroll=el("div","staff-table-scroll");scroll.append(table);
    section.append(heading,bar,meta,scroll);
    if(rotation)section.append(bulk);
    this.body.append(section);
    draw();
  },
  editDocumentPermissions(c, member, host=null) {
    if(!Cloud.formsReady||!this.canManage(c))return;
    const branches=c.branches.filter(b=>!member||member.branchIds.includes(b.id)||member.branchRoles?.[b.id]);
    const restricted=member&&member.role!=="branch_manager"&&!["contracts","management"].includes(member.department||"contracts");
    const reason=member?.role==="administrator"?"يمتلك مدير النظام صلاحيات الإدارة لجميع الفروع.":
      member&&!member.active?"الحساب موقوف. فعّل الحساب لتعديل صلاحياته.":
      restricted?"صلاحيات هذا القسم لا تشمل إصدار الكتب والعقود. يمكنك تغيير القسم من تعديل المستخدم.":
      !branches.length?"يلزم إسناد فرع نشط إلى الموظف أولاً.":"";
    if(reason){
      if(host){host.append(staffElement("p",reason));return;}
      const info=staffElement("dialog");info.className="app-ui staff-dialog";
      info.append(staffElement("h3","صلاحيات "+member.name),staffElement("p",reason),staffButton("رجوع",()=>info.close()));
      info.onclose=()=>info.remove();document.body.append(info);info.showModal();return;
    }
    const dialog=staffElement("dialog"),form=staffElement("form"),options=staffElement("div"),state=staffElement("output");
    const title=member?"صلاحيات "+member.name:"الصلاحيات الافتراضية للفروع";
    dialog.className="app-ui staff-dialog document-permissions";dialog.setAttribute("aria-label",title);
    options.className="document-permission-options";state.setAttribute("role","status");
    const preferred=member&&SalesForms.defaultFormBranch({...member,branches});
    const branch=staffSelect("الفرع",branches.map(b=>[b.id,b.name]),preferred?.id||branches[0].id);
    const footer=staffElement("footer"),save=staffElement("button","حفظ"),close=staffButton("رجوع",()=>{if(host)host.open=false;else dialog.close();});
    save.className="primary";
    footer.append(save,close);
    form.append(staffElement("h3",title),staffField("الفرع",branch),state,options,footer);
    if(host){
      host.classList.add("document-permissions");
      form.firstElementChild.remove();host.append(form);
    }else{
      dialog.append(form);document.body.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();
    }
    const args={company:c.id,...(member?{employee:member.id}:{})};
    let shown,entry,controls,selection,brandOptions;
    const active=()=>form.isConnected&&branch.value===shown&&this.canManage(c);
    const edits=()=>Object.fromEntries([...controls].filter(([,control])=>control.value!=="")
      .map(([key, control])=>[key,control.value==="allow"]));
    const changed=()=>entry&&(selection?.change()||brandOptions.some(input=>input.checked!==input.defaultChecked)||[...controls].some(([key,control])=>
      control.value!==(entry.rules[key]===true?"allow":entry.rules[key]===false?"deny":"")));
    const update=()=>{
      const changes=edits(),profile=member?{defaults:entry.defaults,overrides:changes}:{defaults:changes};
      for(const [key,control] of controls){
        const {base,category=""}=control.dataset;
        const allowed=key==="bankAll"?
          (profile.overrides?.bankAll??profile.defaults?.bankAll??(member?.department==="management"||branch.selectedOptions[0]?.text==="الدورة")):
          Cloud.ruleAllowed(profile,[key,base,category]);
        if(control.type==="checkbox")control.checked=allowed;
        control.classList.toggle("is-allowed",allowed);
        control.nextElementSibling.textContent=allowed?"متاح":"محجوب";
      }
      selection?.refresh();
      const missing=brandOptions.length&&!brandOptions.some(input=>input.checked);
      const warning="اختر شركة واحدة على الأقل للفرع.";
      if(missing)state.textContent=warning;
      else if(state.textContent===warning)state.textContent="";
      save.disabled=!!missing||!changed();
      if(!save.disabled&&state.textContent==="حُفظت الصلاحيات.")state.textContent="";
    };
    const row=(parent,key,label,category,base)=>{
      const line=staffElement("label"),status=staffElement("small");
      line.className="document-permission-row";
      const value=entry.rules[key],initial=value===true?"allow":value===false?"deny":"";
      const control=host&&category?staffElement("input"):
        staffSelect(label,[["",member?"حسب الفرع":"افتراضي"],["allow","سماح"],["deny","منع"]],initial);
      if(host&&category){
        control.type="checkbox";control.value=initial;control.setAttribute("aria-label",label);
        line.classList.add("permission-toggle");
      }
      control.dataset.category=category||"";control.dataset.base=base||"";
      controls.set(key,control);
      control.onchange=()=>{
        if(control.type==="checkbox"){
          const inherited=Cloud.ruleAllowed({defaults:edits()},[base,category]);
          control.value=control.checked===inherited?"":control.checked?"allow":"deny";
        }
        update();
      };
      line.append(staffElement("span",label),control,status);parent.append(line);
    };
    const draw=()=>{
      controls=new Map();
      brandOptions=[];
      options.replaceChildren();
      row(options,"archive","عرض الأرشيف");
      if(!member){
        row(options,"forms","كتابة الفورمات ونشرها");
        row(options,"agencies","أرشيف الوكالات وطلباتها");
        const name=branches.find(b=>b.id===shown).name;
        const group=staffElement("details");
        group.open=true;
        group.append(staffElement("summary","شركات الفرع"),
          staffElement("p","تُثبّت الشركة الوحيدة. عند إتاحة شركتين يعمل الاختيار حسب اللوحة والموديل، وعند إتاحة ثلاث شركات يكون الاختيار يدوياً."));
        const eligible=Cloud.brands.filter(b=>BranchBrands.eligible(b.id,name));
        for(const company of eligible){
          const label=BranchBrands.choice(company,eligible);
          const line=staffElement("label"),input=staffElement("input"),status=staffElement("small");
          line.className="document-permission-row permission-toggle";
          input.type="checkbox";input.value=company.id;input.setAttribute("aria-label",label);
          input.defaultChecked=BranchBrands.allows(entry.rules,company.id,name);
          const paint=()=>{status.textContent=input.checked?"متاح":"محجوب";input.classList.toggle("is-allowed",input.checked);};
          input.onchange=()=>{paint();update();};
          paint();brandOptions.push(input);
          line.append(staffElement("span",label),input,status);group.append(line);
        }
        if(brandOptions.length)options.append(group);
      }
      row(options,"bankAll","عرض معاملات المصارف لجميع الفروع");
      selection=member&&entry.writing?employeeTemplateSelection(options,entry,update):null;
      const catalog=SheetLibrary.sources();
      for(const [type,label] of [["contracts","إنشاء العقود"],["books","إصدار الكتب"]]){
        const group=staffElement("details"),summary=staffElement("summary",label),prefix=type==="books"?"book:":"contract:";
        group.open=!!host||type==="contracts";group.append(summary);options.append(group);
        if(!selection)row(group,type,"القاعدة العامة");
        for(const [key,name] of catalog.filter(([key])=>key.startsWith(prefix))){
          if(type==="books"&&!BranchBrands.canUseBook(branches.find(b=>b.id===shown)?.name,key.slice(5)))continue;
          const template=prefix==="contract:"&&ContractTemplates.find(key.slice(9));
          const base=template?"contract:"+template.baseType:undefined;
          if(selection)selection.add(group,key,name,type,base);
          else row(group,key,name,type,base);
        }
      }
      update();
    };
    const load=async()=>{
      shown=branch.value;entry=null;branch.disabled=save.disabled=true;
      options.replaceChildren();state.textContent="جارٍ تحميل الصلاحيات";
      try{
        const [result]=await Promise.all([Cloud.call("document_permissions_get",{...args,branch:shown}),SharedDefaults.ready()]);
        if(!active())return;
        entry=result;state.textContent="";draw();
      }catch(error){if(active())state.textContent=error.message;}
      finally{branch.disabled=false;}
    };
    branch.onchange=async()=>{
      if(changed()&&!await Feedback.ask("الانتقال إلى فرع آخر دون حفظ التعديلات؟","انتقال")){
        branch.value=shown;
        return;
      }
      await load();
    };
    form.onsubmit=async event=>{
      event.preventDefault();
      if(!entry||!active()||save.disabled)return;
      branch.disabled=save.disabled=options.inert=close.disabled=true;
      state.textContent="جارٍ حفظ الصلاحيات";
      try{
        const rules={...entry.rules,...edits()};
        if(brandOptions.some(input=>input.checked!==input.defaultChecked))
          for(const input of brandOptions)rules["brand:"+input.value]=input.checked;
        for(const [key,control] of controls)if(!control.value)delete rules[key];
        const writing=selection?.change();
        entry=await Cloud.call("document_permissions_save",{...args,branch:shown,version:entry.version,rules,...(writing?{writing}:{})});
        if(!active())return;
        if(!member){
          const name=branches.find(b=>b.id===shown).name;
          for(const brand of Cloud.brands){
            const access=brand.documentAccess?.[name];
            if(access)access.defaults=entry.defaults;
          }
        }
        state.textContent="حُفظت الصلاحيات.";draw();
      }catch(error){state.textContent=error.status===409?"تغيّرت الصلاحيات. أعد فتح القائمة لعرض النسخة الحالية.":error.message;update();}
      finally{branch.disabled=options.inert=close.disabled=false;}
    };
    dialog.oncancel=event=>{if(close.disabled)event.preventDefault();};
    load();
  },
  edit(c, member, request) {
    const self=!!member&&member.id===c.memberId;
    if (!this.canManage(c) || self&&!(Cloud.formsReady&&c.role==="administrator"))return;
    const dialog = staffElement("dialog"),
      form = staffElement("form");
    dialog.className = "app-ui staff-dialog";
    form.className = "staff-form";
    const name = staffElement("input"),
      email = staffElement("input");
    name.required = email.required = true;
    name.maxLength = 120;
    email.type = "email";
    email.maxLength = 254;
    email.dir = "ltr";
    name.value = member?.name || request?.name || "";
    email.value = member?.email || request?.subject || "";
    const phone=staffElement("input");phone.type="tel";phone.autocomplete="off";phone.dir="ltr";phone.name="phone";
    phone.maxLength=24;phone.value=member?.phone||request?.phone||"";
    const phoneField=staffField("رقم الهاتف (اختياري)",phone);
    const pass=staffElement("input");
    if(Cloud.enabled){email.type="text";email.maxLength=40;email.readOnly=!!request||self;
      pass.type="password";pass.autocomplete="new-password";pass.minLength=8;pass.maxLength=128;pass.required=!member;}
    const role = staffSelect(
      "الدور",
      Object.entries(staffRoles),
      member?.role || "employee",
    );
    const duties=staffDepartmentPicker(role,member,request);
    const requested=staffRequestInfo(request);
    const nameCaption=staffField("الاسم",name);
    const updateNameCaption=()=>{
      const full=duties.values().includes("sales")||["administrator","branch_manager"].includes(role.value);
      const label=nameCaption.firstChild;label.textContent=full?"الاسم الثنائي":"الاسم";
      name.placeholder=full?"الاسم الأول واسم الأب أو العائلة":"";
    };
    role.addEventListener("change",updateNameCaption);duties.area.addEventListener("change",updateNameCaption);updateNameCaption();
    const scopes=staffElement("fieldset");scopes.append(staffElement("legend","الشركات المخوّلة"));
    const choices=(this.session.companies||[]).filter(x=>x.role==="administrator").map(x=>{
      const input=staffElement("input");input.type="checkbox";input.value=x.id;
      input.checked=x.id===c.id || !!member?.companies?.includes(x.id);
      scopes.append(staffField(x.name,input));return input;
    });
    const scopeState=()=>{for(const input of choices){input.disabled=input.value===c.id||role.value!=="employee";if(input.disabled)input.checked=true;}};
    role.addEventListener("change",scopeState);scopeState();
    const status = staffSelect(
      "حالة العضوية",
      [
        ["active", "نشط"],
        ["inactive", "موقوف"],
      ],
      member?.active === false ? "inactive" : "active",
    );
    const branches = staffElement("fieldset");
    branches.append(staffElement("legend", "الفروع المسندة"));
    const defaultBranchTitle = "الفرع الافتراضي للكتابة";
    const defaultBranch = staffSelect(defaultBranchTitle, []);
    const defaultBranchField = staffField(defaultBranchTitle, defaultBranch);
    defaultBranchField.append(staffElement("small","للعقود والكتب والفورمات الجديدة فقط. لا يغيّر صلاحيات الفروع أو عرض الأرشيف."));
    const writing = staffElement("fieldset"),hint=staffElement("small");
    writing.className="staff-writing";
    writing.append(staffElement("legend","صلاحية الكتابة"),hint);
    let preferredId=member?.defaultFormBranch||"";
    const assignments = c.branches.map((b) => {
      const input = staffElement("input");
      input.type = "checkbox";
      input.value = b.id;
      input.checked = !!member?.branchIds.includes(b.id);
      const label = staffElement("label");
      label.append(input, document.createTextNode(b.name));
      const branchRole = staffSelect(
        "صلاحية فرع " + b.name,
        [
          ["branch_manager", "مدير فرع"],
          ["employee", "موظف"],
        ],
        member?.branchRoles?.[b.id] || "branch_manager",
      );
      const group = staffElement("div");
      group.append(label, branchRole);
      branches.append(group);
      const write=staffElement("input"),writeLabel=staffElement("label");
      write.type="checkbox";
      write.value=b.id;
      write.checked=input.checked&&(member.writingBranchIds==null||member.writingBranchIds.includes(b.id));
      write.setAttribute("aria-label","السماح بالكتابة في "+b.name);
      writeLabel.append(write,b.name);
      writing.append(writeLabel);
      const update = () => {
        branchRole.hidden = !input.checked || role.value !== "branch_manager";
        writeLabel.hidden = write.disabled = !input.checked;
      };
      input.onchange = () => {
        // Grant the first membership for a new writer. Additional memberships
        // are independent of writing privileges until explicitly selected.
        write.checked=input.checked&&!assignments.some(a=>a.input.checked&&a.write.checked);
        update();
      };
      return { input, branchRole, write, update, branch: b };
    });
    function refreshDefaultBranch() {
      const admin = role.value === "administrator";
      const writer=duties.values().some(d=>["sales","contracts"].includes(d));
      writing.hidden=admin||!Cloud.formsReady||!writer;
      const assigned=admin?assignments:assignments.filter(a=>a.input.checked&&(writing.hidden||a.write.checked));
      hint.textContent=assignments.some(a=>a.input.checked)
        ?"اختر فرعاً أو أكثر للعقود والكتب والفورمات. لا يتغيّر عرض الأرشيف."
        :"اختر الفروع المسندة أولاً.";
      defaultBranchField.hidden = !admin && writing.hidden && role.value!=="branch_manager";
      defaultBranch.disabled = defaultBranchField.hidden || !assigned.length;
      defaultBranch.replaceChildren();
      const branches=assigned.map(a=>a.branch);
      const branchRoles=Object.fromEntries(assigned.map(a=>[a.branch.id,role.value==="branch_manager"?a.branchRole.value:"employee"]));
      const auto=SalesForms.defaultFormBranch({role:role.value,branches,branchRoles});
      if(!admin)defaultBranch.add(new Option(auto?"تلقائي · "+auto.name:"اختر فرعاً للكتابة",""));
      for (const {branch} of assigned) defaultBranch.add(new Option(branch.name, branch.id));
      if(!branches.some(b=>b.id===preferredId))preferredId="";
      defaultBranch.value=preferredId||(admin&&auto?auto.id:"");
    }
    defaultBranch.onchange=()=>{preferredId=defaultBranch.value;};
    branches.addEventListener("change",refreshDefaultBranch);
    writing.addEventListener("change",refreshDefaultBranch);
    role.onchange = () => {
      branches.hidden = role.value === "administrator" || duties.values()[0]==="agent";
      assignments.forEach((a) => a.update());
      refreshDefaultBranch();
    };
    duties.area.addEventListener("change",role.onchange);
    role.onchange();
    const msg = staffElement("p");
    msg.setAttribute("role", "alert");
    const save = staffElement("button", request?"اعتماد وإنشاء الحساب":"حفظ"),
      cancel = staffButton("إلغاء", () => dialog.close());
    save.type="submit";save.className="primary";
    const actions = staffElement("div");
    actions.className = "row-buttons";
    actions.append(save, cancel);
    const pair=(first,second)=>{
      const group=staffElement("div");group.className="staff-pair";group.append(first,second);return group;
    };
    form.append(
      staffElement(
        "h3",
        (member ? "تعديل عضوية" : request?"اعتماد طلب حساب":"إضافة مستخدم") + " · " + c.name,
      ),
      ...(requested?[staffElement("p",requested)]:[]),
      pair(nameCaption,staffField(Cloud.enabled ? "اسم المستخدم" : "البريد الإلكتروني", email)),
      ...(Cloud.enabled ? [pair(phoneField,staffField(member?"كلمة مرور جديدة (اختياري)":"كلمة المرور",pass))] : []),
      ...(request?[staffElement("small","اختر كلمة مرور من ٨ رموز على الأقل وسلّمها للموظف مباشرة بعد الاعتماد. لا تُرسل إليه تلقائياً.")]:[]),
      pair(staffField("الدور", role),staffField("حالة العضوية", status)),
      ...(Cloud.formsReady ? [duties.area,...(c.sharedBrand?[]:[scopes])] : []),
      branches,
      writing,
      defaultBranchField,
      msg,
      actions,
    );
    const identityChanged=()=>phone.value.trim()!==phone.defaultValue.trim()||name.value.trim()!==name.defaultValue.trim()||email.value.trim()!==email.defaultValue.trim();
    if(self){
      name.defaultValue=name.value;email.defaultValue=email.value;phone.defaultValue=phone.value;
      pass.minLength=1;pass.autocomplete="current-password";
      const confirm=staffField("كلمة المرور الحالية",pass);
      const syncPassword=()=>{pass.required=identityChanged();confirm.hidden=!pass.required;pass.disabled=confirm.hidden;};
      phone.addEventListener("input",syncPassword);name.addEventListener("input",syncPassword);email.addEventListener("input",syncPassword);syncPassword();
      const loginHint=staffElement("small","لتغيير اسم المستخدم أو كلمة المرور، افتح «حسابي» من صورة الحساب.");
      form.replaceChildren(staffElement("h3","تعديل بيانات حسابي"),nameCaption,staffField("اسم المستخدم",email),loginHint,phoneField,defaultBranchField,confirm,msg,actions);
    }
    form.onsubmit = async (e) => {
      e.preventDefault();
      if(save.disabled||!dialog.open||!this.canManage(c))return;
      const selected = branches.hidden
        ? []
        : assignments.filter((a) => a.input.checked);
      const branchIds = selected.map((a) => a.input.value);
      const writingBranchIds=selected.filter(a=>a.write.checked).map(a=>a.branch.id);
      const branchRoles = Object.fromEntries(
        selected.map((a) => [
          a.input.value,
          role.value === "employee" ? "employee" : a.branchRole.value,
        ]),
      );
      const branchOnly=self&&!identityChanged();
      const departments=Cloud.formsReady?duties.values():["contracts"];
      if(!departments.length){msg.textContent="اختر قسماً وظيفياً واحداً على الأقل.";duties.first.focus();return;}
      if(!branchOnly&&(!member||status.value==="active")&&(departments.includes("sales")||["administrator","branch_manager"].includes(role.value))&&!/^[^\s0-9٠-٩]+(?:\s+[^\s0-9٠-٩]+)+$/u.test(name.value.trim())){
        msg.textContent="أدخل الاسم الأول واسم الأب أو العائلة حتى يظهر الاسم على الاستمارة.";name.focus();return;
      }
      if (!name.value.trim() || (!branches.hidden && !branchIds.length)) {
        msg.textContent = "أدخل الاسم واختر فرعاً واحداً على الأقل.";
        return;
      }
      if(!writing.hidden&&!writingBranchIds.length){
        msg.textContent="اختر فرعاً واحداً على الأقل لصلاحية الكتابة.";
        selected[0]?.write.focus();
        return;
      }
      if (
        role.value === "branch_manager" &&
        !Object.values(branchRoles).includes("branch_manager")
      ) {
        msg.textContent = "حدّد فرعاً يديره المستخدم أو اختر دور موظف.";
        return;
      }
      if(Cloud.enabled&&!self&&(!member||pass.value)&&([...pass.value].length<8||new TextEncoder().encode(pass.value).length>72)){
        msg.textContent="كلمة المرور تحتاج إلى ٨ رموز على الأقل ولا تتجاوز ٧٢ بايت.";
        pass.focus();return;
      }
      save.disabled = cancel.disabled = form.inert = true;
      try {
        if(self){
          if(!branchOnly)await Cloud.call("rename_self",{company:c.id,name:name.value.trim(),username:email.value.trim(),phone:phone.value.trim(),version:member.version,current:pass.value});
          if(defaultBranch.value&&defaultBranch.value!==member.defaultFormBranch){
            try{
              await Cloud.call("writing_branch",{company:c.id,defaultFormBranch:defaultBranch.value,expected:member.defaultFormBranch||null});
            }catch(error){
              if(!branchOnly||error.status===409){
                dialog.close();await this.refresh((branchOnly?"":"حُفظ الاسم. ")+"تعذّر حفظ فرع الكتابة. "+error.message);cfg.fixed.organizer=Cloud.account.name;return;
              }
              throw error;
            }
          }
          dialog.close();await this.refresh(branchOnly?"حُفظ فرع الكتابة.":"حُفظت بيانات الحساب.");cfg.fixed.organizer=Cloud.account.name;return;
        }
        await this.api.save(c, member, {
          name: name.value.trim(),
          email: email.value.trim(),
          ...(Cloud.enabled ? {phone:phone.value.trim(),password:pass.value,requestId:request?.id,department:departments[0],departments,companies:choices.filter(x=>x.checked).map(x=>x.value)} : {}),
          role: role.value,
          branchIds,
          branchRoles,
          ...(!writing.hidden?{writingBranchIds}:{}),
          defaultFormBranch: defaultBranch.disabled ? null : defaultBranch.value || null,
          active: status.value === "active",
        });
        dialog.close();
        await this.refresh(request?"اعتُمد طلب الحساب. سلّم كلمة المرور للموظف مباشرة.":"حُفظت العضوية.");
      } catch (error) {
        msg.textContent = error.message;
        if (error.status === 401 || error.status === 403) {
          dialog.close();
          await this.refresh(error.message);
        }
      } finally {
        save.disabled = cancel.disabled = form.inert = false;
      }
    };
    dialog.oncancel = (e) => {
      if (save.disabled) e.preventDefault();
    };
    dialog.onclose = () => dialog.remove();
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
    name.focus();
  },
};
