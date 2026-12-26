const UIPreferences = {
  key: "contract-ui-v1",
  defaults: {version:3, theme:"cloud", scale:100, pair:{light:"cloud",dark:"graphite"}},
  themes: InterfaceTheme.palettes,
  luminance: InterfaceTheme.luminance,
  validate(raw, fallback = this.defaults) {
    const theme=InterfaceTheme.resolve(raw?.theme,fallback.theme);
    let scale=raw?.scale;
    if(raw?.version!==3){
      let size=raw?.fontSize;
      if(raw?.version===1&&Number.isFinite(size))size=(size+4)*(Number.isFinite(scale)?scale:100)/100;
      scale=Number.isFinite(size)?100*size/18:fallback.scale;
    }
    scale=Number.isFinite(scale)?Math.min(130,Math.max(80,Math.round(scale/5)*5)):fallback.scale;
    // Older preferences only contain the active theme. Keep it in its own slot.
    const pair={...fallback.pair};
    for(const mode of ["light","dark"]){
      const id=InterfaceTheme.resolve(raw?.pair?.[mode]);
      if(this.themes[id]?.mode===mode)pair[mode]=id;
    }
    pair[this.themes[theme].mode]=theme;
    return {version:3,theme,scale,pair};
  },
  read() {
    try {
      const saved = JSON.parse(localStorage.getItem(this.key));
      if (saved && (!seed.offline || saved.appearanceId === seed.appearanceId)) return this.validate(saved);
      const old = !seed.offline && localStorage.getItem("contract-theme");
      if (!cfg.design?.uiDefaults && old) return this.validate({theme:old});
    } catch {}
    return {...this.defaults};
  },
  apply(value = this.value) {
    const root = document.documentElement;
    root.style.setProperty("--ui-scale",value.scale/100);
    for(const input of document.querySelectorAll("input[data-interface-scale]")){
      input.value=value.scale;
      const controls=input.closest(".theme-font-size");
      controls.querySelector("output").textContent=value.scale+"%";
      controls.querySelector("[data-smaller]").disabled=value.scale<=80;
      controls.querySelector("[data-larger]").disabled=value.scale>=130;
    }
    for(const label of document.querySelectorAll("[data-pair-mode]")){
      const text=this.pairLabel(value,label.dataset.pairMode);
      if(label.textContent!==text)label.textContent=text;
    }
    for(const button of document.querySelectorAll("[data-theme-switch]"))
      this.syncSwitch(button,value);
    if(root.dataset.palette===value.theme)return;
    const switching=!!root.dataset.palette;
    InterfaceTheme.apply(value.theme);
    // A light/dark swap must change ink and surface together. Interpolating
    // opposite colours briefly makes labels disappear against their buttons.
    if(switching)for(const transition of document.getAnimations()){
      if(transition.transitionProperty==="color" || transition.transitionProperty==="background-color")
        transition.finish();
    }
    for(const choice of document.querySelectorAll(".theme-tile input")){
      choice.checked=choice.value===value.theme;
    }
  },
  set(key, value, persist=true) {
    if(key==="scale")document.documentElement.toggleAttribute("data-animate-scale",persist);
    this.value = this.validate({...this.value, [key]:value});
    this.apply();
    if(!persist)return;
    try {
      const stored = seed.offline ? {...this.value, appearanceId:seed.appearanceId} : this.value;
      localStorage.setItem(this.key, JSON.stringify(stored));
    } catch {
      $("saveStatus").textContent = "تعذّر حفظ تفضيلات المظهر على هذا الجهاز";
    }
  },

  pairLabel(value,mode){
    return "للتبديل · "+this.themes[value.pair[mode]].name;
  },
  nextTheme(value=this.value){
    return value.pair[this.themes[value.theme].mode==="dark"?"light":"dark"];
  },
  syncSwitch(button,value=this.value){
    const id=this.nextTheme(value);
    if(button.dataset.themeSwitch===id)return;
    button.dataset.themeSwitch=id;
    const target=this.themes[id];
    const light=target.mode==="light";
    button.title=button.ariaLabel=(light?"المظهر الفاتح":"المظهر الداكن")+" · "+target.name;
    button.replaceChildren(DeskControls.icon(light?"sun":"moon"));
  },
  controlId:0,
  get zoom(){return (this.value?.scale||100)/100;},
  placeOverlay(el,anchor,trigger=el.previousElementSibling){
    const box=WorkspaceChrome.bounds(el),zoom=box.width/el.offsetWidth||this.zoom,pad=8;
    const view=window.visualViewport,left=view?.offsetLeft||0,top=view?.offsetTop||0;
    const right=left+(view?.width||innerWidth),bottom=top+(view?.height||innerHeight);
    const x=Math.max(left+pad,Math.min(anchor.left,right-box.width-pad));
    const below=anchor.bottom+5,above=anchor.top-box.height-5;
    const y=below+box.height<=bottom-pad?below:Math.max(top+pad,above);
    Object.assign(el.style,{left:x/zoom+"px",top:y/zoom+"px"});
    WorkspaceChrome.menu(el,trigger);
  },
  controls() {
    const grid = document.createElement("div");
    grid.className = "ui-settings-grid";
    const picker = document.createElement("fieldset");
    const groupId = "ui-theme-"+(++this.controlId);
    picker.className = "theme-picker";
    picker.setAttribute("aria-label", "الثيم");
    const themeGroup = (mode, title) => {
      const group = document.createElement("div");
      const heading = document.createElement("div");
      heading.className = "theme-group-title";
      const caption=document.createElement("span");
      caption.id=groupId+"-"+mode;
      caption.textContent=title;
      const selected=document.createElement("span");
      selected.id=caption.id+"-selection";
      selected.dataset.pairMode=mode;
      selected.textContent=this.pairLabel(this.value,mode);
      heading.append(caption,selected);
      group.setAttribute("role", "group");
      group.setAttribute("aria-labelledby", caption.id);
      group.setAttribute("aria-describedby",selected.id);
      const tiles = document.createElement("div");
      tiles.className = "theme-tiles";
      tiles.dataset.mode = mode;
      group.append(heading, tiles);
      picker.append(group);
      return tiles;
    };
    const groups = {
      light: themeGroup("light", "الثيمات الفاتحة"),
      dark: themeGroup("dark", "الثيمات الداكنة"),
    };
    for (const [id, palette] of Object.entries(this.themes)) {
      const tile = document.createElement("label");
      tile.className = "theme-tile";
      for (const role of ["canvas","surface","ink","accent","zone"])
        tile.style.setProperty("--tile-"+role,palette[role]);
      const choice = document.createElement("input");
      choice.type = "radio";
      choice.name = groupId;
      choice.value = id;
      choice.checked = this.value.theme === id;
      choice.onchange = () => this.set("theme", choice.value);
      const face = document.createElement("span");
      face.className = "theme-tile-face";
      const title = document.createElement("span");
      title.textContent = palette.name;
      face.append(title);
      tile.append(choice, face);
      const tiles = groups[palette.mode];
      if (id === "cloud" || id === "graphite") tiles.prepend(tile);
      else tiles.append(tile);
    }
    const sizeLabel = document.createElement("div");
    sizeLabel.setAttribute("role","group");sizeLabel.setAttribute("aria-label","حجم الواجهة");
    const size = document.createElement("input");
    const output = document.createElement("output");
    size.id="ui-scale-"+(++this.controlId);
    size.dataset.interfaceScale="";
    size.type="range";size.dir="ltr";size.min="80";size.max="130";size.step="5";
    size.value=this.value.scale;size.setAttribute("aria-label","حجم الواجهة");
    output.htmlFor=size.id;output.dir="ltr";output.textContent=size.value+"%";
    const caption=document.createElement("label");caption.htmlFor=size.id;caption.textContent="حجم الواجهة";
    const line=document.createElement("div");line.className="interface-scale-line";line.dir="ltr";
    const stepButton=(label,symbol,amount)=>{
      const b=document.createElement("button");b.type="button";b.textContent=symbol;b.ariaLabel=b.title=label;
      b.dataset[amount<0?"smaller":"larger"]="";b.disabled=amount<0?this.value.scale<=80:this.value.scale>=130;
      b.onclick=()=>this.set("scale",this.value.scale+amount);return b;
    };
    let frame=0;
    size.oninput=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>this.set("scale",Number(size.value),false));};
    size.onchange=()=>{cancelAnimationFrame(frame);this.set("scale",Number(size.value));};
    line.append(stepButton("تصغير الواجهة","−",-5),size,stepButton("تكبير الواجهة","+",5));
    sizeLabel.append(caption,output,line);
    sizeLabel.className = "theme-font-size";
    grid.append(picker, sizeLabel);
    return grid;
  },
  showOfflineAppearance() {
    const dialog = document.createElement("dialog");
    dialog.className = "appearance-dialog app-ui";
    const title = document.createElement("h2");
    title.textContent = "المظهر";
    title.id = "offline-appearance-title";
    dialog.setAttribute("aria-labelledby", title.id);
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "إغلاق";
    close.onclick = () => dialog.close();
    dialog.append(title, this.controls(), close);
    dialog.addEventListener("close",()=>dialog.remove(),{once:true});
    document.body.append(dialog);
    dialog.showModal();
  },
  init() {
    this.defaults = this.validate(cfg.design?.uiDefaults);
    if (seed.offline) this.key = "contract-offline-ui-v1";
    this.value = this.read();
    this.apply();

    $("themeToggle").innerHTML = '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.3-3.5 1 1 0 0 1 .7-1.7h2.5a3.5 3.5 0 0 0 3.5-3.5A9 9 0 0 0 12 3Z"/><path stroke-linecap="round" stroke-width="2.4" d="M7.5 11h.01M10 7.5h.01M14 7.5h.01M17 10.5h.01"/></svg>';
    $("themeToggle").title = "المظهر";
    $("themeToggle").setAttribute("aria-label", "المظهر");
    $("themeToggle").onclick = () => seed.offline ? this.showOfflineAppearance() : Workspace.open("appearance");

    if (!seed.offline) {
      const tab = document.createElement("button");
      tab.id = "tab-appearance";
      tab.dataset.settingsTab = "appearance";
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", "appearanceSettings");
      tab.textContent = "المظهر";
      $("tab-device").after(tab);
      const panel = document.createElement("section");
      panel.id = "appearanceSettings";
      panel.dataset.settingsPanel = "appearance";
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tab.id);
      panel.hidden = true;
      panel.append(this.controls());
      $("settingsContent").append(panel);
      tab.onclick = () => Workspace.tab("appearance");
    }
    // Mark UI islands explicitly; the preview/print document tree is never an island.
    for (const selector of [
      "#toolbar",
      "#fillPanel",
      "#editorPanel",
      "#homeScreen",
      "#settingsDrawer",
      "#pageRail",
      ".preview-controls",
      "#boxColorPalette",
      ".app-menu",
      "#shapePicker",
      "#tokenSuggestions",
      "#menu",
    ])
      document
        .querySelectorAll(selector)
        .forEach((n) => n.classList.add("app-ui"));
    const markDialogs = () =>
      document.querySelectorAll("dialog:not(.app-ui)").forEach((n) => {
        n.classList.add("app-ui");
        const h = n.querySelector("h2,h3");
        if (h) {
          h.id ||= "dialog-title-" + crypto.randomUUID();
          n.setAttribute("aria-labelledby", h.id);
        }
        n.querySelectorAll("button").forEach((b) => {
          if (!b.getAttribute("aria-label") && b.title)
            b.setAttribute("aria-label", b.title);
        });
      });
    new MutationObserver(markDialogs).observe(document.body, {
      childList: true,
    });
    markDialogs();
    const drawer = $("settingsDrawer");
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-modal", "true");
    drawer.setAttribute("aria-label", "الإعدادات");
    drawer.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        $("closeSettings").click();
      }
      if (e.key !== "Tab") return;
      const controls = [
        ...drawer.querySelectorAll(
          'button,input,select,textarea,summary,[tabindex="0"]',
        ),
      ].filter((n) => !n.disabled && n.getClientRects().length);
      const first = controls[0],
        last = controls.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    });
    new MutationObserver(() => {
      if (drawer.hidden) {
        this.settingsOpener?.focus({preventScroll:true});
      } else {
        this.settingsOpener = document.activeElement;
        $("closeSettings").focus();
      }
    }).observe(drawer, {attributes:true, attributeFilter:["hidden"]});
  },
};
