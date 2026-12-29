// Personal browser history for administrators. Document JSON and draft storage
// have separate formats and must never be sources for a settings snapshot.
const SettingsBackups = {
  get allowed() {
    return Cloud.enabled && !!Cloud.tokens?.userId && Cloud.tokens.userId === Cloud.account?.userId &&
      Cloud.company?.role === "administrator" &&
      (!storeName || storeName === Cloud.storageKey());
  },
  hide() {
    const view = WorkspaceShell.settingsView;
    if (view?.panels.has("storage")) {
      if (view.current === "storage") view.show("appearance");
      view.links.get("storage").remove();
      view.panels.get("storage").remove();
      view.links.delete("storage");
      view.panels.delete("storage");
      view.onOpen.delete("storage");
    }
    $("storageSettings")?.remove();
  },
  layout(config) {
    const keys = [...SharedDefaults.keys, "agencyFees", "formBrandPriority",
      "issuedBranchOnLetters", "plateCompanyRouting"];
    return Object.fromEntries(keys.filter(key => Object.hasOwn(config, key))
      .map(key => [key, config[key]]));
  },
  history(value) {
    if (!Array.isArray(value)) return [];
    return value.filter(item => item?.config && typeof item.config === "object")
      .slice(0, 1).map(({id, time, config}) => ({id, time, config: this.layout(config)}));
  },
  async migrate() {
    // Clean legacy entries even for an employee who can no longer open this
    // section. Do not clear the current settings, design drafts or documents.
    if (await getDB("settingsHistoryVersion") === 2) return;
    const old = await getDB("backups"), kept = this.history(old);
    const prior = await getDB("beforeApprovalBackup");
    if (!kept.length && prior?.config)
      kept.push({id: crypto.randomUUID(), time: prior.time, config: this.layout(prior.config)});
    if (old || kept.length) await putDB("backups", kept);
    if (prior) await putDB("beforeApprovalBackup", {time: prior.time});
    await putDB("settingsHistoryVersion", 2);
  },
  async list() {
    if (!this.allowed) return [];
    const items = await getDB("backups");
    return this.allowed ? this.history(items) : [];
  },
  async remember(config, id) {
    if (!this.allowed || !config) return;
    id ??= crypto.randomUUID();
    const list = await this.list();
    if (!this.allowed || list.some(item => item.id === id)) return;
    await putDB("backups", [{id, time: new Date().toISOString(), config: this.layout(config)}]);
  },
  async refresh() {
    const select = $("backupList");
    if (!this.allowed || !select) return;
    const list = await this.list();
    if (!this.allowed || !select.isConnected) return;
    select.replaceChildren(...list.map(item =>
      new Option(new Date(item.time).toLocaleString("ar-IQ"), item.id)));
    for (const id of ["backupList", "downloadBackup", "restoreBackup"])
      $(id).disabled = !list.length;
    $("backupStatus").textContent = list.length
      ? "يحتفظ المتصفح بنسخة احتياطية واحدة للإعدادات والتصاميم."
      : "لا توجد نسخة محفوظة في هذا المتصفح.";
  },
  isFile(file, value) {
    // Older settings downloads used the contract file schema with a populated
    // or blank data object. Never import it as a new contract.
    return value?.format === "contract-settings" || (!!value?.layout &&
      (!value.data || !!value.layout.fixed || /^contract-(?:backup|settings)(?:\s*\(\d+\))?\.json$/i.test(file.name)));
  },
  async restore(config) {
    if (!this.allowed) throw Error("النسخ الاحتياطية متاحة لمدير النظام فقط.");
    if (!config?.design) throw Error("ملف الإعدادات لا يحتوي على تصميم صالح.");
    await SharedDefaults.ready();
    const scope = ContractTemplates.scopeKey();
    const restored = normalizeConfig(clone(this.layout(config)));
    const name = SheetLibrary.sources().find(([key]) => key === scope)?.[1] || "المستند الحالي";
    if (!restored.design?.documentLayouts?.[scope])
      throw Error("لا تحتوي النسخة على تصميم محفوظ لهذا المستند.");
    if (!await Feedback.ask("استعادة التصميم السابق لـ «" + name + "» واعتماده للمستخدمين؟") || !this.allowed) return;
    SharedDefaults.requirePublisher();
    const prior = cfg;
    try {
      const source = ContractTemplates.scoped(restored.design, scope);
      const previous = ContractTemplates.scoped(prior.design, scope);
      ContractTemplates.stamp(source, previous, prior.design, scope);
      const layout = {approvedLayout: true};
      for (const key of ContractTemplates.layoutKeys)
        if (source[key] !== undefined) layout[key] = source[key];
      cfg = {...prior, design: {...prior.design, documentLayouts: {...prior.design.documentLayouts, [scope]: layout}}};
      await saveConfig(scope);
      App.scene = null;
      buildInputs();
      render({persist: false});
      if ($("backupStatus")) $("backupStatus").textContent = "استُعيدت النسخة السابقة.";
    } catch (error) {
      cfg = prior;
      throw error;
    }
  },
  bind() {
    if (!this.allowed || !$("storageSettings")) return;
    const action = (id, fn) => {
      $(id).onclick = async () => {
        if (!this.allowed) return;
        try { await fn(); } catch (error) { Feedback.error(error); }
      };
    };
    const selected = async () => {
      const id = $("backupList").value;
      return (await this.list()).find(item => item.id === id);
    };
    action("saveBound", async () => {
      await saveConfig();
      if ($("fileStatus")) $("fileStatus").textContent = "حُفظت الإعدادات والتصاميم فقط في هذا المتصفح.";
    });
    action("exportHTML", () => download("contract-settings.json", settingsJSON(), "application/json"));
    action("restoreBackup", async () => {
      const item = await selected();
      if (item) await this.restore(item.config);
    });
    action("downloadBackup", async () => {
      const item = await selected();
      if (item) download("contract-backup.json", settingsJSON(item.config), "application/json");
    });
  },
};

function settingsJSON(config = cfg) {
  if (!SettingsBackups.allowed) throw Error("النسخ الاحتياطية متاحة لمدير النظام فقط.");
  return JSON.stringify({format: "contract-settings", schemaVersion: 4, layout: SettingsBackups.layout(config)});
}
