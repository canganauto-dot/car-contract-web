// One set of live controls. Small screens show either the directory or its
// selected section, so resizing never recreates inputs or discards an edit.
class SettingsView {
  constructor() {
    const { el, icon } = DeskControls;
    this.panels = new Map();
    this.links = new Map();
    this.onOpen = new Map();
    this.visited = new Set();
    this.content = $("settingsContent");
    this.nav = $("settingsTabs");
    this.layout = el("div", "settings-layout");
    this.main = el("div", "settings-main");
    $("settingsDrawer").classList.add("settings-screen");
    this.nav.removeAttribute("role");
    this.nav.onkeydown = null;
    const find = el("div", "settings-find");
    const search = this.search = el("input");
    search.type = "search";
    search.maxLength = 80;
    search.autocomplete = "off";
    search.ariaLabel = search.placeholder = "ابحث في الإعدادات";
    find.append(icon("search"), search);
    this.empty = el("p", "settings-empty", "لم يُعثر على قسم مطابق.");
    this.empty.setAttribute("role", "status");
    this.empty.hidden = true;
    this.nav.replaceChildren(find, this.empty);
    this.layout.append(this.nav, this.main);
    this.content.append(this.layout);
    search.oninput = () => this.filter();
    this.nav.onkeydown = e => {
      if (e.key === "Escape" && search.value) {
        e.preventDefault();
        e.stopPropagation();
        this.resetSearch();
        search.focus();
        return;
      }
      const visible = [...this.links.values()].filter(b => !b.hidden);
      if (e.key === "Enter" && e.target === search && !e.isComposing) {
        e.preventDefault();
        visible[0]?.click();
      }
      if (!["ArrowUp","ArrowDown"].includes(e.key) || !visible.length) return;
      e.preventDefault();
      const i = visible.indexOf(e.target);
      if (i === 0 && e.key === "ArrowUp") return search.focus();
      const next = i < 0 ? (e.key === "ArrowUp" ? -1 : 0) : i + (e.key === "ArrowUp" ? -1 : 1);
      visible.at(next % visible.length).focus();
    };
  }

  group(name) {
    const group = this.currentGroup = DeskControls.el("section", "settings-group");
    group.append(DeskControls.el("h3", "", name));
    this.nav.append(group);
  }

  add(key, label, symbol, title, keywords, nodes, onOpen) {
    const { el, icon } = DeskControls;
    const panel = el("section", "settings-option");
    panel.hidden = true;
    panel.id = "settings-view-" + key;
    const link = el("button", "settings-link");
    link.type = "button";
    link.id = "tab-" + key;
    link.dataset.search = searchKey([label,title,keywords].join("|"));
    link.setAttribute("aria-controls", panel.id);
    link.append(icon(symbol), el("span", "", label), icon("left"));
    link.onclick = () => this.show(key);
    this.currentGroup.append(link);
    const heading = el("div", "settings-heading");
    const back = el("button", "settings-sections");
    back.type = "button";
    back.append(icon("right"), "الأقسام");
    back.onclick = () => {
      this.layout.removeAttribute("data-detail");
      this.content.scrollTop = 0;
      link.focus();
    };
    const caption = el("h2", "", title);
    caption.id = panel.id + "-title";
    caption.tabIndex = -1;
    panel.setAttribute("aria-labelledby",caption.id);
    heading.append(back, caption);
    panel.append(heading);
    for (const node of nodes.filter(Boolean)) {
      node.hidden = false;
      if (node.hasAttribute("data-settings-panel")) {
        node.removeAttribute("role");
        node.removeAttribute("aria-labelledby");
        if (node.tagName === "DETAILS") {
          node.open = true;
          node.classList.add("settings-inner");
        }
      }
      panel.append(node);
    }
    this.main.append(panel);
    this.links.set(key, link);
    this.panels.set(key, panel);
    if (onOpen) this.onOpen.set(key, onOpen);
    return panel;
  }

  filter() {
    const term = searchKey(this.search.value);
    for (const link of this.links.values()) link.hidden = !link.dataset.search.includes(term);
    for (const group of this.nav.querySelectorAll(".settings-group"))
      group.hidden = !group.querySelector("button:not([hidden])");
    this.empty.hidden = !!this.nav.querySelector("button:not([hidden])");
  }

  resetSearch() {
    this.search.value = "";
    this.filter();
  }

  open(key) {
    this.resetSearch();
    this.nav.scrollTop = 0;
    this.visited.clear();
    this.current = null;
    this.show(key || "appearance", !!key);
  }

  position() {
    return this.main.getClientRects().length ? this.current : "";
  }

  show(key, detail = true) {
    if (!this.panels.has(key)) key = "appearance";
    this.layout.toggleAttribute("data-detail", detail);
    this.resetSearch();
    this.content.scrollTop = 0;
    const changed = this.current !== key;
    this.current = Workspace.activeTab = key;
    for (const [id, panel] of this.panels) {
      panel.hidden = id !== key;
      const link = this.links.get(id);
      if (id === key) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    if (detail && (!this.nav.getClientRects().length || this.nav.contains(document.activeElement)))
      this.panels.get(key).querySelector("h2").focus({preventScroll:true});
    if (changed && (!this.visited.has(key) || key === "staff" || key === "storage")) {
      this.visited.add(key);
      return this.onOpen.get(key)?.();
    }
  }

  finish() {
    const { icon } = DeskControls;
    const actions = this.main.querySelectorAll(".design-settings-actions button");
    const icons = ["sheets","forms","contracts","letter","folder"];
    const decorate = (button, symbol) => {
      if (!button) return;
      button.classList.add("settings-action");
      button.prepend(icon(symbol));
      button.append(icon("left"));
    };
    actions.forEach((button,i) => decorate(button, icons[i]));
    this.panels.get("design")?.querySelector("#openDesign")?.classList.remove("primary");
    decorate(this.panels.get("fill")?.querySelector(":scope > button"), "sliders");
    const search = $("catalogSearch");
    search.oninput = () => {
      const term = searchKey(search.value);
      let found = 0;
      for (const row of $("catalogRows").rows) {
        const name = row.querySelector("[data-k=name]").value;
        const brand = row.querySelector("select").selectedOptions[0].text;
        row.hidden = !searchKey(brand + " " + name).includes(term);
        if (!row.hidden) found++;
      }
      $("catalogCount").textContent = term ? found + " / " + $("catalogRows").rows.length : found;
      $("catalogEmpty").hidden = found > 0;
    };
    search.oninput();
  }
}
