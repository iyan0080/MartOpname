import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Check,
  Package,
  Layers,
  Search,
  Plus,
  Minus,
  Barcode,
} from 'lucide-react';
import { InventoryItem } from '../types/inventory.ts';

interface QuantityCalculatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  targetItem?: InventoryItem | null;
  items?: InventoryItem[];
  activeUser?: string;
  disableAdditiveInit?: boolean;
  onApplyQuantity: (
    itemId: string,
    quantity: number,
    notes?: string,
    isiPerDus?: number,
    isiPerPack?: number,
    quantityMode?: 'add' | 'set'
  ) => Promise<boolean>;
  onSelectResult?: (quantity: number, isiPerDus?: number, isiPerPack?: number) => void;
}

export const QuantityCalculatorModal: React.FC<QuantityCalculatorModalProps> = ({
  isOpen,
  onClose,
  targetItem = null,
  items = [],
  activeUser = 'Petugas',
  disableAdditiveInit = false,
  onApplyQuantity,
  onSelectResult,
}) => {
  // Calculation mode: 'standard' (aritmatika & dus) | 'grid' (baris x tumpukan)
  const [calcMode, setCalcMode] = useState<'standard' | 'grid'>('standard');
  const [stockOp, setStockOp] = useState<'add' | 'subtract'>('add');

  // Standard calculator state
  const [displayExp, setDisplayExp] = useState('0');
  const [calcResult, setCalcResult] = useState<number>(0);
  const [calcHistory, setCalcHistory] = useState<string[]>([]);

  // Controlled box multiplier state (Pengisian Isi Per Dus)
  const [boxCount, setBoxCount] = useState<number | ''>(1);
  const [itemsPerBox, setItemsPerBox] = useState<number | ''>('');
  const [savedIsiPerDus, setSavedIsiPerDus] = useState<number | undefined>(undefined);

  // Controlled RTG/Pack multiplier state (Pengisian Isi Per RTG/Pack)
  const [packCount, setPackCount] = useState<number | ''>(1);
  const [itemsPerPack, setItemsPerPack] = useState<number | ''>('');
  const [savedIsiPerPack, setSavedIsiPerPack] = useState<number | undefined>(undefined);

  // Grid / Shelf counter state (baris x kedalaman/tumpukan + sisa)
  const [gridFacing, setGridFacing] = useState<number | ''>(0);
  const [gridDepth, setGridDepth] = useState<number | ''>(0);
  const [gridExtra, setGridExtra] = useState<number | ''>(0);

  const modalContainerRef = useRef<HTMLDivElement | null>(null);

  // Track live viewport size (including mobile visualViewport) to keep whole calculator visible on screen
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>(() => {
    if (typeof window === 'undefined') return { width: 1024, height: 800 };
    return {
      width: window.visualViewport?.width ?? window.innerWidth,
      height: window.visualViewport?.height ?? window.innerHeight,
    };
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const updateSize = () => {
      setViewportSize({
        width: window.visualViewport?.width ?? window.innerWidth,
        height: window.visualViewport?.height ?? window.innerHeight,
      });
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    window.visualViewport?.addEventListener('resize', updateSize);
    return () => {
      window.removeEventListener('resize', updateSize);
      window.visualViewport?.removeEventListener('resize', updateSize);
    };
  }, []);

  const isCompactHeight = viewportSize.height < 780;
  const isUltraCompactHeight = viewportSize.height < 640;

  // Target item selection if launched as standalone
  const [selectedItemId, setSelectedItemId] = useState<string>('');
  const [itemSearch, setItemSearch] = useState('');
  const [isApplying, setIsApplying] = useState(false);
  const [selectionError, setSelectionError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    if (document.activeElement instanceof HTMLElement && !modalContainerRef.current?.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    const timer = window.setTimeout(() => {
      modalContainerRef.current?.focus({ preventScroll: true });
    }, 20);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  const cleanActiveUser = (activeUser || 'Petugas').trim().toUpperCase();
  const isItemAdditiveForUser = (item: InventoryItem | null | undefined): boolean =>
    Boolean(
      !onSelectResult &&
        !disableAdditiveInit &&
        item &&
        (item.quantity || 0) > 0
    );

  useEffect(() => {
    if (!isOpen) {
      setDisplayExp('0');
      setCalcResult(0);
      setCalcHistory([]);
      setBoxCount(1);
      setPackCount(1);
      setGridFacing(0);
      setGridDepth(0);
      setGridExtra(0);
      setCalcMode('standard');
      setStockOp('add');
      setSelectionError(null);
      return;
    }
    if (targetItem) {
      setSelectedItemId(targetItem.id);
      const additiveInit = isItemAdditiveForUser(targetItem);
      setDisplayExp(additiveInit ? '0' : String(targetItem.quantity || '0'));
      setCalcResult(additiveInit ? 0 : targetItem.quantity || 0);
      if (targetItem.isiPerDus && targetItem.isiPerDus > 0) {
        const cleanIsi = Math.max(1, Math.round(targetItem.isiPerDus));
        setItemsPerBox(cleanIsi);
        setSavedIsiPerDus(cleanIsi);
      } else {
        setItemsPerBox('');
        setSavedIsiPerDus(undefined);
      }
      if (targetItem.isiPerPack && targetItem.isiPerPack > 0) {
        const cleanIsiPack = Math.max(1, Math.round(targetItem.isiPerPack));
        setItemsPerPack(cleanIsiPack);
        setSavedIsiPerPack(cleanIsiPack);
      } else {
        setItemsPerPack('');
        setSavedIsiPerPack(undefined);
      }
    } else {
      setSelectedItemId('');
      setDisplayExp('0');
      setCalcResult(0);
      setItemsPerBox('');
      setSavedIsiPerDus(undefined);
      setItemsPerPack('');
      setSavedIsiPerPack(undefined);
    }
    setCalcHistory([]);
    setBoxCount(1);
    setPackCount(1);
    setGridFacing(0);
    setGridDepth(0);
    setGridExtra(0);
    setCalcMode('standard');
    setStockOp('add');
    setSelectionError(null);
  }, [targetItem, isOpen, cleanActiveUser, disableAdditiveInit]);

  // Evaluate mathematical expression safely
  const evaluateExpression = (expr: string): number => {
    try {
      const sanitized = expr.replace(/×/g, '*').replace(/÷/g, '/');
      if (!/^[\d+\-*/().\s]+$/.test(sanitized)) {
        return 0;
      }
      // eslint-disable-next-line no-new-func
      const result = new Function(`'use strict'; return (${sanitized})`)();
      if (typeof result === 'number' && !isNaN(result) && isFinite(result)) {
        return Math.max(0, Math.round(result));
      }
      return 0;
    } catch {
      return 0;
    }
  };

  // Update calculation whenever expression changes
  useEffect(() => {
    if (displayExp && displayExp !== '0') {
      const res = evaluateExpression(displayExp);
      setCalcResult(res);
    } else {
      setCalcResult(0);
    }
  }, [displayExp]);

  // Recalculate grid only when in grid mode
  useEffect(() => {
    if (calcMode !== 'grid') return;
    const f = typeof gridFacing === 'number' ? gridFacing : 0;
    const d = typeof gridDepth === 'number' ? gridDepth : 0;
    const e = typeof gridExtra === 'number' ? gridExtra : 0;
    const total = f * d + e;
    setCalcResult(Math.max(0, total));
    setDisplayExp(`${f} × ${d} + ${e}`);
  }, [calcMode, gridFacing, gridDepth, gridExtra]);

  if (!isOpen) return null;

  const handleNumClick = (val: string) => {
    setDisplayExp((prev) => {
      if (prev === '0' && val !== '.') {
        return val;
      }
      return prev + val;
    });
  };

  const handleOperatorClick = (op: string) => {
    setDisplayExp((prev) => {
      const lastChar = prev.trim().slice(-1);
      if (['+', '-', '×', '÷'].includes(lastChar)) {
        return prev.slice(0, -1) + op;
      }
      return prev + ' ' + op + ' ';
    });
  };

  const handleClear = () => {
    setDisplayExp('0');
    setCalcResult(0);
  };

  const handleBackspace = () => {
    setDisplayExp((prev) => {
      if (prev.length <= 1 || prev === '0') return '0';
      const trimmed = prev.trim();
      if (['+', '-', '×', '÷'].includes(trimmed.slice(-1))) {
        return trimmed.slice(0, -1).trim();
      }
      return trimmed.slice(0, -1) || '0';
    });
  };

  // Add calculated dus * isiPerDus
  const addPackMultiplier = (packName: string, count: number) => {
    setDisplayExp((prev) => {
      if (prev === '0') {
        return `${count}`;
      }
      return `${prev} + ${count}`;
    });
    setCalcHistory((prev) => [`+ ${count} pcs (${packName})`, ...prev.slice(0, 4)]);
  };

  const handleAddBoxInput = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const d = typeof boxCount === 'number' ? boxCount : 0;
    const isi = typeof itemsPerBox === 'number' ? itemsPerBox : 0;
    if (d > 0 && isi > 0) {
      const cleanIsi = Math.max(1, Math.round(isi));
      addPackMultiplier(`${d} Dus × ${cleanIsi} pcs`, d * cleanIsi);
      setSavedIsiPerDus(cleanIsi);
      setBoxCount(1);
      setItemsPerBox(cleanIsi);
    }
  };

  const boxSubtotal =
    typeof boxCount === 'number' && typeof itemsPerBox === 'number' && boxCount > 0 && itemsPerBox > 0
      ? boxCount * itemsPerBox
      : 0;

  const handleAddPackInput = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const p = typeof packCount === 'number' ? packCount : 0;
    const isi = typeof itemsPerPack === 'number' ? itemsPerPack : 0;
    if (p > 0 && isi > 0) {
      const cleanIsiPack = Math.max(1, Math.round(isi));
      addPackMultiplier(`${p} RTG/Pack × ${cleanIsiPack} pcs`, p * cleanIsiPack);
      setSavedIsiPerPack(cleanIsiPack);
      setPackCount(1);
      setItemsPerPack(cleanIsiPack);
    }
  };

  const packSubtotal =
    typeof packCount === 'number' && typeof itemsPerPack === 'number' && packCount > 0 && itemsPerPack > 0
      ? packCount * itemsPerPack
      : 0;

  const handleApply = async () => {
    const resolvedIsi =
      typeof itemsPerBox === 'number' && itemsPerBox > 0
        ? Math.max(1, Math.round(itemsPerBox))
        : savedIsiPerDus;

    const resolvedIsiPack =
      typeof itemsPerPack === 'number' && itemsPerPack > 0
        ? Math.max(1, Math.round(itemsPerPack))
        : savedIsiPerPack;

    if (onSelectResult) {
      onSelectResult(calcResult, resolvedIsi, resolvedIsiPack);
      setDisplayExp('0');
      setCalcResult(0);
      setGridFacing(0);
      setGridDepth(0);
      setGridExtra(0);
      setCalcHistory([]);
      onClose();
      return;
    }

    const currentTargetId = targetItem?.id || selectedItemId;
    if (!currentTargetId) {
      setSelectionError('Silakan pilih salah satu barang terlebih dahulu dari kolom pencarian.');
      return;
    }
    setSelectionError(null);

    const currentItem = targetItem || items.find((i) => i.id === currentTargetId);
    const additiveItem = isItemAdditiveForUser(currentItem);
    const quantityMode: 'add' | 'set' = additiveItem ? 'add' : 'set';
    const isSubtracting = additiveItem && stockOp === 'subtract';
    const signedCalcResult = isSubtracting ? -calcResult : calcResult;

    setIsApplying(true);
    const success = await onApplyQuantity(
      currentTargetId,
      signedCalcResult,
      `${isSubtracting ? 'Dikurangi via kalkulator' : 'Dihitung via kalkulator'}: ${displayExp} = ${signedCalcResult} pcs`,
      resolvedIsi,
      resolvedIsiPack,
      quantityMode
    );
    setIsApplying(false);

    if (success) {
      setDisplayExp('0');
      setCalcResult(0);
      setStockOp('add');
      setGridFacing(0);
      setGridDepth(0);
      setGridExtra(0);
      setCalcHistory([]);
      onClose();
    }
  };

  const selectedItemObj = targetItem || items.find((i) => i.id === selectedItemId);
  const isAdditiveMode = isItemAdditiveForUser(selectedItemObj);
  const isSubtractMode = isAdditiveMode && stockOp === 'subtract';
  const projectedTotal = isAdditiveMode
    ? isSubtractMode
      ? Math.max(0, (selectedItemObj?.quantity || 0) - calcResult)
      : (selectedItemObj?.quantity || 0) + calcResult
    : calcResult;

  // Filter items for standalone selection
  const filteredPickItems = items.filter((item) => {
    if (!itemSearch.trim()) return true;
    const q = itemSearch.toLowerCase();
    return (
      item.namaBarang.toLowerCase().includes(q) ||
      item.sku.toLowerCase().includes(q) ||
      item.barcode.includes(q)
    );
  });

  const handleModalKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }

    const target = e.target as HTMLElement;
    const isInputTarget =
      target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
    if (isInputTarget) return;

    if (calcMode === 'standard') {
      if (/^[0-9.()]$/.test(e.key)) {
        e.preventDefault();
        handleNumClick(e.key);
      } else if (e.key === '+' || e.key === '-') {
        e.preventDefault();
        handleOperatorClick(e.key);
      } else if (e.key === '*') {
        e.preventDefault();
        handleOperatorClick('×');
      } else if (e.key === '/') {
        e.preventDefault();
        handleOperatorClick('÷');
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Delete' || e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleClear();
      } else if (e.key === 'Enter' && target.tagName !== 'BUTTON') {
        e.preventDefault();
        handleApply();
      }
    }
  };

  const keypadBtnClass = isUltraCompactHeight
    ? 'py-1.5 text-xs rounded-md'
    : isCompactHeight
    ? 'py-2 text-xs sm:text-sm rounded-lg'
    : 'py-2.5 text-sm rounded-lg';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/65 backdrop-blur-xs"
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div
        ref={modalContainerRef}
        tabIndex={-1}
        onKeyDown={handleModalKeyDown}
        className="relative w-full max-w-lg sm:max-w-xl bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[calc(100dvh-16px)] sm:max-h-[calc(100dvh-32px)] outline-none"
      >
        {selectionError && (
          <div className="px-3.5 py-1.5 bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between shrink-0">
            <span>{selectionError}</span>
            <button
              type="button"
              onClick={() => setSelectionError(null)}
              className="text-amber-700 dark:text-amber-400 font-bold ml-2 hover:underline"
            >
              Tutup
            </button>
          </div>
        )}

        {/* Scanned / Selected Item Name Banner */}
        {selectedItemObj ? (
          <div
            className={`px-3.5 sm:px-4 ${
              isUltraCompactHeight ? 'py-1.5' : 'py-2.5'
            } bg-blue-50/90 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900/70 shrink-0 flex items-center justify-between gap-2.5`}
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-600 text-white font-mono text-[10px] font-bold shrink-0">
                  {selectedItemObj.sku}
                </span>
                {selectedItemObj.barcode && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-blue-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-mono text-[10px] font-semibold shrink-0">
                    <Barcode className="w-2.5 h-2.5 text-blue-600 dark:text-blue-400" />
                    {selectedItemObj.barcode}
                  </span>
                )}
                <span className="text-[10px] font-mono text-slate-600 dark:text-slate-300">
                  Fisik: <strong>{selectedItemObj.quantity}</strong>
                  {selectedItemObj.lastUpdatedBy && selectedItemObj.quantity > 0
                    ? ` (${selectedItemObj.lastUpdatedBy})`
                    : ''}{' '}
                  · Sistem: <strong>{selectedItemObj.quantitySystem}</strong> {selectedItemObj.satuan || 'pcs'}
                </span>
                {isAdditiveMode && (
                  <div className="inline-flex items-center rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setStockOp('add')}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer ${
                        stockOp === 'add'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      <Plus className="w-2.5 h-2.5" />
                      <span>Tambah</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setStockOp('subtract')}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer ${
                        stockOp === 'subtract'
                          ? 'bg-rose-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      <Minus className="w-2.5 h-2.5" />
                      <span>Kurangi</span>
                    </button>
                  </div>
                )}
              </div>
              <h3
                className={`font-bold text-slate-900 dark:text-white leading-snug mt-0.5 line-clamp-2 ${
                  isUltraCompactHeight ? 'text-xs' : 'text-xs sm:text-sm'
                }`}
                title={selectedItemObj.namaBarang}
              >
                {selectedItemObj.namaBarang}
              </h3>
              {isAdditiveMode && (
                <p
                  className={`text-[10px] font-medium mt-0.5 ${
                    isSubtractMode
                      ? 'text-rose-700 dark:text-rose-300'
                      : 'text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {isSubtractMode
                    ? `Input ${cleanActiveUser} dikurangi dari stok saat ini (${selectedItemObj.quantity} pcs) → Total: `
                    : `Input ${cleanActiveUser} ditambahkan ke stok saat ini (${selectedItemObj.quantity} pcs${
                        selectedItemObj.lastUpdatedBy ? ` · ${selectedItemObj.lastUpdatedBy}` : ''
                      }) → Total: `}
                  <strong className="font-mono">{projectedTotal} pcs</strong>
                </p>
              )}
            </div>

            {!targetItem && (
              <button
                type="button"
                onClick={() => {
                  setSelectedItemId('');
                  setItemSearch('');
                }}
                className="px-2 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-white dark:bg-slate-800 hover:bg-blue-100 dark:hover:bg-slate-700 border border-blue-200 dark:border-slate-700 rounded-md shrink-0"
              >
                Ganti
              </button>
            )}
          </div>
        ) : (
          /* Standalone Item Picker (only shown when no item is preselected) */
          <div className="px-3.5 sm:px-4 py-2 bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 shrink-0">
            <div className="flex items-center gap-2">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                type="text"
                value={itemSearch}
                onChange={(e) => setItemSearch(e.target.value)}
                placeholder="Cari barang yang ingin diterapkan hasilnya (SKU / Nama / Barcode)..."
                className="w-full text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white rounded-md px-2.5 py-1 focus:ring-1 focus:ring-blue-500"
              />
            </div>
            {itemSearch && (
              <div className="mt-1.5 max-h-28 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-800">
                {filteredPickItems.slice(0, 5).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedItemId(item.id);
                      setStockOp('add');
                      const additiveInit = isItemAdditiveForUser(item);
                      setDisplayExp(additiveInit ? '0' : String(item.quantity || '0'));
                      setCalcResult(additiveInit ? 0 : item.quantity || 0);
                      if (item.isiPerDus && item.isiPerDus > 0) {
                        const cleanIsi = Math.max(1, Math.round(item.isiPerDus));
                        setItemsPerBox(cleanIsi);
                        setSavedIsiPerDus(cleanIsi);
                      } else {
                        setItemsPerBox('');
                        setSavedIsiPerDus(undefined);
                      }
                      if (item.isiPerPack && item.isiPerPack > 0) {
                        const cleanIsiPack = Math.max(1, Math.round(item.isiPerPack));
                        setItemsPerPack(cleanIsiPack);
                        setSavedIsiPerPack(cleanIsiPack);
                      } else {
                        setItemsPerPack('');
                        setSavedIsiPerPack(undefined);
                      }
                      setItemSearch('');
                    }}
                    className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-700/60 flex items-center justify-between"
                  >
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate">{item.namaBarang}</span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0 ml-2">
                      {item.sku}
                      {item.isiPerDus ? ` · ${item.isiPerDus}/dus` : ''}
                      {item.isiPerPack ? ` · ${item.isiPerPack}/rtg` : ''}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Mode Selector & Compact Close Button */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-3 sm:px-4 bg-white dark:bg-slate-900 shrink-0">
          <div className="flex items-center flex-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => setCalcMode('standard')}
              className={`${
                isUltraCompactHeight ? 'py-1.5' : isCompactHeight ? 'py-2' : 'py-2.5'
              } px-2.5 sm:px-3 text-[11px] sm:text-xs font-semibold border-b-2 flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                calcMode === 'standard'
                  ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Package className="w-3.5 h-3.5" /> Hitung Aritmatika & Dus
            </button>
            <button
              type="button"
              onClick={() => setCalcMode('grid')}
              className={`${
                isUltraCompactHeight ? 'py-1.5' : isCompactHeight ? 'py-2' : 'py-2.5'
              } px-2.5 sm:px-3 text-[11px] sm:text-xs font-semibold border-b-2 flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                calcMode === 'grid'
                  ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Layers className="w-3.5 h-3.5" /> Hitung Baris Rak & Display
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 ml-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors shrink-0"
            title="Tutup Kalkulator"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content Body */}
        <div
          className={`min-h-0 overflow-y-auto flex-1 ${
            isUltraCompactHeight
              ? 'p-2.5 space-y-2'
              : isCompactHeight
              ? 'p-3 sm:p-4 space-y-2.5'
              : 'p-4 sm:p-5 space-y-3.5'
          }`}
        >
          {/* Main Calculation Screen Display */}
          <div
            className={`bg-slate-900 rounded-xl ${
              isUltraCompactHeight ? 'px-3 py-1.5' : isCompactHeight ? 'px-3.5 py-2' : 'p-3.5'
            } text-white font-mono shadow-inner border border-slate-800`}
          >
            <div className="text-right text-[11px] sm:text-xs text-slate-400 min-h-[16px] overflow-x-auto whitespace-nowrap">
              {displayExp || '0'}
            </div>
            <div
              className={`text-right ${
                isUltraCompactHeight ? 'text-xl' : isCompactHeight ? 'text-2xl' : 'text-3xl'
              } font-bold tracking-tight ${
                isSubtractMode ? 'text-rose-400' : 'text-emerald-400'
              } mt-0.5 flex items-baseline justify-end gap-1.5`}
            >
              <span>{isSubtractMode ? `-${calcResult}` : calcResult}</span>
              <span className="text-xs sm:text-sm font-sans font-normal text-slate-400">pcs</span>
            </div>
          </div>

          {calcMode === 'standard' ? (
            <div className={isUltraCompactHeight ? 'space-y-2' : isCompactHeight ? 'space-y-2.5' : 'space-y-3'}>
              {/* Dus & RTG/Pack side-by-side on >=640px screens so full calculator fits vertically */}
              <div className={`grid grid-cols-1 sm:grid-cols-2 ${isUltraCompactHeight ? 'gap-1.5' : 'gap-2'}`}>
                {/* Pengisian Isi Per Dus */}
                <form
                  onSubmit={handleAddBoxInput}
                  className={`${
                    isCompactHeight ? 'p-2 space-y-1.5' : 'p-2.5 space-y-2'
                  } bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[10px] sm:text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1 truncate">
                      <Package className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                      <span className="truncate">Isi Per Dus</span>
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {selectedItemObj?.isiPerDus && selectedItemObj.isiPerDus > 0 && (
                        <span className="text-[10px] font-mono font-semibold text-blue-700 dark:text-blue-300 bg-blue-100 dark:bg-blue-950/70 px-1.5 py-0.5 rounded">
                          {selectedItemObj.isiPerDus}/dus
                        </span>
                      )}
                      {boxSubtotal > 0 && (
                        <span className="text-[11px] font-mono font-bold text-emerald-600 dark:text-emerald-400">
                          ={boxSubtotal}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-12 gap-1.5 items-end">
                    <div className="col-span-4">
                      <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                        Jml Dus
                      </label>
                      <input
                        type="number"
                        min="1"
                        value={boxCount}
                        onChange={(e) =>
                          setBoxCount(e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value, 10) || 0))
                        }
                        placeholder="1"
                        className="w-full px-1.5 py-1 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-mono font-bold text-center focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                      />
                    </div>
                    <div className="col-span-4">
                      <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                        Isi/Dus
                      </label>
                      <input
                        type="number"
                        min="1"
                        value={itemsPerBox}
                        onChange={(e) => {
                          const val = e.target.value === '' ? '' : Math.max(1, parseInt(e.target.value, 10) || 1);
                          setItemsPerBox(val);
                          if (typeof val === 'number' && val > 0) {
                            setSavedIsiPerDus(val);
                          }
                        }}
                        placeholder="24"
                        className="w-full px-1.5 py-1 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-mono font-bold text-center focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                      />
                    </div>
                    <div className="col-span-4">
                      <button
                        type="submit"
                        disabled={boxSubtotal <= 0}
                        className="w-full py-1 px-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors shadow-2xs"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Tambah</span>
                      </button>
                    </div>
                  </div>
                </form>

                {/* Pengisian Isi Per RTG / Pack */}
                <form
                  onSubmit={handleAddPackInput}
                  className={`${
                    isCompactHeight ? 'p-2 space-y-1.5' : 'p-2.5 space-y-2'
                  } bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[10px] sm:text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1 truncate">
                      <Layers className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span className="truncate">Isi Per RTG / Pack</span>
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {selectedItemObj?.isiPerPack && selectedItemObj.isiPerPack > 0 && (
                        <span className="text-[10px] font-mono font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950/70 px-1.5 py-0.5 rounded">
                          {selectedItemObj.isiPerPack}/rtg
                        </span>
                      )}
                      {packSubtotal > 0 && (
                        <span className="text-[11px] font-mono font-bold text-emerald-600 dark:text-emerald-400">
                          ={packSubtotal}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-12 gap-1.5 items-end">
                    <div className="col-span-4">
                      <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                        Jml RTG
                      </label>
                      <input
                        type="number"
                        min="1"
                        value={packCount}
                        onChange={(e) =>
                          setPackCount(e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value, 10) || 0))
                        }
                        placeholder="1"
                        className="w-full px-1.5 py-1 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-mono font-bold text-center focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                      />
                    </div>
                    <div className="col-span-4">
                      <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                        Isi/RTG
                      </label>
                      <input
                        type="number"
                        min="1"
                        value={itemsPerPack}
                        onChange={(e) => {
                          const val = e.target.value === '' ? '' : Math.max(1, parseInt(e.target.value, 10) || 1);
                          setItemsPerPack(val);
                          if (typeof val === 'number' && val > 0) {
                            setSavedIsiPerPack(val);
                          }
                        }}
                        placeholder="10"
                        className="w-full px-1.5 py-1 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-mono font-bold text-center focus:ring-2 focus:ring-emerald-500 focus:outline-hidden"
                      />
                    </div>
                    <div className="col-span-4">
                      <button
                        type="submit"
                        disabled={packSubtotal <= 0}
                        className="w-full py-1 px-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors shadow-2xs"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Tambah</span>
                      </button>
                    </div>
                  </div>
                </form>
              </div>

              {/* Calculator Keypad */}
              <div className={`grid grid-cols-4 ${isUltraCompactHeight ? 'gap-1' : 'gap-1.5 sm:gap-2'} font-mono`}>
                <button
                  type="button"
                  onClick={handleClear}
                  className={`${keypadBtnClass} bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-900/60 text-red-700 dark:text-red-300 font-bold transition-colors`}
                >
                  C
                </button>
                <button
                  type="button"
                  onClick={() => handleNumClick('(')}
                  className={`${keypadBtnClass} bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold transition-colors`}
                >
                  (
                </button>
                <button
                  type="button"
                  onClick={() => handleNumClick(')')}
                  className={`${keypadBtnClass} bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold transition-colors`}
                >
                  )
                </button>
                <button
                  type="button"
                  onClick={handleBackspace}
                  className={`${keypadBtnClass} bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold transition-colors`}
                >
                  ⌫
                </button>

                <button
                  type="button"
                  onClick={() => handleNumClick('7')}
                  className={`${keypadBtnClass} bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-bold shadow-2xs transition-colors`}
                >
                  7
                </button>
                <button
                  type="button"
                  onClick={() => handleNumClick('8')}
                  className={`${keypadBtnClass} bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-bold shadow-2xs transition-colors`}
                >
                  8
                </button>
                <button
                  type="button"
                  onClick={() => handleNumClick('9')}
                  className={`${keypadBtnClass} bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-bold shadow-2xs transition-colors`}
                >
                  9
                </button>
                <button
                  type="button"
                  onClick={() => handleOperatorClick('÷')}
                  className={`${keypadBtnClass} bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-700 text-blue-700 dark:text-blue-400 font-bold transition-colors`}
                >
                  ÷
                </button>

                <button
                  type="button"
                  onClick={() => handleNumClick('4')}
                  className={`${keypadBtnClass} bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-bold shadow-2xs transition-colors`}
                >
                  4
                </button>
                <button
                  type="button"
                  onClick={() => handleNumClick('5')}
                  className={`${keypadBtnClass} bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-bold shadow-2xs transition-colors`}
                >
                  5
                </button>
                <button
                  type="button"
                  onClick={() => handleNumClick('6')}
                  className={`${keypadBtnClass} bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-bold shadow-2xs transition-colors`}
                >
                  6
                </button>
                <button
                  type="button"
                  onClick={() => handleOperatorClick('×')}
                  className={`${keypadBtnClass} bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-700 text-blue-700 dark:text-blue-400 font-bold transition-colors`}
                >
                  ×
                </button>

                <button
                  type="button"
                  onClick={() => handleNumClick('1')}
                  className={`${keypadBtnClass} bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-bold shadow-2xs transition-colors`}
                >
                  1
                </button>
                <button
                  type="button"
                  onClick={() => handleNumClick('2')}
                  className={`${keypadBtnClass} bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-bold shadow-2xs transition-colors`}
                >
                  2
                </button>
                <button
                  type="button"
                  onClick={() => handleNumClick('3')}
                  className={`${keypadBtnClass} bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-bold shadow-2xs transition-colors`}
                >
                  3
                </button>
                <button
                  type="button"
                  onClick={() => handleOperatorClick('-')}
                  className={`${keypadBtnClass} bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-700 text-blue-700 dark:text-blue-400 font-bold transition-colors`}
                >
                  -
                </button>

                <button
                  type="button"
                  onClick={() => handleNumClick('0')}
                  className={`${keypadBtnClass} bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-bold shadow-2xs transition-colors`}
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={() => handleNumClick('00')}
                  className={`${keypadBtnClass} bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-bold shadow-2xs transition-colors`}
                >
                  00
                </button>
                <button
                  type="button"
                  onClick={() => handleNumClick('.')}
                  className={`${keypadBtnClass} bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-bold shadow-2xs transition-colors`}
                >
                  .
                </button>
                <button
                  type="button"
                  onClick={() => handleOperatorClick('+')}
                  className={`${keypadBtnClass} bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-700 text-blue-700 dark:text-blue-400 font-bold transition-colors`}
                >
                  +
                </button>
              </div>
            </div>
          ) : (
            /* Grid / Rak Display Counter */
            <div className="space-y-4">
              <div className="p-3 bg-blue-50/80 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 rounded-lg text-xs text-blue-900 dark:text-blue-200">
                <p className="font-semibold">Formula Hitung Rak Mart:</p>
                <p className="text-[11px] mt-0.5">
                  Total = (Baris ke samping / Facing × Kedalaman/Tumpukan ke belakang) + Sisa Eceran
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Baris ke Samping (Facing)
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    enterKeyHint="done"
                    min="0"
                    value={gridFacing}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !isApplying) {
                        e.preventDefault();
                        e.currentTarget.blur();
                        handleApply();
                      }
                    }}
                    onChange={(e) => setGridFacing(e.target.value === '' ? '' : parseInt(e.target.value, 10))}
                    className="w-full px-3 py-2 text-center text-sm font-mono font-bold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white rounded-lg focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Kedalaman / Tumpukan
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    enterKeyHint="done"
                    min="0"
                    value={gridDepth}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !isApplying) {
                        e.preventDefault();
                        e.currentTarget.blur();
                        handleApply();
                      }
                    }}
                    onChange={(e) => setGridDepth(e.target.value === '' ? '' : parseInt(e.target.value, 10))}
                    className="w-full px-3 py-2 text-center text-sm font-mono font-bold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white rounded-lg focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Sisa Tambahan / Eceran
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    enterKeyHint="done"
                    min="0"
                    value={gridExtra}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !isApplying) {
                        e.preventDefault();
                        e.currentTarget.blur();
                        handleApply();
                      }
                    }}
                    onChange={(e) => setGridExtra(e.target.value === '' ? '' : parseInt(e.target.value, 10))}
                    className="w-full px-3 py-2 text-center text-sm font-mono font-bold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white rounded-lg focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              {/* Visual Grid Representation */}
              <div className="border border-slate-200 dark:border-slate-700 rounded-lg p-3 bg-slate-50 dark:bg-slate-800/50 text-center">
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">Simulasi Susunan Rak:</p>
                <div className="inline-flex flex-wrap gap-1 max-w-xs justify-center p-2 bg-white dark:bg-slate-800 rounded border border-slate-200 dark:border-slate-700">
                  {Array.from({ length: Math.min(30, calcResult) }).map((_, i) => (
                    <div
                      key={i}
                      className="w-5 h-5 bg-blue-100 dark:bg-blue-900/60 border border-blue-300 dark:border-blue-700 rounded-xs flex items-center justify-center text-[10px] font-mono text-blue-800 dark:text-blue-200 font-bold"
                    >
                      {i + 1}
                    </div>
                  ))}
                  {calcResult > 30 && (
                    <span className="text-[10px] text-slate-400 dark:text-slate-500 self-center font-mono">+ {calcResult - 30} lainnya</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div
          className={`${
            isUltraCompactHeight ? 'px-3.5 py-2' : isCompactHeight ? 'px-4 py-2.5' : 'px-5 py-3.5'
          } bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2.5 shrink-0`}
        >
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono shrink-0">
            {isAdditiveMode && selectedItemObj ? (
              <span>
                Total: {selectedItemObj.quantity}
                {isSubtractMode ? `-${calcResult}` : `+${calcResult}`} ={' '}
                <strong
                  className={`text-sm ${
                    isSubtractMode
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {projectedTotal} pcs
                </strong>
              </span>
            ) : (
              <span>
                Hasil: <strong className="text-slate-900 dark:text-white text-sm">{calcResult} pcs</strong>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg transition-colors shrink-0"
            >
              Batal
            </button>

            <button
              type="button"
              disabled={isApplying}
              onClick={handleApply}
              className={`px-3.5 sm:px-5 py-1.5 sm:py-2 text-xs font-semibold text-white disabled:opacity-50 rounded-lg flex items-center gap-1.5 shadow-xs transition-colors truncate ${
                isSubtractMode
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : isAdditiveMode
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              <Check className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {isApplying
                  ? 'Menerapkan...'
                  : onSelectResult
                  ? `Pilih ${calcResult} pcs`
                  : isAdditiveMode && selectedItemObj
                  ? isSubtractMode
                    ? `Kurangi -${calcResult} → ${projectedTotal} pcs`
                    : `Tambah +${calcResult} → ${projectedTotal} pcs`
                  : selectedItemObj
                  ? `Terapkan ${calcResult} pcs (${selectedItemObj.sku})`
                  : `Gunakan Hasil (${calcResult} pcs)`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
