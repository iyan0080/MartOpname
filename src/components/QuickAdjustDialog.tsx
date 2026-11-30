import React, { useState, useEffect, useRef } from 'react';
import { X, Plus, Minus, Check, Calculator, Package, Cloud } from 'lucide-react';
import { InventoryItem } from '../types/inventory.ts';
import { formatRupiah } from '../utils/excelUtils.ts';
import { QuantityCalculatorModal } from './QuantityCalculatorModal.tsx';

interface QuickAdjustDialogProps {
  item: InventoryItem | null;
  isOpen: boolean;
  onClose: () => void;
  activeUser: string;
  onSaveAdjust: (
    itemId: string,
    newQuantity: number,
    notes?: string,
    isiPerDus?: number,
    isiPerPack?: number,
    quantityMode?: 'add' | 'set'
  ) => Promise<boolean>;
}

export const QuickAdjustDialog: React.FC<QuickAdjustDialogProps> = ({
  item,
  isOpen,
  onClose,
  activeUser,
  onSaveAdjust,
}) => {
  const [qty, setQty] = useState<number>(0);
  const [adjustMode, setAdjustMode] = useState<'add' | 'subtract' | 'set'>('add');
  const [notes, setNotes] = useState('');
  const [isiPerDus, setIsiPerDus] = useState<number | undefined>(undefined);
  const [isiPerPack, setIsiPerPack] = useState<number | undefined>(undefined);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCalcModalOpen, setIsCalcModalOpen] = useState(false);

  const qtyInputRef = useRef<HTMLInputElement | null>(null);

  const cleanActiveUser = (activeUser || 'Petugas').trim().toUpperCase();
  const hasExistingStock = Boolean(item && (item.quantity || 0) > 0);
  const isAdditiveActive = hasExistingStock && adjustMode === 'add';
  const isSubtractActive = hasExistingStock && adjustMode === 'subtract';

  useEffect(() => {
    if (item) {
      setAdjustMode('add');
      setQty(0);
      setNotes(item.keterangan || '');
      setIsiPerDus(item.isiPerDus && item.isiPerDus > 0 ? item.isiPerDus : undefined);
      setIsiPerPack(item.isiPerPack && item.isiPerPack > 0 ? item.isiPerPack : undefined);
    }
  }, [item, isOpen]);

  useEffect(() => {
    if (!isOpen || isCalcModalOpen) return;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const timer = window.setTimeout(() => {
      qtyInputRef.current?.focus({ preventScroll: true });
      qtyInputRef.current?.select();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [isOpen, isCalcModalOpen]);

  if (!isOpen || !item) return null;

  const currentSysQty = item.quantitySystem || 0;
  const finalQty = isAdditiveActive
    ? (item.quantity || 0) + qty
    : isSubtractActive
    ? Math.max(0, (item.quantity || 0) - qty)
    : qty;
  const selisih = finalQty - currentSysQty;
  const modalPerUnit = item.hargaModal || 0;
  const totalModalBarang = finalQty * modalPerUnit;
  const selisihModal = selisih * modalPerUnit;

  const handleApply = async () => {
    setIsSubmitting(true);
    const modeToSend: 'add' | 'set' = hasExistingStock && adjustMode === 'set' ? 'set' : 'add';
    const qtyToSend = isSubtractActive ? -qty : qty;
    const success = await onSaveAdjust(
      item.id,
      qtyToSend,
      notes,
      isiPerDus,
      isiPerPack,
      modeToSend
    );
    setIsSubmitting(false);
    if (success) {
      onClose();
    }
  };

  const handleIncrement = (amount: number) => {
    setQty((prev) => Math.max(0, prev + amount));
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape' && !isCalcModalOpen) {
            onClose();
          }
        }}
      >
        <div className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[calc(100dvh-16px)]">
          {/* Header */}
          <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 shrink-0">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-tight">Hitung Stok Opname</h3>
                <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[9px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-300/40">
                  <Cloud className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" />
                  Auto-Save Cloud
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Petugas: <strong className="text-slate-800 dark:text-slate-200">{activeUser}</strong></p>
            </div>
            <button
              onClick={onClose}
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-lg transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Item Info */}
          <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto min-h-0 flex-1">
            <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
              <span className="text-xs font-mono font-bold text-blue-700 dark:text-blue-400">{item.sku}</span>
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">{item.namaBarang}</h4>
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono">
                <span>Barcode: {item.barcode || '-'}</span>
                <span>·</span>
                <span>Kategori: {item.kategori}</span>
              </div>
            </div>

            {/* Quick Counter Buttons + Calculator Trigger */}
            <div>
              {hasExistingStock && (
                <div
                  className={`mb-3 p-2.5 rounded-lg border text-xs space-y-1.5 ${
                    isAdditiveActive
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-900 dark:text-emerald-200'
                      : isSubtractActive
                      ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/70 text-rose-900 dark:text-rose-200'
                      : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70 text-amber-900 dark:text-amber-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-bold">
                      {isAdditiveActive
                        ? `+ Tambah Stok (${cleanActiveUser})`
                        : isSubtractActive
                        ? `- Kurangi Stok (${cleanActiveUser})`
                        : `Koreksi Total (${cleanActiveUser})`}
                    </span>
                    <div className="inline-flex items-center rounded bg-white/90 dark:bg-slate-800 border border-current/20 p-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setAdjustMode('add');
                          setQty(0);
                        }}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors ${
                          adjustMode === 'add'
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        + Tambah
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAdjustMode('subtract');
                          setQty(0);
                        }}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors ${
                          adjustMode === 'subtract'
                            ? 'bg-rose-600 text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        - Kurangi
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAdjustMode('set');
                          setQty(item.quantity || 0);
                        }}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors ${
                          adjustMode === 'set'
                            ? 'bg-amber-600 text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        Koreksi
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] opacity-90">
                    {isAdditiveActive ? (
                      <>
                        Stok saat ini{item.lastUpdatedBy ? ` (${item.lastUpdatedBy})` : ''}:{' '}
                        <strong className="font-mono">{item.quantity} pcs</strong>. Input akan{' '}
                        <strong>ditambahkan</strong> ({item.quantity} + {qty} ={' '}
                        <strong className="font-mono">{finalQty} pcs</strong>).
                      </>
                    ) : isSubtractActive ? (
                      <>
                        Stok saat ini{item.lastUpdatedBy ? ` (${item.lastUpdatedBy})` : ''}:{' '}
                        <strong className="font-mono">{item.quantity} pcs</strong>. Input akan{' '}
                        <strong>dikurangi</strong> ({item.quantity} - {qty} ={' '}
                        <strong className="font-mono">{finalQty} pcs</strong>).
                      </>
                    ) : (
                      <>
                        Mengganti total stok saat ini ({item.quantity} pcs) menjadi{' '}
                        <strong className="font-mono">{qty} pcs</strong>.
                      </>
                    )}
                  </p>
                </div>
              )}

              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {isAdditiveActive
                    ? `Tambahan Stok Fisik oleh ${cleanActiveUser}:`
                    : isSubtractActive
                    ? `Pengurangan Stok Fisik oleh ${cleanActiveUser}:`
                    : 'Stok Fisik Terhitung Saat Ini:'}
                </label>
                <button
                  type="button"
                  onClick={() => setIsCalcModalOpen(true)}
                  className="px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/60 border border-blue-200 dark:border-blue-800 rounded flex items-center gap-1 transition-colors"
                  title="Buka kalkulator untuk hitung dus, lusin, atau baris rak"
                >
                  <Calculator className="w-3.5 h-3.5" />
                  <span>Kalkulator Dus/Rak</span>
                </button>
              </div>

              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => handleIncrement(-1)}
                  className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold flex items-center justify-center transition-colors"
                >
                  <Minus className="w-4 h-4" />
                </button>

                <input
                  ref={qtyInputRef}
                  type="number"
                  min="0"
                  value={qty}
                  onChange={(e) => setQty(Math.max(0, parseInt(e.target.value, 10) || 0))}
                  className="w-24 text-center py-2 px-3 text-xl font-mono font-bold text-slate-900 dark:text-white bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:bg-white dark:focus:bg-slate-800 focus:ring-2 focus:ring-blue-500"
                />

                <button
                  type="button"
                  onClick={() => handleIncrement(1)}
                  className="w-10 h-10 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold flex items-center justify-center transition-colors"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>

              {/* Quick Increments */}
              <div className="flex items-center justify-center gap-2 mt-3 flex-wrap">
                <button
                  type="button"
                  onClick={() => handleIncrement(5)}
                  className="px-2.5 py-1 text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md font-mono"
                >
                  +5
                </button>
                <button
                  type="button"
                  onClick={() => handleIncrement(10)}
                  className="px-2.5 py-1 text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md font-mono"
                >
                  +10
                </button>
                {isAdditiveActive || isSubtractActive ? (
                  <button
                    type="button"
                    onClick={() => setQty(0)}
                    className="px-2.5 py-1 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-md"
                  >
                    {isSubtractActive ? 'Reset Pengurangan (0)' : 'Reset Tambahan (0)'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setQty(item.quantitySystem)}
                    className="px-2.5 py-1 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-md"
                  >
                    Samakan Sistem ({item.quantitySystem})
                  </button>
                )}
              </div>
            </div>

            {/* Modal & Discrepancy Card */}
            <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
              {(isAdditiveActive || isSubtractActive) && (
                <>
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>Stok Saat Ini{item.lastUpdatedBy ? ` (${item.lastUpdatedBy})` : ''}:</span>
                    <span className="font-mono font-semibold">{item.quantity} pcs</span>
                  </div>
                  <div
                    className={`flex justify-between ${
                      isSubtractActive
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    <span>{isSubtractActive ? `Pengurangan (${cleanActiveUser}):` : `Tambahan (${cleanActiveUser}):`}</span>
                    <span className="font-mono font-bold">
                      {isSubtractActive ? `-${qty}` : `+${qty}`} pcs
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-900 dark:text-white font-bold pb-1 border-b border-slate-200 dark:border-slate-700">
                    <span>Total Akhir Fisik:</span>
                    <span className="font-mono text-blue-600 dark:text-blue-400">{finalQty} pcs</span>
                  </div>
                </>
              )}
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Stok Sistem / Buku:</span>
                <span className="font-mono font-semibold">{item.quantitySystem} pcs</span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Harga Modal Beli:</span>
                <span className="font-mono font-semibold">{formatRupiah(modalPerUnit)} / pcs</span>
              </div>
              <div className="flex justify-between text-slate-900 dark:text-white font-semibold pt-1 border-t border-slate-200 dark:border-slate-700">
                <span>Total Nilai Modal Fisik:</span>
                <span className="font-mono text-emerald-700 dark:text-emerald-400 font-bold">{formatRupiah(totalModalBarang)}</span>
              </div>
              <div className="flex justify-between items-center pt-1">
                <span className="text-slate-600 dark:text-slate-400">Status Selisih:</span>
                <span
                  className={`font-mono font-bold text-xs ${
                    selisih === 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : selisih < 0
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-blue-600 dark:text-blue-400'
                  }`}
                >
                  {selisih === 0
                    ? 'Sesuai Sistem'
                    : `${selisih > 0 ? '+' : ''}${selisih} pcs (${formatRupiah(selisihModal)})`}
                </span>
              </div>
            </div>

            {/* Notes Input */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Catatan / Kondisi / Lokasi Rak:
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Contoh: Rak Depan B2, Exp 2027, Stok aman"
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white rounded-lg focus:bg-white dark:focus:bg-slate-800 focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {/* Submit */}
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg transition-colors"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleApply}
                className={`px-5 py-2 text-xs font-semibold text-white disabled:opacity-50 rounded-lg flex items-center gap-1.5 shadow-xs transition-colors ${
                  isSubtractActive
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : isAdditiveActive
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                <Check className="w-4 h-4" />
                {isSubmitting
                  ? 'Menyimpan ke Cloud...'
                  : isSubtractActive
                  ? `Kurangi & Simpan (-${qty} → ${finalQty} pcs)`
                  : isAdditiveActive
                  ? `Tambah & Simpan (+${qty} → ${finalQty} pcs)`
                  : 'Simpan ke Cloud'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Embedded Quantity Calculator */}
      <QuantityCalculatorModal
        isOpen={isCalcModalOpen}
        onClose={() => setIsCalcModalOpen(false)}
        activeUser={activeUser}
        disableAdditiveInit={true}
        targetItem={{
          ...item,
          quantity: qty,
          ...(isiPerDus && isiPerDus > 0 ? { isiPerDus } : {}),
          ...(isiPerPack && isiPerPack > 0 ? { isiPerPack } : {}),
        }}
        onApplyQuantity={async (_id, calculatedQty, calcNotes, calcIsiPerDus, calcIsiPerPack) => {
          setQty(calculatedQty);
          if (calcNotes) {
            setNotes(calcNotes);
          }
          if (calcIsiPerDus && calcIsiPerDus > 0) {
            setIsiPerDus(calcIsiPerDus);
          }
          if (calcIsiPerPack && calcIsiPerPack > 0) {
            setIsiPerPack(calcIsiPerPack);
          }
          setIsCalcModalOpen(false);
          return true;
        }}
      />
    </>
  );
};
