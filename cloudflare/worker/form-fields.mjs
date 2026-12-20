import { AuthError } from "./auth.mjs";
export function formFields(source, strictPhoto = true) {
  const keys = (
    "printCompanyId contractType contractDate buyer buyerPhone buyerId buyerIdDate buyerIdFrom buyerAddress district street house " +
    "guarantor guarantorId guarantorIdDate guarantorIdFrom guarantorAddress guarantorPhone guarantorDistrict guarantorStreet guarantorHouse " +
    "externalSellerCompany externalBuyerCompany externalSeller externalSellerAddress externalSellerPhone externalSellerId externalBuyer externalBuyerAddress externalBuyerPhone externalBuyerId externalKeys externalPurchaseDate externalWaiverDate " +
    "oldCar oldVin oldModel oldColor oldMileage oldPlate cashSplit car brand color model plate mileage vin total deposit firstDate payment count intervalMonths phaseEnabled phaseCount phasePayment phaseSecondCount " +
    "firstAuto agencyChoice exchangeOldDebt formSellerId formFees formInstallmentNote cashReceived cashDueDate cashTransferNote exchangeManual exchangePayer exchangePaymentNote warrantyYears noWarranty notes"
  ).split(" ");
  const data = {};
  if (source.customerPhoto) {
    if (
      typeof source.customerPhoto === "string" &&
      source.customerPhoto.length <= 200000 &&
      /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(
        source.customerPhoto,
      )
    ) {
      data.customerPhoto = source.customerPhoto;
    } else if (strictPhoto) {
      throw new AuthError(400, "اختر صورة زبون صالحة وأعد المحاولة.");
    }
  }
  for (const key of keys) {
    const v = source[key];
    if (
      typeof v === "string" ||
      typeof v === "boolean" ||
      typeof v === "number"
    )
      data[key] = v;
  }
  if (
    source.plateCompanyMode === "manual" ||
    source.plateCompanyMode === "auto"
  )
    data.plateCompanyMode = source.plateCompanyMode;
  for (const key of ["plateRegionOverride", "oldPlateRegionOverride"]) {
    if (
      typeof source[key] === "string" &&
      ["", "north", "baghdad", "other"].includes(source[key])
    )
      data[key] = source[key];
  }
  if (strictPhoto && source.formPhotos !== undefined) {
    if (!Array.isArray(source.formPhotos) || source.formPhotos.length > 24)
      throw new AuthError(400, "تسمح الاستمارة بأربع وعشرين صورة مرفقة.");
    data.formPhotos = source.formPhotos.map((item) => ({
      id: item?.id,
      kind: item?.kind,
    }));
  }
  if (
    source.bookValues &&
    typeof source.bookValues === "object" &&
    !Array.isArray(source.bookValues)
  ) {
    data.bookValues = Object.fromEntries(
      Object.entries(source.bookValues).filter(
        ([k, v]) =>
          /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(k) &&
          !Object.hasOwn(Object.prototype, k) &&
          ["string", "number", "boolean"].includes(typeof v),
      ),
    );
  }
  for (const key of ["extras", "cashPayments"]) {
    const rows = source[key];
    if (!Array.isArray(rows)) continue;
    data[key] = rows
      .slice(0, 4)
      .map((r) => ({
        amount: String(r?.amount ?? ""),
        date: String(r?.date ?? ""),
        label: String(r?.label ?? "دفعة"),
        enabled: !!r?.amount,
      }));
  }
  return data;
}
