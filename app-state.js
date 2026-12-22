"use strict";
const $ = (id) => document.getElementById(id),
  clone = (x) => JSON.parse(JSON.stringify(x)),
  esc = (x) =>
    String(x ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
const seed = ContractSeed,
  KEY = seed.offline ? "car-contract-offline-v1"+(seed.offlineScope?"-"+seed.offlineScope:"") : "car-contract-suite-v4";
let cfg = clone(seed.config),
  d = null,
  db = null,
  editMode = false,
  saveTimer = null,
  writeQueue = Promise.resolve(),
  startReady = false;
const baghdadDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Baghdad", year: "numeric", month: "2-digit", day: "2-digit",
});
const baghdadTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Baghdad", hour: "2-digit", minute: "2-digit", hour12: false,
});
function today() {
  const p = Object.fromEntries(baghdadDate.formatToParts(new Date()).map(x => [x.type, x.value]));
  return p.year + "-" + p.month + "-" + p.day;
}
function timeNow() {
  return baghdadTime.format(new Date());
}
function firstInstallmentDate(contractDate){
  return addMonths(contractDate || today(),1);
}
// An automatic date is a cached result, not an input. Older files without
// a mode keep their explicit date. Clearing the field restores automatic mode.
function syncInstallmentStart(data, manualDate = data.firstAuto === true ? "" : data.firstDate) {
  data.firstAuto = !manualDate;
  data.firstDate = manualDate || firstInstallmentDate(data.contractDate);
  return data.firstDate;
}
const issuerDefault="مديرية الجنسية والمعلومات المدنية";
function extraLabelDefault(i){return i?"دفعة إضافية":"تكملة مقدمة";}
function fresh() {
  const date=today(),cash=cashTerms({});
  for(const row of cash.cashPayments)row.date=date;
  return {
    recordId: "",
    formFees: "",
    agencyChoice: "",
    formSellerId: "",
    formSellerName: "",
    customerPhoto: "",
    contractType: "installment",
    templateId: "",
    exchangePayer: "1",
    exchangeManual: "0",
    exchangePaymentNote: "",
    skipTransferLetter: false,
    externalTransferLetter: false,
    cashTransferLetter: false,
    exchangeTransferLetter: false,
    cashSkipPaidTransfer: false,
    exchangeSkipPaidTransfer: false,
    cashPayAtTransfer: false,
    exchangePayAtTransfer: false,
    skipCompanySheets: "",
    transferDealer: "",
    externalSeller: "",
    externalSellerAddress: "",
    externalSellerPhone: "",
    externalBuyer: "",
    externalBuyerAddress: "",
    externalBuyerPhone: "",
    externalKeys: "",
    externalPurchaseDate: "",
    externalWaiverDate: "",
    externalSellerCompany: "",
    externalBuyerCompany: "",
    externalSellerId: "",
    externalBuyerId: "",
    ...cash,
    phaseEnabled: false,
    phaseCount: "",
    phasePayment: "",
    phaseSecondCount: "",
    intervalMonths: "1",
    companyId: cfg.companies[0].id,
    initialCompanyId: "",
    plateCompanyMode: "auto",
    plateRegionOverride: "",
    oldPlateRegionOverride: "",
    number: "",
    numberBranch: "",
    numberYear: "",
    numberRequest: "",
    numberUnconfirmed:false,
    offlineNumber: false,
    contractDate: date,
    contractTime: timeNow(),
    manualContractDate: false,
    manualContractTime: false,
    buyer: "",
    buyerId: "",
    buyerIdDate: "",
    buyerIdFrom: issuerDefault,
    buyerAddress: "",
    district: "",
    street: "",
    house: "",
    buyerPhone: "",
    car: "",
    oldCar: "",
    oldVin: "",
    oldModel: "",
    oldColor: "",
    oldMileage: "",
    oldPlate: "",
    brand: "auto",
    color: "",
    model: "",
    plate: "",
    mileage: "",
    vin: "",
    total: "",
    deposit: "",
    standaloneBook: "",
    bookBody: "",
    bookTitle: "",
    bookNoCompany: false,
    bookValues: {},
    tableData: {},
    priceCatalogId: "",
    count: "",
    payment: "",
    firstDate: firstInstallmentDate(date),
    firstAuto: true,
    skipSchedule: "",
    omittedSheets: "",
    verificationCodes: {},
    pendingQr: [],
    warrantyYears: "5",
    noWarranty: false,
    notes: "",
    guarantor: "",
    guarantorId: "",
    guarantorIdDate: "",
    guarantorIdFrom: issuerDefault,
    guarantorAddress: "",
    guarantorPhone: "",
    guarantorDistrict: "",
    guarantorStreet: "",
    guarantorHouse: "",
    extras: Array.from({ length: 4 }, (_, i) => ({
      enabled: false,
      label: extraLabelDefault(i),
      amount: "",
      date,
    })),
    pages: [1, 2, 3, 4, 5, 6, 7, 8],
    updatedAt: Date.now(),
  };
}
// A hosted session can still reach its server when a browser denies IndexedDB.
let sessionStore=null, openingDB=null, storeName=null;
function storageFailure(error) {
  if (!["InvalidStateError","QuotaExceededError","AbortError","SecurityError","NotAllowedError","UnknownError","NotReadableError","VersionError"].includes(error?.name)) return error;
  return Object.assign(new Error("تعذّر الوصول إلى مساحة الحفظ في المتصفح.", {cause:error}), {diagnostic:"storage"});
}
function openDB(name = Cloud.enabled ? Cloud.storageKey() : KEY) {
  if (db) return Promise.resolve(db);
  if (openingDB) return openingDB;
  openingDB = new Promise((resolve, reject) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("store");
    };
    r.onsuccess = () => {
      const connection = r.result;
      const forget = () => { if (db === connection) db = null; };
      connection.onclose = forget;
      connection.onversionchange = () => { connection.close(); forget(); };
      db = connection;
      storeName = name;
      resolve(connection);
    };
    r.onerror = () => reject(r.error);
  }).catch(error => { throw storageFailure(error); }).finally(() => { openingDB = null; });
  return openingDB;
}
async function useStore(mode, operation) {
  try {
    if (!storeName) {
      if (mode === "readonly") return null;
      throw new DOMException("Storage unavailable", "InvalidStateError");
    }
    let connection = await openDB(storeName), tx;
    try { tx = connection.transaction("store", mode); }
    catch (error) {
      // A tab can resume with a closing handle. No request has been issued yet.
      if (error.name !== "InvalidStateError") throw error;
      connection.close();
      if (db === connection) db = null;
      connection = await openDB(storeName);
      tx = connection.transaction("store", mode);
    }
    return await new Promise((resolve, reject) => {
      const request = operation(tx.objectStore("store"));
      tx.oncomplete = () => resolve(mode === "readonly" ? request.result : undefined);
      tx.onabort = () => reject(tx.error || (request.readyState === "done" && request.error) || new DOMException("Transaction aborted", "AbortError"));
    });
  } catch (error) { throw storageFailure(error); }
}
async function getDB(key) {
  if (sessionStore?.has(key)) return sessionStore.get(key);
  // A read-only disk cache can still hold drafts from before this session.
  try { return await useStore("readonly", store => store.get(key)); }
  catch (error) {
    if (!sessionStore || error.diagnostic !== "storage" || key.startsWith("designDraft:")) throw error;
    return null;
  }
}
async function putDB(key, value) {
  if (sessionStore) { sessionStore.set(key, clone(value)); return; }
  return useStore("readwrite", store => store.put(value, key));
}
async function removeDB(key) {
  if (sessionStore) {
    sessionStore.set(key, null);
    if (!storeName) return;
  }
  return useStore("readwrite", store => store.delete(key));
}
function safeImage(value) {
  const s = String(value || "").trim();
  if (!s) return "";
  if (/^assets\/media\/[a-f0-9]{64}\.(png|jpg|webp)$/.test(s)) return s;
  const full = /^[A-Za-z0-9+/=\s]{128,}$/.test(s)
    ? "data:image/png;base64," + s.replace(/\s/g, "")
    : s;
  if (
    !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/.test(full) ||
    full.length > 18000000
  )
    throw Error(
      "الصورة يجب أن تكون PNG أو JPG أو WebP بصيغة Base64 وحجم مناسب.",
    );
  return full;
}
// Search keys are for display filters only. Never write a folded name back
// to a document or use it as an account, company or template identifier.
function searchKey(value) {
  return normalizeDigits(String(value ?? "").normalize("NFKC"))
    .toLowerCase()
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[\s,،٬ـ\u064B-\u065F\u0670\u061C\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069]/g, "");
}
// Build once per immutable list row and keep unrelated fields separate.
// Substring matching lets any part of the name, including the father, match.
function rowSearch(fields, key = searchKey) {
  const index = new WeakMap();
  return (row, term) => {
    if (!term) return true;
    if (!index.has(row)) index.set(row, key(fields(row).join("\u001f")));
    return index.get(row).includes(term);
  };
}
function normalizeName(s) {
  return normalizeDigits(s)
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[\s_-]/g, "");
}
function vehicleByName(name, list) {
  const n=normalizeName(name);
  if(!n)return;
  const prefix=/^(deepal|ديبال|ديبل|changan|شانجان|شنجان)/;
  const matches=(car,key)=>[car.name,...(car.aliases||[])].some(alias=>normalizeName(alias)===key);
  const exact=list.find(car=>matches(car,n));
  if(exact)return exact;
  const tag=n.match(prefix)?.[0],tail=n.replace(prefix,"");
  if(!tag||!tail)return;
  const brand=/^(deepal|ديبال|ديبل)$/.test(tag)?"deepal":"changan";
  return list.find(car=>car.brand===brand&&matches(car,tail));
}
function vehicleModel(name) {
  return vehicleByName(name,cfg.vehicleImageModels||[]) || vehicleByName(name,cfg.cars);
}
function setDocumentCar(data,name) {
  // A manual brand belongs to the current vehicle only.
  if(data.brand && data.brand!=="auto" && normalizeName(name)!==normalizeName(data.car)){
    const brand=detectBrand(name);
    if(brand&&brand!==data.brand)data.brand="auto";
  }
  data.car=name;
}
function detectBrand(name) {
  const n = normalizeName(name);
  if (!n) return "";
  const found = vehicleModel(name);
  if (found) return found.brand;
  if (/changan|شانجان|شنجان/.test(n)) return "changan";
  if (/deepal|ديبال|ديبل/.test(n) || /^(s0?[57]|g318)$/.test(n))
    return "deepal";
  return "";
}
function cargoClauseApplies(data) {
  if (data.standaloneBook || !["installment","exchange"].includes(data.contractType)) return false;
  const name = normalizeName(data.car || "");
  return !!name && cfg.cars.some(car => car.cargo === true &&
    [car.name,...(car.aliases || [])].some(alias => normalizeName(alias) === name));
}
function selectedBrand() {
  return !d.brand || d.brand === "auto" ? detectBrand(d.car) || "changan" : d.brand;
}
function resolveCar() {
  const s = normalizeDigits($("car").value).trim();
  const ordinal = /^\d+$/.test(s)
    ? Number(s)
    : Number((s.match(/^(\d+)\s*[·.\-]/) || [])[1]);
  const car = cfg.cars.find((c) => c.order === ordinal);
  setDocumentCar(d,car ? car.name : s);
  if($("brand"))$("brand").value=d.brand;
  $("car").value = d.car;
  render();
}
function splitBills(n) {
  if (!Number.isSafeInteger(n) || n < 0) return [0, 0, 0, 0];
  const b = Math.floor(n / 2);
  return [b, n - b, b, n - b];
}
function printedCompany(data) { return data.printCompanyId || data.companyId; }
function co() {
  if (d.standaloneBook && d.bookNoCompany)
    return {
      id: "none",
      name: "",
      fullName: "",
      manager: "",
      address: "",
      phone: "",
      imageValues: {},
    };
  return cfg.companies.find((x) => x.id === printedCompany(d)) || cfg.companies[0];
}
