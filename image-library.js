/* Separate image registries: company slots, vehicle slots, static nodes and customer data. */
class ImageLibrary {
  scope = "contract:image-library";
  applyPublished(source,base,local) {
    // Older versions stored uploaded vehicle pictures on just one device.
    // Keep those files for explicit recovery, never publish them during login.
    if(!Array.isArray(local.vehicleImageModels)){
      const history=[...(local.vehicleImageHistory||[])];
      for(const [key,values] of Object.entries(local.vehicleImages||{})){
        for(const [slot,src] of Object.entries(values)){
          if(!src?.startsWith("data:image/")||src===base.vehicleImages[key]?.[slot])continue;
          if(history.some(item=>item.brand===key&&item.slot===slot&&item.src===src))continue;
          const car=local.cars?.find(c=>"car:"+c.id===key);
          const title=local.vehicleImageSlots?.find(s=>s.id===slot)?.label||slot;
          history.push({brand:key,slot,src,label:car?.name||"هذا الجهاز",title});
        }
      }
      source.vehicleImageHistory=history;
    }
    source.vehicleImages=base.vehicleImages;
    source.vehicleImageModels=base.vehicleImageModels||[];
    source.imageSeparationVersion=base.imageSeparationVersion;
    if(Array.isArray(base.vehicleImageModels)){
      source.vehicleImageSlots=base.vehicleImageSlots;
      source.companyImageSlots=base.companyImageSlots;
      source.deletedCompanyImageSlots=base.deletedCompanyImageSlots;
    }
  }
  ensure() {
    cfg.companyImageSlots ||= [];
    this.stockLogos ||= ContractAssets.logos;
    if (
      !(cfg.deletedCompanyImageSlots || []).includes("headerLogo") &&
      !cfg.companyImageSlots.some((s) => s.id === "headerLogo")
    )
      cfg.companyImageSlots.push({
        id: "headerLogo",
        label: "شعار الشركة · وسط الهيدر",
      });
    for (const c of cfg.companies) {
      c.imageValues ||= {};
      if (
        !(cfg.deletedCompanyImageSlots || []).includes("headerLogo") &&
        !Object.hasOwn(c.imageValues, "headerLogo")
      )
        c.imageValues.headerLogo = this.stockLogos[c.id] || "";
    }
    cfg.vehicleImageSlots ||= [
      { id: "receipt", label: "صورة الضمان" },
      { id: "maintenance", label: "صورة الصيانة" },
    ];
    for (const s of cfg.vehicleImageSlots)
      if (s.id === "receipt" && s.label === "صورة الاستلام")
        s.label = "صورة الضمان";
    cfg.vehicleImages ||= { changan: {}, deepal: {} };
    for (const car of cfg.cars) car.id ||= "car-" + crypto.randomUUID();
    if (!cfg.imageSeparationVersion) {
      cfg.vehicleImageHistory ||= [];
      for (const brand of ["changan", "deepal"])
        for (const slot of ["receipt", "maintenance"]) {
          const oldKey = slot + (brand === "deepal" ? "Deepal" : "Changan"),
            active =
              cfg.companies.find((c) => c.id === d?.companyId) ||
              cfg.companies[0];
          cfg.vehicleImages[brand] ||= {};
          if (!(slot in cfg.vehicleImages[brand]))
            cfg.vehicleImages[brand][slot] =
              active?.imageValues?.[oldKey] ?? cfg.assets[oldKey] ?? "";
          for (const c of cfg.companies) {
            const src = c.imageValues?.[oldKey];
            if (
              src &&
              src !== cfg.vehicleImages[brand][slot] &&
              !cfg.vehicleImageHistory.some(
                (x) => x.brand === brand && x.slot === slot && x.src === src,
              )
            )
              cfg.vehicleImageHistory.push({ brand, slot, src, label: c.name });
            if (c.imageValues) delete c.imageValues[oldKey];
          }
        }
      cfg.companyImageSlots = cfg.companyImageSlots.filter(
        (s) =>
          !this.legacyVehicleKey(s.id) && !this.legacyVehicleKey(s.builtin),
      );
      cfg.imageSeparationVersion = 1;
    }
  }
  legacyVehicleKey(id) {
    return /^(receipt|maintenance)(Changan|Deepal)$/.exec(id || "")?.[1] || "";
  }
  companySlot(id, label, builtin = "") {
    if ((cfg.deletedCompanyImageSlots || []).includes(id)) return;
    if (!cfg.companyImageSlots.some((s) => s.id === id))
      cfg.companyImageSlots.push({ id, label, builtin });
    for (const c of cfg.companies) {
      c.imageValues ||= {};
      if (!(id in c.imageValues))
        c.imageValues[id] = builtin === "company" ? c.background || "" : "";
    }
  }
  scan() {
    this.ensure();
    for (const n of App.all())
      if (n.binding === "company")
        this.companySlot("letterhead", "ترويسة الشركة", "company");
  }
  vehicleTarget() {
    const car=vehicleModel(d.car), brand=selectedBrand();
    return car && car.brand===brand ? "car:"+car.id : brand;
  }
  vehicleSource(slot) {
    const images=cfg.vehicleImages||{}, values=images[this.vehicleTarget()];
    return values && Object.hasOwn(values,slot)
      ? values[slot] : images[selectedBrand()]?.[slot] || "";
  }
  companySource(company,slot) {
    if(cfg.deletedCompanyImageSlots?.includes(slot))return "";
    if(slot==="letterhead"){
      const src=company.background ?? company.imageValues?.letterhead ?? "";
      // Display the approved 45% clarity proofs without rewriting saved layouts.
      if(company.id==="bakheet" && src==="assets/media/dacd5209ca4176cc55bd0ae66d0c67470b2ed122bb8200091d58e2a00f354892.png")
        return "assets/media/6d5543534b02df468f5ac29289d37c84f14b5a76bc3dd19ab2299afe316e5c16.png";
      if(company.id==="imad" && src==="assets/media/8787952a7b1a21f577b9e0f260f8e398f60a11e9d8911730adfa4827507b1cd7.png")
        return "assets/media/6e8295fb9f953cda72ebafe6d492afa77b1b055ab9d5328e96c7426f8fd0134c.png";
      if(company.id===BranchBrands.cars &&
        (src==="assets/media/77960582daa277edef75b19784b6bbbc182389cec7faa04a8fc1ea886e7c550b.png" ||
         src==="assets/media/26ae01d592daad62c7cefe55c1da062b34120c85eb335606c55f799a31c621ab.png"))
        return "assets/media/58a1c52bf82692681f59d5bfdcdc588bd622b747867e8ad6e80bd666926e1fb5.png";
      return src;
    }
    if(slot==="headerLogo")
      return BranchBrands.logo(company.imageValues?.headerLogo ?? this.stockLogos?.[company.id] ?? "");
    return company.imageValues?.[slot] || "";
  }
  imageCompany(n) {
    return n.id==="external-waiver-form" ? External.company() : co();
  }
  source(n) {
    if(n.binding==="customer")return d.customerPhoto || "";
    if(n.binding==="companySlot"||n.binding==="company"){
      const slot=n.binding==="company"?"letterhead":n.slot, legacy=this.legacyVehicleKey(slot);
      return legacy ? this.vehicleSource(legacy) : this.companySource(this.imageCompany(n),slot);
    }
    if(n.binding==="vehicleSlot")return this.vehicleSource(n.slot);
    if(["receipt","maintenance"].includes(n.binding))return this.vehicleSource(n.binding);
    return n.src || "";
  }
  openTarget(n) {
    const vehicle=["receipt","maintenance","vehicleSlot"].includes(n.binding)||
      (n.binding==="companySlot"&&this.legacyVehicleKey(n.slot));
    const target=vehicle?this.vehicleTarget():this.imageCompany(n).id;
    Workspace.open(vehicle?"vehicle":"company");
    if(vehicle){
      $("vehicleImageTarget").value=target;
      this.vehiclePanel();
    }else{
      $("settingsCompany").value=target;
      fillCompany();
    }
  }
  async readUpload(value) {
    if(value==null||typeof value==="string")return value;
    const src=await readImage(value), preview=new Image();
    preview.src=src;
    try{await preview.decode();}
    catch{throw Error("تعذّر فتح الصورة. اختر ملف PNG أو JPG أو WebP صالحاً.");}
    return src;
  }
  // Change the live document only after the corresponding print edition exists.
  async save(work) {
    if(this.pending)return false;
    const task=async()=>{
      try {
        if(Cloud.enabled){
          if(Cloud.company?.role!=="administrator")throw Error("تغيير الصور المشتركة متاح لمدير النظام فقط.");
          await SharedDefaults.ready();
          SharedDefaults.requirePublisher();
        }
        await work();
        this.companyPanel();
        this.vehiclePanel();
        render();
        scheduleConfig();
        return true;
      }catch(error){
        if(error.status===413)Feedback.notice("حجم الصور أكبر من حدّ الحفظ. اختر صورة أصغر وأعد المحاولة.");
        else if(error.status===409)Feedback.notice("تغيّرت الإعدادات على جهاز آخر. حدّث الصفحة ثم أعد اختيار الصورة.");
        else Feedback.error(error);
        return false;
      }
    };
    SharedDefaults.pendingWrites++;
    try {
      this.pending=Cloud.enabled?Activity.transition("save-images","جارٍ حفظ الصور",task):task();
      return await this.pending;
    }finally{
      this.pending=null;
      SharedDefaults.pendingWrites--;
    }
  }
  async changeLibrary(change) {
    const library=clone({
      companyImageSlots:cfg.companyImageSlots,
      deletedCompanyImageSlots:cfg.deletedCompanyImageSlots||[],
      vehicleImageSlots:cfg.vehicleImageSlots,
      vehicleImages:cfg.vehicleImages,
      vehicleImageModels:cfg.vehicleImageModels||[],
    });
    change(library);
    // Include model identities for per-car overrides, never the local price catalog.
    const mapped=[];
    for(const [key,values] of Object.entries(library.vehicleImages)){
      if(!key.startsWith("car:"))continue;
      if(!Object.keys(values).length){delete library.vehicleImages[key];continue;}
      const model=library.vehicleImageModels.find(c=>key==="car:"+c.id)||
        cfg.cars.find(c=>key==="car:"+c.id);
      if(!model)throw Error("تعذّر تحديد المركبة المرتبطة بالصورة. راجع قائمة المركبات.");
      const {id,name,brand,aliases=[]}=model;
      mapped.push({id,name,brand,aliases:[...aliases]});
    }
    library.vehicleImageModels=mapped;
    if(Cloud.enabled){
      const revision=await PagesTemplates.publish(this.scope,{pages:[],imageLibrary:library},SharedDefaults.revision);
      SharedDefaults.recordRevision(revision);
    }
    Object.assign(cfg,library);
  }
  saveCatalog(cars) {
    const changed=new Map();
    for(const car of cars){
      const before=cfg.cars.find(c=>c.id===car.id);
      if(before&&cfg.vehicleImages?.["car:"+car.id]&&(car.name!==before.name||car.brand!==before.brand))
        changed.set(car.id,car);
    }
    if(!changed.size){
      cfg.cars=cars;
      this.vehiclePanel();
      render();
      scheduleConfig();
      return;
    }
    return this.save(async()=>{
      await this.changeLibrary(library=>{
        library.vehicleImageModels=library.vehicleImageModels.map(m=>changed.get(m.id)||m);
      });
      cfg.cars=cars;
    });
  }
  setVehicle(key,slot,value) {
    return this.save(async()=>{
      const src=await this.readUpload(value);
      await this.changeLibrary(library=>{
        const values=library.vehicleImages[key]??={};
        if(src===undefined)delete values[slot];
        else values[slot]=src;
      });
    });
  }
  setCompany(id,slot,value) {
    return this.save(async()=>{
      const src=await this.readUpload(value);
      const current=cfg.companies.find(c=>c.id===id);
      if(!current)throw Error("أعد اختيار الشركة المطلوبة.");
      const next={...current,imageValues:{...current.imageValues,[slot]:src}};
      if(slot==="letterhead")next.background=src;
      if(Cloud.enabled)await Cloud.saveBrand(next);
      Object.assign(current,next);
    });
  }
  deleteSlot(id) {
    return this.save(async()=>{
      await this.changeLibrary(library=>{
        library.companyImageSlots=library.companyImageSlots.filter(s=>s.id!==id);
        if(!library.deletedCompanyImageSlots.includes(id))library.deletedCompanyImageSlots.push(id);
      });
      for(const company of cfg.companies){
        (company.imageValues??={})[id]="";
        if(id==="letterhead")company.background="";
      }
    });
  }
  choose() {
    this.scan();
    for (const [id, slots] of [
      ["existingImageSlot", cfg.companyImageSlots],
      ["existingVehicleSlot", cfg.vehicleImageSlots],
    ]) {
      const select = $(id);
      select.replaceChildren(new Option("خانة جديدة", ""));
      for (const s of slots) select.add(new Option(s.label, s.id));
    }
    $("newImageSlotLabel").value = "";
    $("newVehicleSlotLabel").value = "";
    $("companyImageCreate").hidden = true;
    $("vehicleImageCreate").hidden = true;
    $("imageTypeDialog").showModal();
  }
  insert(binding, slot = "") {
    const slots =
        binding === "vehicleSlot"
          ? cfg.vehicleImageSlots
          : cfg.companyImageSlots,
      n = App.create("image");
    Object.assign(n, {
      binding,
      slot,
      name:
        binding === "customer"
          ? "صورة الزبون"
          : slots.find((s) => s.id === slot)?.label || "صورة",
      w: binding === "customer" ? 32 : 60,
      h: binding === "customer" ? 40 : 35,
    });
    App.render();
    App.persist();
    $("imageTypeDialog").close();
    this.companyPanel();
    this.vehiclePanel();
  }
  options() {
    const select = $("imageBinding");
    select.replaceChildren(
      new Option("صورة ثابتة", ""),
      new Option("صورة الزبون", "customer"),
    );
    for (const [label, slots, prefix] of [
      ["حسب الشركة", cfg.companyImageSlots, "company:"],
      ["حسب المركبة", cfg.vehicleImageSlots, "vehicle:"],
    ]) {
      const group = document.createElement("optgroup");
      group.label = label;
      for (const s of slots) group.append(new Option(s.label, prefix + s.id));
      select.append(group);
    }
    const n = App.selected()[0];
    select.value =
      n?.binding === "company"
        ? "company:letterhead"
        : n?.binding === "companySlot"
          ? this.legacyVehicleKey(n.slot)
            ? "vehicle:" + this.legacyVehicleKey(n.slot)
            : "company:" + n.slot
          : n?.binding === "vehicleSlot"
            ? "vehicle:" + n.slot
            : ["receipt", "maintenance"].includes(n?.binding)
              ? "vehicle:" + n.binding
              : n?.binding || "";
  }
  bind(value) {
    App.commitText();
    const n = App.selected()[0];
    if (!n) return;
    App.checkpoint();
    if (value === "") {
      n.src = this.source(n);
      n.binding = "";
      delete n.slot;
    } else if (value.startsWith("company:")) {
      n.slot = value.slice(8);
      n.binding = n.slot === "letterhead" ? "company" : "companySlot";
    } else if (value.startsWith("vehicle:")) {
      n.slot = value.slice(8);
      n.binding = "vehicleSlot";
    } else { n.binding = value; delete n.slot; }
    App.render();
    App.persist();
  }
  card(slot, src, save, { inherited = false, reset = null } = {}) {
    const card = document.createElement("article");
    card.className = "image-library-card";
    const title = document.createElement("strong");
    title.textContent = slot.label;
    const img = document.createElement("img");
    img.alt = slot.label;
    // The settings panels are built even on the archive screen. These previews
    // can be full-page artwork. Document and print images use separate elements.
    img.loading = "lazy";
    img.decoding = "async";
    if (src) img.src = WebResources.image(safeImage(src));
    else img.hidden = true;
    const status = document.createElement("small");
    status.textContent = inherited
      ? "تستخدم صورة العلامة التجارية"
      : src
        ? "صورة مخصصة"
        : "لم تُضف صورة";
    const file = document.createElement("input");
    file.type = "file";
    file.accept = "image/png,image/jpeg,image/webp";
    file.hidden = true;
    file.onchange = async () => {
      try {
        if(file.files[0])await save(file.files[0]);
      } finally {
        file.value = "";
      }
    };
    const actions = document.createElement("div");
    actions.className = "row-buttons";
    const upload = document.createElement("button");
    upload.textContent = "تحميل صورة";
    upload.onclick = () => file.click();
    const remove = document.createElement("button");
    remove.textContent = "إزالة";
    remove.onclick = () => save("");
    actions.append(upload, remove);
    if (reset) {
      const button = document.createElement("button");
      button.textContent = "صورة العلامة";
      button.onclick = reset;
      actions.append(button);
    }
    card.append(title, img, status, actions, file);
    return card;
  }
  companyPanel() {
    if (!$("companyImageValues")) return;
    this.ensure();
    const c =
      cfg.companies.find((c) => c.id === $("settingsCompany").value) || co();
    $("companyImageValues").replaceChildren();
    for (const slot of cfg.companyImageSlots) {
      const src=this.companySource(c,slot.id);
      $("companyImageValues").append(
        this.card(slot,src,value=>this.setCompany(c.id,slot.id,value)),
      );
      const remove = document.createElement("button");
      remove.textContent = "حذف خانة الصورة";
      remove.onclick = () => this.deleteSlot(slot.id);
      $("companyImageValues").lastElementChild.append(remove);
    }
  }
  vehiclePanel() {
    Plate.settings();
    if (!$("vehicleImageValues")) return;
    this.ensure();
    const selector = $("vehicleImageTarget"),
      old = selector.value;
    selector.replaceChildren(
      new Option("شانجان · الصورة الافتراضية", "changan"),
      new Option("ديبال · الصورة الافتراضية", "deepal"),
    );
    const cars=[...cfg.cars,...(cfg.vehicleImageModels||[]).filter(m=>!cfg.cars.some(c=>c.id===m.id))];
    for (const c of cars)
      selector.add(new Option(c.name + " · صورة خاصة", "car:" + c.id));
    if ([...selector.options].some((o) => o.value === old))
      selector.value = old;
    const key = selector.value,
      car = cfg.vehicleImageModels?.find(c=>"car:"+c.id===key)||cars.find((c) => "car:" + c.id === key),
      values = cfg.vehicleImages[key] || {},
      defaults = car ? cfg.vehicleImages[car.brand] || {} : {};
    $("vehicleImageValues").replaceChildren();
    for (const slot of cfg.vehicleImageSlots) {
      const inherited = !!car && !Object.hasOwn(values, slot.id),
        src = inherited ? defaults[slot.id] : values[slot.id];
      $("vehicleImageValues").append(
        this.card(slot,src,value=>this.setVehicle(key,slot.id,value),{
          inherited,
          reset:car&&!inherited?()=>this.setVehicle(key,slot.id,undefined):null,
        }),
      );
    }
    $("vehicleImageHistory").hidden = !(cfg.vehicleImageHistory || []).length;
    const history = $("vehicleHistoryList");
    history.replaceChildren();
    for (const item of cfg.vehicleImageHistory || []) {
      const button = document.createElement("button");
      const target=cars.find(c=>"car:"+c.id===item.brand);
      const title=item.title||cfg.vehicleImageSlots.find(s=>s.id===item.slot)?.label||item.slot;
      button.textContent=[item.label,target?"":item.brand==="deepal"?"ديبال":"شانجان",title].filter(Boolean).join(" · ");
      button.onclick=()=>{
        if(!target&&item.brand.startsWith("car:"))return Feedback.notice("لم تعد المركبة موجودة في القائمة.");
        selector.value=item.brand;
        return this.save(()=>this.changeLibrary(library=>{
          if(!library.vehicleImageSlots.some(s=>s.id===item.slot))
            library.vehicleImageSlots.push({id:item.slot,label:title});
          (library.vehicleImages[item.brand]??={})[item.slot]=item.src;
        }));
      };
      history.append(button);
    }
  }
  init() {
    this.scan();
    $("vehicleImageTarget").onchange = () => this.vehiclePanel();
    $("chooseVehicleImage").onclick = () => {
      $("vehicleImageCreate").hidden = false;
      $("companyImageCreate").hidden = true;
    };
    $("insertVehicleImage").onclick = async () => {
      let id = $("existingVehicleSlot").value;
      if (!id) {
        const label = $("newVehicleSlotLabel").value.trim();
        if (!label) return Feedback.notice("اكتب اسم خانة الصورة.");
        id = "vehicle_" + crypto.randomUUID().slice(0, 8);
        if(!await this.save(()=>this.changeLibrary(lib=>lib.vehicleImageSlots.push({id,label}))))return;
      }
      this.insert("vehicleSlot", id);
    };
    this.vehiclePanel();
  }
}
const Images = new ImageLibrary();
