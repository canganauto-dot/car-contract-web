export const imageScope = "contract:image-library";

const registryKeys = [
  "vehicleImageSlots",
  "vehicleImages",
  "vehicleImageModels",
  "companyImageSlots",
  "deletedCompanyImageSlots",
];
const brands = ["changan", "deepal"];
const record = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const only = (x, keys) =>
  record(x) && Object.keys(x).every((k) => keys.includes(k));
const label = (s) =>
  typeof s === "string" &&
  s.length <= 200 &&
  !!s.trim() &&
  !/[\x00-\x1f\x7f]/.test(s);
const slotId = (s) =>
  typeof s === "string" &&
  /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(s) &&
  !(s in Object.prototype);

function validSource(src) {
  if (src === "") return true;
  if (typeof src !== "string" || src.length > 16000000) return false;
  if (/^assets\/media\/[a-f0-9]{64}\.(png|jpg|webp)$/.test(src)) return true;
  const prefix = /^data:image\/(png|jpeg|webp);base64,/.exec(src);
  if (!prefix) return false;
  const data = src.slice(prefix[0].length);
  if (
    data.length < 16 ||
    data.length % 4 ||
    !/^[a-zA-Z0-9+/]+={0,2}$/.test(data)
  )
    return false;
  const signature = atob(data.slice(0, 16));
  if (prefix[1] === "png") return signature.startsWith("\x89PNG\r\n\x1a\n");
  if (prefix[1] === "jpeg") return signature.startsWith("\xff\xd8\xff");
  return signature.startsWith("RIFF") && signature.slice(8) === "WEBP";
}

export function validBrandImages({ background, imageValues }) {
  return (
    (background === undefined || validSource(background)) &&
    (imageValues === undefined ||
      (record(imageValues) &&
        Object.entries(imageValues).every(
          ([id, src]) => slotId(id) && validSource(src),
        )))
  );
}

export function validImageLayout(layout) {
  if (
    !only(layout, ["pages", "imageLibrary", "approvedLayout"]) ||
    !Array.isArray(layout.pages) ||
    layout.pages.length ||
    !only(layout.imageLibrary, registryKeys)
  )
    return false;
  const {
    vehicleImageSlots: vehicles,
    companyImageSlots: companies,
    deletedCompanyImageSlots: removed,
    vehicleImageModels: models,
    vehicleImages: images,
  } = layout.imageLibrary;
  if (
    ![vehicles, companies, removed].every(
      (x) => Array.isArray(x) && x.length <= 256,
    ) ||
    !Array.isArray(models) ||
    models.length > 1000 ||
    !record(images) ||
    !brands.every((brand) => Object.hasOwn(images, brand))
  )
    return false;

  const ids = new Set();
  for (const slot of vehicles) {
    if (
      !only(slot, ["id", "label"]) ||
      !slotId(slot.id) ||
      ids.has(slot.id) ||
      !label(slot.label)
    )
      return false;
    ids.add(slot.id);
  }
  const vehicleSlots = new Set(ids);
  for (const slot of companies) {
    if (
      !only(slot, ["id", "label", "builtin"]) ||
      !slotId(slot.id) ||
      ids.has(slot.id) ||
      !label(slot.label) ||
      (slot.builtin !== undefined &&
        slot.builtin !== "" &&
        !(slot.id === "letterhead" && slot.builtin === "company"))
    )
      return false;
    ids.add(slot.id);
  }
  for (const id of removed) {
    if (!slotId(id) || ids.has(id)) return false;
    ids.add(id);
  }

  const targets = new Set(brands);
  for (const model of models) {
    if (
      !only(model, ["id", "brand", "name", "aliases"]) ||
      typeof model.id !== "string" ||
      !/^car-[a-zA-Z0-9_-]{1,96}$/.test(model.id) ||
      !brands.includes(model.brand) ||
      !label(model.name) ||
      !Array.isArray(model.aliases) ||
      model.aliases.length > 100 ||
      !model.aliases.every(label)
    )
      return false;
    const key = "car:" + model.id;
    if (targets.has(key) || !Object.hasOwn(images, key)) return false;
    targets.add(key);
  }
  return Object.entries(images).every(
    ([target, slots]) =>
      targets.has(target) &&
      record(slots) &&
      Object.entries(slots).every(
        ([id, src]) => vehicleSlots.has(id) && validSource(src),
      ),
  );
}

export function applyImageLibrary(config, library) {
  for (const key of registryKeys) config[key] = library[key];
  config.imageSeparationVersion = 1;
}
