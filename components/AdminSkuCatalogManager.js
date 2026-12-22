"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "react-hot-toast";
import { formatInventoryBatchCode, parseInventoryBatchCode } from "@/libs/inventory-batch-codes";
import {
  DEFAULT_SKU_MAX_ORDER_QUANTITY,
  getSkuMaximumOrderQuantity,
  MAX_SKU_ORDER_QUANTITY,
} from "@/libs/order-quantity";
import { normalizeSkuEditorNumbers } from "@/libs/sku-editor-numbers";
import { addDaysToDateKey, getDateKeyInIndia, parseDateKeyToIstDate } from "@/libs/subscription-schedule";

const createEmptySkuForm = () => ({
  id: "",
  sku: "",
  name: "",
  notes: "",
  category: "other",
  imageUrl: "",
  shortDescription: "",
  ingredientsLabel: "",
  benefits: "",
  leadTimeDays: 0,
  displayOrder: 0,
  packLabel: "",
  unitPrice: 0,
  hsnCode: "",
  gstRate: 0,
  status: "active",
  isSeasonal: false,
  recurringCutoffDate: "",
  inventoryTrackingEnabled: false,
  inventoryOnly: false,
  maximumOrderQuantity: "",
  inventoryOnHand: 0,
  inventoryReserved: 0,
  inventoryBatchPrefix: "",
  inventoryAvailable: null,
  inventoryShortfall: 0,
  inventoryAvailability: "made_to_order",
});

const CATEGORY_OPTIONS = [
  { value: "kanji", label: "Kanji" },
  { value: "sparkle", label: "Sparkle" },
  { value: "pickles", label: "Pickles" },
  { value: "gift_packs", label: "Gift Packs" },
  { value: "subscriptions", label: "Subscriptions" },
  { value: "custom_orders", label: "Custom Orders" },
  { value: "other", label: "Other" },
];

const SKU_AUTOSAVE_DELAY_MS = 500;
const DEFAULT_DISCARD_AFTER_DAYS = 14;
const SKU_EDITABLE_FIELDS = [
  "name", "notes", "category", "imageUrl", "shortDescription", "ingredientsLabel",
  "benefits", "leadTimeDays", "displayOrder", "packLabel", "unitPrice", "hsnCode",
  "gstRate", "status", "isSeasonal", "recurringCutoffDate", "maximumOrderQuantity", "inventoryBatchPrefix",
];
const SKU_INVENTORY_FIELDS = [
  "inventoryTrackingEnabled", "inventoryOnly", "inventoryOnHand", "inventoryReserved",
  "inventoryAvailable", "inventoryShortfall", "inventoryAvailability",
];
const INVENTORY_SUCCESS_MESSAGES = {
  disable: "Inventory tracking disabled.",
  enable: "Inventory tracking enabled.",
  add_batch: "Batch added to inventory.",
  batch_existing_stock: "Existing stock recorded as a dated batch.",
  date_batch: "Batch dates verified.",
  update_discard_date: "Discard date updated.",
  rename_batch: "Batch number updated.",
  delete_batch: "Batch deleted.",
  enable_inventory_only: "Order stock limit updated.",
  disable_inventory_only: "Order stock limit updated.",
  set_on_hand: "On-hand inventory updated.",
};
const SAVE_TOAST_OPTIONS = {
  id: "sku-save",
  position: "top-center",
  duration: 1800,
  style: { fontSize: "12px", padding: "5px 9px" },
};

const getSeasonalFields = ({ isSeasonal, recurringCutoffDate }) => ({
  isSeasonal,
  skuType: isSeasonal ? "seasonal" : "perennial",
  recurringCutoffDate: isSeasonal ? String(recurringCutoffDate || "").trim() : "",
});

const hydrateSkuForm = (skuItem = {}) => ({
  id: skuItem.id || "",
  sku: skuItem.sku || "",
  name: skuItem.name || "",
  notes: skuItem.notes || "",
  category: skuItem.category || "other",
  imageUrl: skuItem.imageUrl || "",
  shortDescription: skuItem.shortDescription || "",
  ingredientsLabel: skuItem.ingredientsLabel || "",
  benefits: skuItem.benefits || "",
  leadTimeDays: Number(skuItem.leadTimeDays || 0),
  displayOrder: Number(skuItem.displayOrder || 0),
  packLabel: skuItem.packLabel || "",
  unitPrice: Number(skuItem.unitPrice || 0),
  hsnCode: skuItem.hsnCode || "",
  gstRate: Number(skuItem.gstRate || 0),
  status: skuItem.status || "active",
  isSeasonal: skuItem.isSeasonal === true || skuItem.skuType === "seasonal",
  recurringCutoffDate: String(skuItem.recurringCutoffDate || "").trim(),
  inventoryTrackingEnabled: skuItem.inventoryTrackingEnabled === true,
  inventoryOnly: skuItem.inventoryOnly === true,
  maximumOrderQuantity: skuItem.maximumOrderQuantity ?? "",
  inventoryOnHand: Number(skuItem.inventoryOnHand || 0),
  inventoryReserved: Number(skuItem.inventoryReserved || 0),
  inventoryBatchPrefix: String(skuItem.inventoryBatchPrefix || ""),
  inventoryAvailable:
    skuItem.inventoryAvailable === null || skuItem.inventoryAvailable === undefined
      ? null
      : Number(skuItem.inventoryAvailable || 0),
  inventoryShortfall: Number(skuItem.inventoryShortfall || 0),
  inventoryAvailability: skuItem.inventoryAvailability || "made_to_order",
});

const getDefaultSeasonalCutoffDate = (now = new Date()) => {
  const next = new Date(now);
  next.setMonth(next.getMonth() + 3);
  return next.toISOString().slice(0, 10);
};

const getDefaultDiscardDate = (productionDate) => addDaysToDateKey(productionDate, DEFAULT_DISCARD_AFTER_DAYS);

export default function AdminSkuCatalogManager({ embedded = false }) {
  const [skuCatalog, setSkuCatalog] = useState([]);
  const [skuForm, setSkuForm] = useState(createEmptySkuForm);
  const skuFormRef = useRef(skuForm);
  const skuDraftsRef = useRef(new Map());
  const [skuSaveStatuses, setSkuSaveStatuses] = useState({});
  const [isLoading, setIsLoading] = useState(true);
  const [isCreating, setIsCreating] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isSavingInventory, setIsSavingInventory] = useState(false);
  const [inventoryOnHandInput, setInventoryOnHandInput] = useState(0);
  const [inventoryNote, setInventoryNote] = useState("");
  const [inventoryCorrectionNote, setInventoryCorrectionNote] = useState("");
  const [inventoryMovements, setInventoryMovements] = useState([]);
  const [inventoryBatches, setInventoryBatches] = useState([]);
  const [inventoryBatchSummary, setInventoryBatchSummary] = useState({
    batchedOnHand: 0,
    legacyUnbatchedOnHand: 0,
  });
  const [inventoryBatchSequence, setInventoryBatchSequence] = useState("");
  const [inventoryBatchQuantity, setInventoryBatchQuantity] = useState("");
  const [inventoryProductionDate, setInventoryProductionDate] = useState(() => getDateKeyInIndia());
  const [inventoryDiscardDateOverride, setInventoryDiscardDateOverride] = useState(null);
  const [verifiedBatchDates, setVerifiedBatchDates] = useState({});
  const [batchDiscardDates, setBatchDiscardDates] = useState({});
  const [batchExistingStock, setBatchExistingStock] = useState(false);
  const [batchEdit, setBatchEdit] = useState(null);
  const [batchActionError, setBatchActionError] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const editorRef = useRef(null);
  const batchNumberInputRef = useRef(null);
  const editingBatchId = batchEdit?.id;
  const skuSaveStatus = skuSaveStatuses[skuForm.id];
  const canChangeProduct = !isLoading && !isCreating && !isDeleting && !isSavingInventory && !isUploadingImage;
  const today = getDateKeyInIndia();
  const batchSymbol = skuForm.inventoryBatchPrefix;
  const hasValidBatchSymbol = /^[A-Z0-9]{4}$/.test(batchSymbol);
  const savedBatchSymbol = skuCatalog.find((item) => item.id === skuForm.id)?.inventoryBatchPrefix || "";
  const inFlightBatchSymbol = skuDraftsRef.current.get(skuForm.id)?.inFlight?.inventoryBatchPrefix;
  const isBatchSymbolPending = hasValidBatchSymbol && (
    batchSymbol !== savedBatchSymbol ||
    (inFlightBatchSymbol !== undefined && inFlightBatchSymbol !== batchSymbol)
  );
  const batchYearMonth =
    inventoryProductionDate <= today && parseDateKeyToIstDate(inventoryProductionDate)
      ? inventoryProductionDate.slice(2, 7)
      : "";
  const batchCodePrefix = `${batchSymbol || "SKU"}-${batchYearMonth || "YY-MM"}-`;
  const inventoryDiscardDate = inventoryDiscardDateOverride ?? getDefaultDiscardDate(inventoryProductionDate);

  useEffect(() => {
    batchNumberInputRef.current?.focus();
  }, [editingBatchId]);

  const replaceSkuForm = useCallback((nextSku) => {
    skuFormRef.current = nextSku;
    setSkuForm(nextSku);
  }, []);

  const loadSkuForm = useCallback((skuItem) => {
    const draft = skuDraftsRef.current.get(skuItem.id);
    replaceSkuForm({ ...hydrateSkuForm(skuItem), ...draft?.inFlight, ...draft?.pending });
  }, [replaceSkuForm]);

  const setSkuSaveStatus = useCallback((id, status) => {
    setSkuSaveStatuses((current) => ({ ...current, [id]: status }));
  }, []);

  const saveSkuDraft = useCallback(async function saveSkuDraft(id, keepalive = false) {
    const draft = skuDraftsRef.current.get(id);
    if (!draft || draft.inFlight || !Object.keys(draft.pending).length) return;

    window.clearTimeout(draft.timer);
    draft.timer = null;
    const submitted = draft.pending;
    draft.pending = {};
    draft.inFlight = submitted;
    setSkuSaveStatus(id, { saving: true });

    let saveError = "";
    try {
      const response = await fetch(`/api/admin/skus/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(submitted),
        keepalive,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save product.");

      // Keep derived inventory data and update only the fields this save changed.
      const saved = Object.fromEntries(Object.keys(submitted)
        .filter((field) => Object.hasOwn(data.sku, field))
        .map((field) => [field, data.sku[field]]));
      if (Object.hasOwn(submitted, "isSeasonal")) saved.isSeasonal = data.sku.skuType === "seasonal";
      if (saved.category) saved.categoryLabel = CATEGORY_OPTIONS.find((option) => option.value === saved.category)?.label;
      setSkuCatalog((current) => current.map((item) => item.id === id ? { ...item, ...saved } : item));
    } catch (error) {
      saveError = error.message || "Could not save product.";
    } finally {
      const hasNewEdits = Object.keys(draft.pending).length > 0;
      if (saveError) draft.pending = { ...submitted, ...draft.pending };
      draft.inFlight = null;

      if (hasNewEdits) {
        if (draft.timer === null) void saveSkuDraft(id, keepalive);
      } else if (saveError) {
        setSkuSaveStatus(id, { error: saveError });
        toast.error(saveError, { ...SAVE_TOAST_OPTIONS, duration: 4000 });
      } else {
        skuDraftsRef.current.delete(id);
        setSkuSaveStatus(id, null);
        toast("Product saved", { ...SAVE_TOAST_OPTIONS, icon: "✓" });
      }
    }
  }, [setSkuSaveStatus]);

  const editSkuForm = (update) => {
    const current = skuFormRef.current;
    const next = update(current);
    replaceSkuForm(next);
    if (!next.id) return;

    const changes = Object.fromEntries(SKU_EDITABLE_FIELDS
      .filter((field) => next[field] !== current[field])
      .map((field) => [field, next[field]]));
    if (!Object.keys(changes).length) return;
    if (Object.hasOwn(changes, "isSeasonal") || Object.hasOwn(changes, "recurringCutoffDate")) {
      Object.assign(changes, getSeasonalFields(next));
    }

    const draft = skuDraftsRef.current.get(next.id) || { pending: {}, inFlight: null, timer: null };
    skuDraftsRef.current.set(next.id, draft);
    Object.assign(draft.pending, changes);
    setSkuSaveStatus(next.id, { saving: true });
    window.clearTimeout(draft.timer);
    draft.timer = window.setTimeout(() => {
      draft.timer = null;
      void saveSkuDraft(next.id);
    }, SKU_AUTOSAVE_DELAY_MS);
  };

  useEffect(() => {
    const flushQueuedSaves = (keepalive = false) => {
      for (const [id, draft] of skuDraftsRef.current) {
        if (draft.timer === null) continue;
        window.clearTimeout(draft.timer);
        draft.timer = null;
        void saveSkuDraft(id, keepalive);
      }
    };

    const flushOnPageHide = () => flushQueuedSaves(true);
    window.addEventListener("pagehide", flushOnPageHide);
    return () => {
      window.removeEventListener("pagehide", flushOnPageHide);
      flushQueuedSaves();
    };
  }, [saveSkuDraft]);

  const activeCount = useMemo(
    () => skuCatalog.filter((item) => item.status === "active").length,
    [skuCatalog]
  );

  const refreshData = useCallback(async (preferredSkuId = "", options = {}) => {
    const showLoader = options.showLoader !== false;

    if (showLoader) {
      setIsLoading(true);
    }
    setError("");

    try {
      const response = await fetch("/api/admin/skus", { cache: "no-store" });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not load products.");
      }

      const nextCatalog = data.skuCatalog || [];
      setSkuCatalog(nextCatalog);

      if (!nextCatalog.length) {
        replaceSkuForm(createEmptySkuForm());
        return;
      }

      if (preferredSkuId) {
        const nextSku = nextCatalog.find((item) => item.id === preferredSkuId);
        if (nextSku) {
          loadSkuForm(nextSku);
          return;
        }
      }

      const first = nextCatalog[0];
      loadSkuForm(first);
    } catch (loadError) {
      setError(loadError.message || "Could not load products.");
    } finally {
      if (showLoader) {
        setIsLoading(false);
      }
    }
  }, [loadSkuForm, replaceSkuForm]);

  useEffect(() => {
    refreshData("");
  }, [refreshData]);

  useEffect(() => {
    if (!skuForm.id) {
      setInventoryMovements([]);
      setInventoryBatches([]);
      setInventoryBatchSummary({ batchedOnHand: 0, legacyUnbatchedOnHand: 0 });
      return;
    }

    let active = true;
    fetch(`/api/admin/skus/${skuForm.id}/inventory`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load inventory.");
        if (!active) return;
        setInventoryMovements(data.movements || []);
        setInventoryBatches(data.batches || []);
        setInventoryBatchSummary(
          data.batchSummary || { batchedOnHand: 0, legacyUnbatchedOnHand: 0 }
        );
        setInventoryOnHandInput(Number(data.sku?.inventoryOnHand || 0));
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || "Could not load inventory.");
      });

    return () => {
      active = false;
    };
  }, [skuForm.id]);

  const selectSku = (skuItem) => {
    if (skuForm.id === skuItem.id) return;
    setError("");
    setMessage("");
    loadSkuForm(skuItem);
    setInventoryOnHandInput(Number(skuItem.inventoryOnHand || 0));
    setInventoryMovements([]);
    setInventoryBatches([]);
    setInventoryBatchSummary({ batchedOnHand: 0, legacyUnbatchedOnHand: 0 });
    setInventoryBatchSequence("");
    setInventoryBatchQuantity("");
    setInventoryProductionDate(getDateKeyInIndia());
    setInventoryDiscardDateOverride(null);
    setBatchExistingStock(false);
    setVerifiedBatchDates({});
    setBatchDiscardDates({});
    setBatchEdit(null);
    setBatchActionError("");
    setInventoryNote("");
    setInventoryCorrectionNote("");

  };

  const startNewSku = () => {
    setError("");
    setMessage("");
    replaceSkuForm(createEmptySkuForm());
    setInventoryOnHandInput(0);
    setInventoryMovements([]);
    setInventoryBatches([]);
    setInventoryBatchSummary({ batchedOnHand: 0, legacyUnbatchedOnHand: 0 });
    setInventoryBatchSequence("");
    setInventoryBatchQuantity("");
    setInventoryProductionDate(getDateKeyInIndia());
    setInventoryDiscardDateOverride(null);
    setBatchExistingStock(false);
    setVerifiedBatchDates({});
    setBatchDiscardDates({});
    setBatchEdit(null);
    setBatchActionError("");
    setInventoryNote("");
    setInventoryCorrectionNote("");
    window.requestAnimationFrame(() => {
      editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const updateInventory = async (action, batch, nextBatchCode) => {
    if (!skuForm.id || isSavingInventory) return;

    if (
      action === "disable" &&
      !window.confirm(
        "Switch this SKU back to made-to-order? This is allowed only after every active hold is cleared."
      )
    ) {
      return;
    }

    const isAddingBatch = action === "add_batch" || action === "batch_existing_stock";
    const isVerifyingBatch = action === "date_batch";
    const isUpdatingDiscardDate = action === "update_discard_date";
    const isManagingBatch = action === "rename_batch" || action === "delete_batch" || isUpdatingDiscardDate;
    if (isAddingBatch && isBatchSymbolPending) return;
    const enteredSequence = inventoryBatchSequence.trim();
    const batchCode = `${batchCodePrefix}${enteredSequence.padStart(2, "0")}`;
    const batchQuantity = Number(inventoryBatchQuantity);
    const productionDate = batch ? batch.productionDate || verifiedBatchDates[batch.id] || "" : inventoryProductionDate;
    const discardDate = batch
      ? batchDiscardDates[batch.id] ?? (batch.discardDate || getDefaultDiscardDate(productionDate))
      : inventoryDiscardDate;
    const hasValidDiscardDate = parseDateKeyToIstDate(discardDate) && discardDate > productionDate;
    if (isAddingBatch) {
      let error = "";
      if (!hasValidBatchSymbol) {
        error = "Enter a four-character SKU symbol using letters or numbers.";
      } else if (!batchYearMonth) {
        error = "Enter a valid production date on or before today.";
      } else if (!hasValidDiscardDate) {
        error = "Enter a valid discard date after the production date.";
      } else if (!/^\d{1,2}$/.test(enteredSequence) || !parseInventoryBatchCode(batchCode)) {
        error = "Enter a batch sequence from 01 to 99.";
      } else if (!Number.isSafeInteger(batchQuantity) || batchQuantity < 1) {
        error = "Batch quantity must be a whole number greater than zero.";
      }

      if (error) {
        setError(error);
        toast.error(error, { ...SAVE_TOAST_OPTIONS, duration: 4000 });
        return;
      }
    }

    if (isVerifyingBatch && (!parseDateKeyToIstDate(productionDate) || productionDate > today)) {
      setBatchActionError("Enter a valid production date on or before today.");
      return;
    }
    if ((isVerifyingBatch || isUpdatingDiscardDate) && !hasValidDiscardDate) {
      setBatchActionError("Enter a valid discard date after the production date.");
      return;
    }

    const onHand = Number(inventoryOnHandInput);
    if (action === "set_on_hand" && (String(inventoryOnHandInput).trim() === "" ||
      !Number.isSafeInteger(onHand) || onHand < 0 || onHand > skuForm.inventoryOnHand)) {
      const error = `Physical on-hand must be a whole number from 0 to ${skuForm.inventoryOnHand}.`;
      setError(error);
      toast.error(error, { ...SAVE_TOAST_OPTIONS, duration: 4000 });
      return;
    }

    setError("");
    setMessage("");
    setBatchActionError("");
    setIsSavingInventory(true);

    try {
      const response = await fetch(`/api/admin/skus/${skuForm.id}/inventory`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isManagingBatch ? {
          action,
          batchId: batch.id,
          batchCode: nextBatchCode,
          discardDate: isUpdatingDiscardDate ? discardDate : undefined,
        } : {
          action,
          onHand,
          batchCode: batch?.batchCode || (isAddingBatch ? batchCode : ""),
          productionDate,
          discardDate: isAddingBatch || isVerifyingBatch ? discardDate : undefined,
          quantity: batchQuantity,
          note: action === "set_on_hand" ? inventoryCorrectionNote : inventoryNote,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Could not update inventory.");
      }

      const nextSku = hydrateSkuForm(data.sku || {});
      const inventoryFields = Object.fromEntries(SKU_INVENTORY_FIELDS.map((field) => [field, nextSku[field]]));
      replaceSkuForm({ ...skuFormRef.current, ...inventoryFields });
      setSkuCatalog((current) =>
        current.map((item) =>
          item.id === nextSku.id ? { ...item, ...inventoryFields } : item
        )
      );
      setInventoryOnHandInput(Number(data.sku?.inventoryOnHand || 0));
      setInventoryMovements(data.movements || []);
      setInventoryBatches(data.batches || []);
      setInventoryBatchSummary(
        data.batchSummary || { batchedOnHand: 0, legacyUnbatchedOnHand: 0 }
      );
      if (!isManagingBatch) setInventoryNote("");
      if (action === "rename_batch") setBatchEdit(null);
      if (isVerifyingBatch || isUpdatingDiscardDate || action === "delete_batch") clearBatchDiscardDate(batch.id);
      if (action === "set_on_hand") {
        setInventoryCorrectionNote("");
      }
      if (isAddingBatch) {
        setInventoryBatchSequence("");
        setInventoryBatchQuantity("");
        setInventoryProductionDate(getDateKeyInIndia());
        setInventoryDiscardDateOverride(null);
        setBatchExistingStock(false);
      }
      toast(
        INVENTORY_SUCCESS_MESSAGES[action],
        { ...SAVE_TOAST_OPTIONS, icon: "✓" }
      );
    } catch (inventoryError) {
      const errorMessage = inventoryError.message || "Could not update inventory.";
      if (isManagingBatch || isVerifyingBatch) setBatchActionError(errorMessage);
      else setError(errorMessage);
    } finally {
      setIsSavingInventory(false);
    }
  };

  const changeBatchDiscardDate = (id, date) => {
    setBatchDiscardDates((current) => ({ ...current, [id]: date }));
    setBatchActionError("");
  };

  const clearBatchDiscardDate = (id) => {
    setBatchDiscardDates((current) => {
      const dates = { ...current };
      delete dates[id];
      return dates;
    });
    setBatchActionError("");
  };

  const startBatchEdit = (batch) => {
    setBatchActionError("");
    setBatchEdit({
      id: batch.id,
      number: batch.displayBatchCode || formatInventoryBatchCode(batch.batchCode),
    });
  };

  const cancelBatchEdit = () => {
    setBatchEdit(null);
    setBatchActionError("");
  };

  const saveBatchNumber = (batch) => {
    if (batchEdit?.id !== batch.id) return;

    const number = batchEdit.number.trim().toUpperCase();
    if (!/^[A-Z0-9]{4}(?:-\d{2}-\d{2}-\d{2}|\d{6})$/.test(number) || !parseInventoryBatchCode(number)) {
      setBatchActionError("Enter a batch number in the format SSSS-YY-MM-NN.");
      return;
    }

    const batchCode = formatInventoryBatchCode(number);
    if (batchCode === formatInventoryBatchCode(batch.batchCode)) {
      cancelBatchEdit();
      return;
    }
    void updateInventory("rename_batch", batch, batchCode);
  };

  const deleteBatch = (batch) => {
    if (isSavingInventory || !batch.canDelete) return;

    const batchCode = batch.displayBatchCode || formatInventoryBatchCode(batch.batchCode);
    const quantity = Number(batch.quantityRemaining || 0);
    if (!window.confirm(`Delete batch ${batchCode}? This removes ${quantity} ${quantity === 1 ? "unit" : "units"} from on-hand stock.`)) return;
    void updateInventory("delete_batch", batch);
  };

  const onSave = async (event) => {
    event.preventDefault();
    if (skuForm.id) {
      await saveSkuDraft(skuForm.id);
      return;
    }
    if (!canChangeProduct) return;

    setError("");
    setMessage("");
    setIsCreating(true);

    try {
      const response = await fetch("/api/admin/skus", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...skuForm,
          ...normalizeSkuEditorNumbers(skuForm),
          ...getSeasonalFields(skuForm),
        }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not save product.");
      }

      await refreshData(data.sku?.id, { showLoader: false });
      toast("Product created", { ...SAVE_TOAST_OPTIONS, icon: "✓" });
    } catch (saveError) {
      const error = saveError.message || "Could not save product.";
      setError(error);
      toast.error(error, { ...SAVE_TOAST_OPTIONS, duration: 4000 });
    } finally {
      setIsCreating(false);
    }
  };

  const onDelete = async () => {
    if (!skuForm.id || !canChangeProduct || skuSaveStatus?.saving) {
      return;
    }

    const confirmed = window.confirm(
      "Delete this product permanently? This cannot be undone."
    );

    if (!confirmed) {
      return;
    }

    setError("");
    setMessage("");
    setIsDeleting(true);

    try {
      const response = await fetch(`/api/admin/skus/${skuForm.id}`, {
        method: "DELETE",
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not delete product.");
      }

      skuDraftsRef.current.delete(skuForm.id);
      setSkuSaveStatus(skuForm.id, null);
      await refreshData("", { showLoader: false });
      setMessage("Product deleted.");
    } catch (deleteError) {
      setError(deleteError.message || "Could not delete product.");
    } finally {
      setIsDeleting(false);
    }
  };

  const onUploadImage = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) {
      return;
    }

    setError("");
    setMessage("");
    setIsUploadingImage(true);

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("sku", skuForm.sku || skuForm.name || "product");

      const response = await fetch("/api/admin/skus/upload-image", {
        method: "POST",
        body: formData,
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not upload image.");
      }

      editSkuForm((current) => ({ ...current, imageUrl: data.url || "" }));
      if (!skuForm.id) setMessage("Image uploaded.");
    } catch (uploadError) {
      setError(uploadError.message || "Could not upload image.");
    } finally {
      setIsUploadingImage(false);
    }
  };

  const content = (
    <>
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold">Products</h2>
          <p className="text-sm opacity-75">
            Manage your full product catalog and mark seasonal items.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="badge badge-outline">{activeCount} active</div>
          <button type="button" className="btn btn-outline" disabled={!canChangeProduct} onClick={startNewSku}>
            New product
          </button>
        </div>
      </div>
      )}

      {embedded && (
        <div className="flex justify-end">
          <button type="button" className="btn btn-outline" disabled={!canChangeProduct} onClick={startNewSku}>
            New product
          </button>
        </div>
      )}

      {isLoading ? (
        <div className={`${embedded ? "mt-3" : "mt-4"} rounded-2xl bg-base-200 p-4 text-sm opacity-70`}>Loading products...</div>
      ) : (
        <div className="mt-5 grid gap-6 lg:grid-cols-[340px_minmax(0,1fr)]">
          <aside className="space-y-3">
            {skuCatalog.length === 0 ? (
              <div className="rounded-2xl bg-base-200 p-4 text-sm opacity-75">
                No products yet. Create your first product.
              </div>
            ) : (
              skuCatalog.map((skuItem) => (
                <button
                  key={skuItem.id}
                  type="button"
                  disabled={!canChangeProduct}
                  className={`w-full rounded-2xl border p-4 text-left transition ${
                    skuForm.id === skuItem.id
                      ? "border-primary bg-primary/10"
                      : "border-base-300 bg-base-100 hover:border-primary/40"
                  }`}
                  onClick={() => selectSku(skuItem)}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-semibold">{skuItem.name}</div>
                      <div className="mt-1 text-xs uppercase tracking-[0.16em] opacity-60">
                        {skuItem.sku}
                      </div>
                    </div>
                    <div className={`badge ${skuItem.status === "archived" ? "badge-outline" : "badge-success"}`}>
                      {skuItem.status}
                    </div>
                  </div>
                  <div className="mt-2 text-xs uppercase tracking-[0.16em] opacity-70">
                    {skuItem.categoryLabel || "Other"} ·{" "}
                    {skuItem.isSeasonal === true || skuItem.skuType === "seasonal"
                      ? "seasonal"
                      : "perennial"}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {skuItem.packLabel && (
                      <div className="badge badge-outline">{skuItem.packLabel}</div>
                    )}
                    {Number(skuItem.leadTimeDays || 0) > 0 && (
                      <div className="badge badge-outline">
                        {Number(skuItem.leadTimeDays || 0)} day lead
                      </div>
                    )}
                    {Number(skuItem.displayOrder || 0) !== 0 && (
                      <div className="badge badge-outline">
                        Order {Number(skuItem.displayOrder || 0)}
                      </div>
                    )}
                    {skuItem.inventoryTrackingEnabled === true && (
                      <div
                        className={`badge ${
                          skuItem.inventoryAvailability === "sold_out"
                            ? "badge-error"
                            : skuItem.inventoryAvailability === "low_stock"
                              ? "badge-warning"
                              : "badge-info"
                        }`}
                      >
                        {Number(skuItem.inventoryAvailable || 0)} available
                      </div>
                    )}
                    {skuItem.inventoryOnly === true && (
                      <div className="badge badge-outline">
                        Limit {getSkuMaximumOrderQuantity(skuItem)} per order
                      </div>
                    )}
                  </div>
                  {(skuItem.isSeasonal === true || skuItem.skuType === "seasonal") &&
                    skuItem.recurringCutoffDate && (
                      <div className="mt-1 text-xs opacity-70">
                        Subscription end date: {skuItem.recurringCutoffDate}
                      </div>
                    )}
                  <div className="mt-2 text-sm opacity-75">
                    {skuItem.shortDescription || skuItem.notes || "No description yet."}
                  </div>
                  <div className="mt-3 text-sm font-medium">INR {Number(skuItem.unitPrice || 0).toFixed(2)}</div>
                  <div className="mt-1 text-xs opacity-70">
                    HSN {skuItem.hsnCode || "-"} · GST {Number(skuItem.gstRate || 0)}%
                  </div>
                </button>
              ))
            )}
          </aside>

          <form
            ref={editorRef}
            onSubmit={onSave}
            noValidate
            className="rounded-2xl border border-base-300 bg-base-200 p-4"
          >
            {skuSaveStatus?.error && (
              <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-error" role="alert">
                <span>{skuSaveStatus.error}</span>
                <button type="button" className="btn btn-ghost btn-xs" onClick={() => saveSkuDraft(skuForm.id)}>
                  Retry save
                </button>
              </div>
            )}
            <fieldset disabled={isCreating || isDeleting} className="grid min-w-0 gap-4 md:grid-cols-2">
              <label className="form-control w-full">
                <div className="label"><span className="label-text">SKU code</span></div>
                <input
                  className="input input-bordered"
                  disabled={Boolean(skuForm.id)}
                  value={skuForm.sku}
                  onChange={(event) =>
                    editSkuForm((current) => ({ ...current, sku: event.target.value.toUpperCase() }))
                  }
                />
              </label>
              <label className="form-control w-full">
                <div className="label"><span className="label-text">Status</span></div>
                <select
                  className="select select-bordered"
                  value={skuForm.status}
                  onChange={(event) =>
                    editSkuForm((current) => ({ ...current, status: event.target.value }))
                  }
                >
                  <option value="active">Active</option>
                  <option value="archived">Archived</option>
                </select>
              </label>

              <label className="label mt-2 cursor-pointer justify-start gap-3 md:col-span-2">
                <input
                  type="checkbox"
                  className="toggle toggle-sm"
                  checked={skuForm.isSeasonal === true}
                  onChange={(event) =>
                    editSkuForm((current) => {
                      const nextIsSeasonal = event.target.checked;

                      return {
                        ...current,
                        isSeasonal: nextIsSeasonal,
                        recurringCutoffDate:
                          nextIsSeasonal && !String(current.recurringCutoffDate || "").trim()
                            ? getDefaultSeasonalCutoffDate()
                            : current.recurringCutoffDate,
                      };
                    })
                  }
                />
                <span className="label-text">Seasonal item</span>
              </label>
              {skuForm.isSeasonal && (
                <label className="form-control w-full md:col-span-2">
                  <div className="label items-center">
                    <span className="label-text">Subscription end date</span>
                    <span
                      className="ml-2 cursor-help rounded-full border border-base-300 px-2 py-0.5 text-xs opacity-70"
                      title="Seasonal products can be included in subscriptions only for deliveries before this date."
                    >
                      ?
                    </span>
                  </div>
                  <input
                    type="date"
                    className="input input-bordered"
                    value={skuForm.recurringCutoffDate || ""}
                    onChange={(event) =>
                      editSkuForm((current) => ({
                        ...current,
                        recurringCutoffDate: event.target.value,
                      }))
                    }
                  />
                  <div className="label">
                    <span className="label-text-alt">
                      Last date before which this seasonal product can be delivered in a subscription.
                    </span>
                  </div>
                </label>
              )}

              <div className="rounded-2xl border border-base-300 bg-base-100 p-4 md:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold">Inventory</div>
                    <div className="mt-1 text-xs opacity-70">
                      Verified batches are available until their discard date.
                    </div>
                  </div>
                  <label className="label cursor-pointer gap-3 py-0">
                    <span className="label-text">
                      {skuForm.inventoryTrackingEnabled ? "Tracked" : "Made to order"}
                    </span>
                    <input
                      type="checkbox"
                      className="toggle toggle-primary"
                      checked={skuForm.inventoryTrackingEnabled === true}
                      disabled={!skuForm.id || isSavingInventory}
                      onChange={(event) =>
                        updateInventory(event.target.checked ? "enable" : "disable")
                      }
                    />
                  </label>
                </div>

                {!skuForm.id && (
                  <div className="mt-4 rounded-xl bg-base-200 p-3 text-sm opacity-75">
                    Create the product first, then enable inventory tracking and enter its opening stock.
                  </div>
                )}

                {skuForm.id && skuForm.inventoryTrackingEnabled && (
                  <label className="label mt-3 cursor-pointer justify-start gap-3">
                    <input
                      type="checkbox"
                      className="toggle toggle-sm toggle-primary"
                      checked={skuForm.inventoryOnly}
                      disabled={isSavingInventory}
                      onChange={(event) => updateInventory(event.target.checked ? "enable_inventory_only" : "disable_inventory_only")}
                    />
                    <span className="label-text">Inventory only. Limit orders to stock and exclude this SKU from subscriptions.</span>
                  </label>
                )}

                <div className="form-control mt-3 w-full max-w-sm">
                  <label htmlFor="sku-max-order-quantity" className="label label-text">
                    Maximum units per order
                  </label>
                  <input
                    id="sku-max-order-quantity"
                    type="text"
                    inputMode="numeric"
                    placeholder={String(DEFAULT_SKU_MAX_ORDER_QUANTITY)}
                    aria-describedby="sku-max-order-quantity-help"
                    className="input input-bordered"
                    disabled={isSavingInventory}
                    value={skuForm.maximumOrderQuantity}
                    onChange={(event) => editSkuForm((current) => ({ ...current, maximumOrderQuantity: event.target.value }))}
                  />
                  <p id="sku-max-order-quantity-help" className="mt-1 text-xs opacity-75">
                    Enter a whole number from 1 to {MAX_SKU_ORDER_QUANTITY}, or leave blank for the default of {DEFAULT_SKU_MAX_ORDER_QUANTITY} units.
                    {skuForm.inventoryOnly && " Customers can order up to this limit or the eligible stock available, whichever is lower."}
                  </p>
                </div>

                {skuForm.id && (
                  <>
                    {skuForm.inventoryTrackingEnabled && (
                      <div className="mt-4 grid gap-3 sm:grid-cols-4">
                        <div className="rounded-xl bg-base-200 p-3">
                          <div className="text-xs uppercase tracking-[0.14em] opacity-60">On hand</div>
                          <div className="mt-1 text-xl font-semibold">{skuForm.inventoryOnHand}</div>
                        </div>
                        <div className="rounded-xl bg-base-200 p-3">
                          <div className="text-xs uppercase tracking-[0.14em] opacity-60">Reserved</div>
                          <div className="mt-1 text-xl font-semibold">{skuForm.inventoryReserved}</div>
                        </div>
                        <div className="rounded-xl bg-base-200 p-3">
                          <div className="text-xs uppercase tracking-[0.14em] opacity-60">Eligible stock available</div>
                          <div className="mt-1 text-xl font-semibold">{skuForm.inventoryAvailable ?? 0}</div>
                        </div>
                        <div className={`rounded-xl p-3 ${skuForm.inventoryShortfall > 0 ? "bg-error/15" : "bg-base-200"}`}>
                          <div className="text-xs uppercase tracking-[0.14em] opacity-60">Shortfall</div>
                          <div className="mt-1 text-xl font-semibold">{skuForm.inventoryShortfall}</div>
                        </div>
                      </div>
                    )}

                    {skuForm.inventoryTrackingEnabled &&
                      inventoryBatchSummary.legacyUnbatchedOnHand > 0 && (
                        <div className="mt-3 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
                          {inventoryBatchSummary.legacyUnbatchedOnHand} existing unit
                          {inventoryBatchSummary.legacyUnbatchedOnHand === 1 ? " is" : "s are"}{" "}
                          unbatched stock and unavailable to order. Use the form below to record a batch with verified production and discard dates.
                        </div>
                      )}

                    {skuForm.inventoryTrackingEnabled ? (
                      <>
                        <div className="mt-4 rounded-xl border border-base-300 bg-base-200/60 p-4">
                          <div className="font-medium">Add inventory batch</div>
                          <div className="mt-1 text-xs opacity-70">
                            Use a four-character SKU symbol for future batches. The batch year and month come from the production date.
                            {" "}<span id="inventory-batch-sequence-help">Enter a sequence from 01 to 99. Single digits get a leading zero.</span>
                          </div>
                          {inventoryBatchSummary.legacyUnbatchedOnHand > 0 && (
                            <label className="label mt-2 cursor-pointer justify-start gap-3">
                              <input
                                type="checkbox"
                                className="checkbox checkbox-sm"
                                checked={batchExistingStock}
                                disabled={isSavingInventory}
                                onChange={(event) => {
                                  const recordExisting = event.target.checked;
                                  setBatchExistingStock(recordExisting);
                                  setInventoryProductionDate(recordExisting ? "" : getDateKeyInIndia());
                                  setInventoryDiscardDateOverride(null);
                                }}
                              />
                              <span className="label-text">Record existing unbatched stock without increasing on-hand quantity</span>
                            </label>
                          )}
                          <div className="mt-3 grid gap-3 sm:grid-cols-2 md:items-end">
                            <label className="form-control">
                              <div className="label py-1">
                                <span className="label-text">SKU symbol</span>
                              </div>
                              <input
                                type="text"
                                inputMode="text"
                                maxLength={4}
                                className="input input-bordered font-mono uppercase"
                                value={batchSymbol}
                                placeholder="PPSP"
                                disabled={isSavingInventory}
                                onChange={(event) => {
                                  const symbol = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
                                  editSkuForm((current) => ({ ...current, inventoryBatchPrefix: symbol }));
                                }}
                              />
                            </label>
                            <label className="form-control">
                              <span className="label label-text">Production date</span>
                              <input
                                type="date"
                                max={today}
                                aria-required="true"
                                value={inventoryProductionDate}
                                className="input input-bordered"
                                disabled={isSavingInventory}
                                onChange={(event) => setInventoryProductionDate(event.target.value)}
                              />
                            </label>
                            <label className="form-control">
                              <span className="label label-text">Discard date</span>
                              <input
                                type="date"
                                min={addDaysToDateKey(inventoryProductionDate, 1)}
                                aria-required="true"
                                aria-describedby="inventory-discard-date-help"
                                value={inventoryDiscardDate}
                                className="input input-bordered"
                                disabled={isSavingInventory}
                                onChange={(event) => setInventoryDiscardDateOverride(event.target.value)}
                              />
                            </label>
                            <div className="form-control">
                              <label htmlFor="inventory-batch-sequence" className="label label-text py-1">
                                Batch sequence
                              </label>
                              <div className="join w-full">
                                <span id="inventory-batch-code-prefix" className="input input-bordered join-item flex items-center bg-base-200 font-mono">
                                  {batchCodePrefix}
                                </span>
                                <input
                                  id="inventory-batch-sequence"
                                  type="text"
                                  inputMode="numeric"
                                  aria-describedby="inventory-batch-code-prefix inventory-batch-sequence-help"
                                  className="input input-bordered join-item min-w-0 flex-1 font-mono"
                                  value={inventoryBatchSequence}
                                  placeholder="NN"
                                  disabled={isSavingInventory}
                                  onChange={(event) => setInventoryBatchSequence(event.target.value)}
                                />
                              </div>
                            </div>
                            <label className="form-control">
                              <div className="label py-1">
                                <span className="label-text">Quantity</span>
                              </div>
                              <input
                                type="text"
                                inputMode="numeric"
                                className="input input-bordered"
                                value={inventoryBatchQuantity}
                                placeholder="0"
                                disabled={isSavingInventory}
                                onChange={(event) => setInventoryBatchQuantity(event.target.value)}
                              />
                            </label>
                            <label className="form-control">
                              <div className="label py-1">
                                <span className="label-text">Batch note (optional)</span>
                              </div>
                              <input
                                className="input input-bordered"
                                value={inventoryNote}
                                placeholder="Production run, sheet reference..."
                                disabled={isSavingInventory}
                                onChange={(event) => setInventoryNote(event.target.value)}
                              />
                            </label>
                            <p id="inventory-discard-date-help" className="self-center text-xs opacity-70">
                              Defaults to {DEFAULT_DISCARD_AFTER_DAYS} days after production. Stock is unavailable from the discard date.
                            </p>
                            <button
                              type="button"
                              className="btn btn-primary"
                              disabled={isSavingInventory || isBatchSymbolPending}
                              onClick={() => updateInventory(batchExistingStock ? "batch_existing_stock" : "add_batch")}
                            >
                              {isSavingInventory
                                ? "Saving..."
                                : isBatchSymbolPending
                                  ? skuSaveStatus?.error ? "Save SKU symbol first" : "Saving SKU symbol…"
                                  : batchExistingStock ? "Record existing batch" : "Add batch"}
                            </button>
                          </div>
                        </div>

                        <details className="mt-4 rounded-xl border border-base-300 p-3">
                          <summary className="cursor-pointer text-sm font-medium">
                            Correct physical stock downwards
                          </summary>
                          <p className="mt-2 text-xs opacity-70">
                            Use this only for damage or stocktake corrections. New stock must be added as a batch.
                          </p>
                          <div className="mt-3 grid gap-3 md:grid-cols-[180px_minmax(0,1fr)_auto] md:items-end">
                            <label className="form-control">
                              <div className="label py-1">
                                <span className="label-text">Physical on-hand</span>
                              </div>
                              <input
                                type="text"
                                inputMode="numeric"
                                className="input input-bordered"
                                value={inventoryOnHandInput}
                                disabled={isSavingInventory}
                                onChange={(event) => setInventoryOnHandInput(event.target.value)}
                              />
                            </label>
                            <label className="form-control">
                              <div className="label py-1">
                                <span className="label-text">Correction note</span>
                              </div>
                              <input
                                className="input input-bordered"
                                value={inventoryCorrectionNote}
                                placeholder="Damaged bottle, stocktake correction..."
                                disabled={isSavingInventory}
                                onChange={(event) => setInventoryCorrectionNote(event.target.value)}
                              />
                            </label>
                            <button
                              type="button"
                              className="btn btn-outline"
                              disabled={isSavingInventory}
                              onClick={() => updateInventory("set_on_hand")}
                            >
                              {isSavingInventory ? "Saving..." : "Apply correction"}
                            </button>
                          </div>
                        </details>
                      </>
                    ) : (
                      <div className="mt-4 rounded-xl bg-base-200 p-3 text-sm opacity-75">
                        Enable inventory tracking, then add the opening stock as its first batch.
                      </div>
                    )}

                    {inventoryBatches.length > 0 && (
                      <details open className="mt-4 rounded-xl border border-base-300 p-3">
                        <summary className="cursor-pointer text-sm font-medium">
                          Inventory batches ({inventoryBatches.length})
                        </summary>
                        {batchActionError && <p role="alert" className="mt-2 text-sm text-error">{batchActionError}</p>}
                        <div className="mt-3 max-h-72 overflow-auto">
                          <table className="table table-xs">
                            <thead>
                              <tr>
                                <th>Batch</th>
                                <th>Received</th>
                                <th>Remaining</th>
                                <th>Added</th>
                                <th>Production date</th>
                                <th>Discard date</th>
                                <th>Note</th>
                              </tr>
                            </thead>
                            <tbody>
                              {inventoryBatches.map((batch) => {
                                const batchCode = batch.displayBatchCode || formatInventoryBatchCode(batch.batchCode);
                                const isEditingBatch = editingBatchId === batch.id;
                                const isVerifyingDates = !batch.productionDate;
                                const isEditingDiscardDate = Object.hasOwn(batchDiscardDates, batch.id);
                                const productionDate = batch.productionDate || verifiedBatchDates[batch.id] || "";
                                const discardDate = batchDiscardDates[batch.id] ?? (batch.discardDate || getDefaultDiscardDate(productionDate));

                                return (
                                  <tr key={batch.id}>
                                    <td>
                                      {isEditingBatch ? (
                                        <div className="space-y-1">
                                          <input
                                            ref={batchNumberInputRef}
                                            type="text"
                                            aria-label={`Batch number for ${batchCode}`}
                                            className="input input-bordered input-xs w-36 font-mono uppercase"
                                            value={batchEdit.number}
                                            disabled={isSavingInventory}
                                            onChange={(event) => setBatchEdit({ id: batch.id, number: event.target.value })}
                                            onKeyDown={(event) => {
                                              if (event.key === "Enter") {
                                                event.preventDefault();
                                                saveBatchNumber(batch);
                                              } else if (event.key === "Escape") {
                                                cancelBatchEdit();
                                              }
                                            }}
                                          />
                                          <div className="flex gap-1">
                                            <button type="button" className="btn btn-primary btn-xs" disabled={isSavingInventory}
                                              onClick={() => saveBatchNumber(batch)}>
                                              Save
                                            </button>
                                            <button type="button" className="btn btn-ghost btn-xs" disabled={isSavingInventory}
                                              onClick={cancelBatchEdit}>
                                              Cancel
                                            </button>
                                          </div>
                                        </div>
                                      ) : (
                                        <>
                                          <div className="whitespace-nowrap font-mono font-medium">{batchCode}</div>
                                          <div className="mt-1 flex gap-1">
                                            <button type="button" className="btn btn-ghost btn-xs" aria-label={`Edit batch ${batchCode}`}
                                              disabled={isSavingInventory} onClick={() => startBatchEdit(batch)}>
                                              Edit
                                            </button>
                                            {batch.canDelete && (
                                              <button type="button" className="btn btn-ghost btn-xs text-error" aria-label={`Delete batch ${batchCode}`}
                                                disabled={isSavingInventory} onClick={() => deleteBatch(batch)}>
                                                Delete
                                              </button>
                                            )}
                                          </div>
                                        </>
                                      )}
                                    </td>
                                    <td>{batch.quantityReceived}</td>
                                    <td>{batch.quantityRemaining}</td>
                                    <td>{new Date(batch.createdAt).toLocaleString("en-IN")}</td>
                                    <td>
                                      {isVerifyingDates ? (
                                        <input
                                          aria-label={`Production date for ${batchCode}`}
                                          type="date"
                                          max={today}
                                          className="input input-bordered input-xs"
                                          value={productionDate}
                                          disabled={isSavingInventory}
                                          onChange={(event) => setVerifiedBatchDates((current) => ({ ...current, [batch.id]: event.target.value }))}
                                        />
                                      ) : batch.productionDate}
                                    </td>
                                    <td>
                                      {isVerifyingDates || isEditingDiscardDate ? (
                                        <div className="space-y-1">
                                          <input
                                            aria-label={`Discard date for ${batchCode}`}
                                            type="date"
                                            min={addDaysToDateKey(productionDate, 1)}
                                            className="input input-bordered input-xs"
                                            value={discardDate}
                                            disabled={isSavingInventory}
                                            onChange={(event) => changeBatchDiscardDate(batch.id, event.target.value)}
                                          />
                                          <div className="flex gap-1">
                                            <button
                                              type="button"
                                              className="btn btn-primary btn-xs whitespace-nowrap"
                                              disabled={isSavingInventory || !productionDate || !discardDate}
                                              onClick={() => updateInventory(isVerifyingDates ? "date_batch" : "update_discard_date", batch)}
                                            >
                                              {isVerifyingDates ? "Verify dates" : "Save"}
                                            </button>
                                            {!isVerifyingDates && (
                                              <button type="button" className="btn btn-ghost btn-xs" disabled={isSavingInventory}
                                                onClick={() => clearBatchDiscardDate(batch.id)}>
                                                Cancel
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      ) : (
                                        <>
                                          <div className="whitespace-nowrap">{batch.discardDate || "Not set"}</div>
                                          {batch.discardDateIsLegacy && <div className="whitespace-nowrap opacity-70">Legacy cutoff</div>}
                                          {!batch.ageEligible && (
                                            <div className="text-error">
                                              {batch.discardDate && batch.discardDate <= today ? "Expired" : "Unavailable"}
                                            </div>
                                          )}
                                          <button type="button" className="btn btn-ghost btn-xs whitespace-nowrap"
                                            aria-label={`Edit discard date for ${batchCode}`} disabled={isSavingInventory}
                                            onClick={() => changeBatchDiscardDate(batch.id, discardDate)}>
                                            {batch.discardDate ? "Edit date" : "Set date"}
                                          </button>
                                        </>
                                      )}
                                    </td>
                                    <td>{batch.note || "-"}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </details>
                    )}

                    {inventoryMovements.length > 0 && (
                      <details className="mt-4 rounded-xl border border-base-300 p-3">
                        <summary className="cursor-pointer text-sm font-medium">
                          Inventory history ({inventoryMovements.length})
                        </summary>
                        <div className="mt-3 max-h-72 overflow-auto">
                          <table className="table table-xs">
                            <thead>
                              <tr><th>When</th><th>Change</th><th>Batch</th><th>On hand</th><th>Reserved</th><th>Note</th></tr>
                            </thead>
                            <tbody>
                              {inventoryMovements.map((movement) => (
                                <tr key={movement.id}>
                                  <td>{new Date(movement.createdAt).toLocaleString("en-IN")}</td>
                                  <td>{movement.type.replaceAll("_", " ")}</td>
                                  <td className="font-mono">
                                    {(movement.batchAllocations || [])
                                      .map((item) =>
                                        item.batchCode
                                          ? `${formatInventoryBatchCode(item.batchCode)} × ${item.quantity}`
                                          : `Legacy × ${item.quantity}`
                                      )
                                      .join(", ") || "-"}
                                  </td>
                                  <td>{movement.onHandAfter}</td>
                                  <td>{movement.reservedAfter}</td>
                                  <td>{movement.note || movement.orderNumber || "-"}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </details>
                    )}
                  </>
                )}
              </div>

              <label className="form-control w-full md:col-span-2">
                <div className="label"><span className="label-text">Product name</span></div>
                <input
                  className="input input-bordered"
                  value={skuForm.name}
                  onChange={(event) =>
                    editSkuForm((current) => ({ ...current, name: event.target.value }))
                  }
                />
              </label>
              <label className="form-control w-full">
                <div className="label"><span className="label-text">Public category</span></div>
                <select
                  className="select select-bordered"
                  value={skuForm.category}
                  onChange={(event) =>
                    editSkuForm((current) => ({ ...current, category: event.target.value }))
                  }
                >
                  {CATEGORY_OPTIONS.map((category) => (
                    <option key={category.value} value={category.value}>
                      {category.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="form-control w-full">
                <div className="label"><span className="label-text">Display order</span></div>
                <input
                  type="text"
                  inputMode="numeric"
                  className="input input-bordered"
                  value={skuForm.displayOrder}
                  onChange={(event) =>
                    editSkuForm((current) => ({
                      ...current,
                      displayOrder: event.target.value,
                    }))
                  }
                />
              </label>
              <label className="form-control w-full">
                <div className="label"><span className="label-text">Price</span></div>
                <input
                  type="text"
                  inputMode="decimal"
                  className="input input-bordered"
                  value={skuForm.unitPrice}
                  onChange={(event) =>
                    editSkuForm((current) => ({
                      ...current,
                      unitPrice: event.target.value,
                    }))
                  }
                />
              </label>
              <label className="form-control w-full">
                <div className="label"><span className="label-text">HSN code</span></div>
                <input
                  className="input input-bordered"
                  value={skuForm.hsnCode}
                  onChange={(event) =>
                    editSkuForm((current) => ({ ...current, hsnCode: event.target.value }))
                  }
                />
              </label>
              <label className="form-control w-full">
                <div className="label"><span className="label-text">GST rate (%)</span></div>
                <input
                  type="text"
                  inputMode="decimal"
                  className="input input-bordered"
                  value={skuForm.gstRate}
                  onChange={(event) =>
                    editSkuForm((current) => ({
                      ...current,
                      gstRate: event.target.value,
                    }))
                  }
                />
              </label>
              <label className="form-control w-full">
                <div className="label"><span className="label-text">Product lead time override (days)</span></div>
                <input
                  type="text"
                  inputMode="numeric"
                  className="input input-bordered"
                  value={skuForm.leadTimeDays}
                  onChange={(event) =>
                    editSkuForm((current) => ({
                      ...current,
                      leadTimeDays: event.target.value,
                    }))
                  }
                />
                <div className="label">
                  <span className="label-text-alt">
                    Leave as 0 to use the category default from schedule settings.
                  </span>
                </div>
              </label>
              <label className="form-control w-full">
                <div className="label"><span className="label-text">Pack label</span></div>
                <input
                  className="input input-bordered"
                  value={skuForm.packLabel}
                  placeholder="Starter pack, party pack, gift box"
                  onChange={(event) =>
                    editSkuForm((current) => ({ ...current, packLabel: event.target.value }))
                  }
                />
              </label>
              <div className="md:col-span-2">
                <div className="label">
                  <span className="label-text">Product image</span>
                </div>
                <div className="grid gap-4 rounded-2xl border border-base-300 bg-base-100 p-4 md:grid-cols-[180px_minmax(0,1fr)]">
                  <div
                    aria-label={skuForm.imageUrl ? "Current product image preview" : "No product image preview"}
                    className="aspect-square rounded-xl border border-base-300 bg-base-200 bg-cover bg-center"
                    style={{
                      backgroundImage: skuForm.imageUrl
                        ? `url("${skuForm.imageUrl}")`
                        : "url(\"/images/logo.jpg\")",
                    }}
                  />
                  <div className="space-y-3">
                    <input
                      type="file"
                      className="file-input file-input-bordered w-full"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      disabled={isUploadingImage || isSavingInventory}
                      onChange={onUploadImage}
                    />
                    <p className="text-xs opacity-70">
                      Upload JPG, PNG, WebP, or GIF images up to 5 MB.
                    </p>
                    <label className="form-control">
                      <div className="label">
                        <span className="label-text">Image URL</span>
                      </div>
                      <input
                        className="input input-bordered"
                        value={skuForm.imageUrl}
                        placeholder="Upload an image or paste an image URL"
                        onChange={(event) =>
                          editSkuForm((current) => ({ ...current, imageUrl: event.target.value }))
                        }
                      />
                    </label>
                    {isUploadingImage && (
                      <div className="text-sm font-medium opacity-70">Uploading image...</div>
                    )}
                  </div>
                </div>
              </div>
              <label className="form-control w-full md:col-span-2">
                <div className="label"><span className="label-text">Short public description</span></div>
                <textarea
                  className="textarea textarea-bordered"
                  rows={2}
                  value={skuForm.shortDescription}
                  maxLength={240}
                  onChange={(event) =>
                    editSkuForm((current) => ({ ...current, shortDescription: event.target.value }))
                  }
                />
                <div className="label">
                  <span className="label-text-alt">
                    Used on the website product showcase. Keep it skimmable.
                  </span>
                </div>
              </label>
              <label className="form-control w-full md:col-span-2">
                <div className="label"><span className="label-text">Public ingredients</span></div>
                <textarea
                  className="textarea textarea-bordered"
                  rows={3}
                  value={skuForm.ingredientsLabel}
                  maxLength={1000}
                  onChange={(event) => editSkuForm((current) => ({ ...current, ingredientsLabel: event.target.value }))}
                />
                <span className="label label-text-alt">Enter the published ingredient list customers should see, including allergens where applicable.</span>
              </label>
              <label className="form-control w-full md:col-span-2">
                <div className="label"><span className="label-text">What it does / benefits</span></div>
                <textarea
                  className="textarea textarea-bordered"
                  rows={3}
                  value={skuForm.benefits}
                  maxLength={500}
                  onChange={(event) =>
                    editSkuForm((current) => ({ ...current, benefits: event.target.value }))
                  }
                />
              </label>
              <label className="form-control w-full md:col-span-2">
                <div className="label"><span className="label-text">Internal / checkout description</span></div>
                <textarea
                  className="textarea textarea-bordered"
                  rows={3}
                  value={skuForm.notes}
                  onChange={(event) =>
                    editSkuForm((current) => ({ ...current, notes: event.target.value }))
                  }
                />
              </label>
            </fieldset>

            <div className="mt-4 card-actions justify-between">
              {skuForm.id ? (
                <p role="status" className="text-xs opacity-70">
                  {skuSaveStatus?.saving ? "Saving…" : skuSaveStatus?.error ? "Changes pending" : "Changes save automatically."}
                </p>
              ) : (
                <button type="submit" className="btn btn-primary" disabled={!canChangeProduct}>
                  {isCreating ? "Creating…" : "Create product"}
                </button>
              )}
              <div className="flex items-center gap-2">
                {skuForm.id && (
                  <button
                    type="button"
                    className="btn btn-outline btn-error"
                    onClick={onDelete}
                    disabled={!canChangeProduct || skuSaveStatus?.saving}
                  >
                    {isDeleting ? "Deleting..." : "Delete product"}
                  </button>
                )}
                {skuForm.id && <div className="badge badge-outline">Product ID: {skuForm.id}</div>}
              </div>
            </div>

            {message && (
              <div className="alert alert-success mt-4">
                <span>{message}</span>
              </div>
            )}

            {error && (
              <div className="alert alert-error mt-4">
                <span>{error}</span>
              </div>
            )}
          </form>
        </div>
      )}
    </>
  );

  if (embedded) {
    return content;
  }

  return (
    <section className="rounded-2xl bg-base-100 p-5 shadow-md">
      {content}
    </section>
  );
}
