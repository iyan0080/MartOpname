import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import type { ZXingHtml5QrcodeDecoder } from 'html5-qrcode/esm/zxing-html5-qrcode-decoder';
import {
  X,
  Camera,
  RefreshCw,
  Zap,
  Volume2,
  Plus,
  Minus,
  CheckCircle,
  AlertTriangle,
  Calculator,
  Layers,
  Package,
  RotateCcw,
  QrCode,
  Image as ImageIcon,
  Scan,
} from 'lucide-react';
import { playScanSuccessSound, playScanWarningSound } from '../utils/soundEffects.ts';
import { extractScanCandidates, findItemsByScan } from '../utils/scanUtils.ts';
import { InventoryItem } from '../types/inventory.ts';

type VideoFrameVideoElement = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: (now: number, metadata: unknown) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

const SILENT_SCANNER_LOGGER = {
  log: () => {},
  warn: () => {},
  logError: () => {},
  logErrors: () => {},
};

const QR_FORMATS = [
  Html5QrcodeSupportedFormats.QR_CODE,
  Html5QrcodeSupportedFormats.DATA_MATRIX,
  Html5QrcodeSupportedFormats.AZTEC,
];

const BARCODE_1D_FORMATS = [
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.CODE_93,
  Html5QrcodeSupportedFormats.CODABAR,
  Html5QrcodeSupportedFormats.ITF,
];

const ALL_FORMATS = [...QR_FORMATS, ...BARCODE_1D_FORMATS];

const NATIVE_QR_FORMATS = ['qr_code', 'data_matrix', 'aztec'];
const NATIVE_1D_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'codabar',
  'itf',
];

interface BarcodeScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  items?: InventoryItem[];
  activeUser?: string;
  onScanResult: (
    barcode: string,
    mode: 'calculator' | 'increment'
  ) => Promise<{ success: boolean; item?: InventoryItem; notFound?: boolean }>;
  onApplyCalculatedQty?: (
    itemId: string,
    newQuantity: number,
    notes?: string,
    isiPerDus?: number,
    isiPerPack?: number,
    quantityMode?: 'add' | 'set'
  ) => Promise<boolean>;
  onOpenManualAdd: (barcode: string) => void;
  onOpenFullCalculator?: (item: InventoryItem) => void;
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  isOpen,
  onClose,
  items = [],
  activeUser = 'Petugas',
  onScanResult,
  onApplyCalculatedQty,
  onOpenManualAdd,
  onOpenFullCalculator,
}) => {
  const [isScanning, setIsScanning] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Scanner Mode: 'calculator' (default, count boxes/lusin) vs 'increment' (+1 pcs)
  const [scannerMode, setScannerMode] = useState<'calculator' | 'increment'>('calculator');

  // Viewfinder Target Mode: 'auto' (both), 'qr' (square 1:1), 'barcode' (wide 1D)
  const [scanTargetType, setScanTargetType] = useState<'auto' | 'qr' | 'barcode'>('auto');

  // Currently active scanned item for inline quantity calculator
  const [activeItem, setActiveItem] = useState<InventoryItem | null>(null);

  // Inline calculator state
  const [dusCount, setDusCount] = useState<number | ''>('');
  const [isiPerDus, setIsiPerDus] = useState<number | ''>(24);
  const [packCount, setPackCount] = useState<number | ''>('');
  const [isiPerPack, setIsiPerPack] = useState<number | ''>('');
  const [pcsExtra, setPcsExtra] = useState<number | ''>('');
  const [manualCalcQty, setManualCalcQty] = useState<number | ''>('');
  const [isSavingQty, setIsSavingQty] = useState(false);
  const [hasEditedCalc, setHasEditedCalc] = useState(false);
  const [calcOp, setCalcOp] = useState<'add' | 'subtract'>('add');

  type PendingUnsavedAction =
    | { type: 'next_code'; code: string; nextItemName?: string }
    | { type: 'switch_increment' }
    | { type: 'close' }
    | { type: 'open_add' };

  const [pendingUnsavedAction, setPendingUnsavedAction] = useState<PendingUnsavedAction | null>(null);

  const [lastScannedText, setLastScannedText] = useState<string | null>(null);
  const [lastScannedItem, setLastScannedItem] = useState<InventoryItem | null>(null);
  const [lastResultBadge, setLastResultBadge] = useState<string>('+1 Terhitung');
  const [lastIsQrCode, setLastIsQrCode] = useState(false);
  const [scanStatus, setScanStatus] = useState<'idle' | 'success' | 'not_found'>('idle');
  const [manualCode, setManualCode] = useState('');
  const [cameras, setCameras] = useState<{ id: string; label: string }[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [isTorchOn, setIsTorchOn] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const [isProcessingFile, setIsProcessingFile] = useState(false);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number; step: number } | null>(null);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [focusRipple, setFocusRipple] = useState<{ x: number; y: number; key: number } | null>(null);
  const [scanFlash, setScanFlash] = useState(false);

  const videoRef = useRef<VideoFrameVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const roiCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rotatedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const modalContainerRef = useRef<HTMLDivElement | null>(null);

  const [viewportHeight, setViewportHeight] = useState<number>(() => {
    if (typeof window === 'undefined') return 800;
    return window.visualViewport?.height ?? window.innerHeight;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      setViewportHeight(window.visualViewport?.height ?? window.innerHeight);
    };
    onResize();
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
    };
  }, []);

  const isCompactViewport = viewportHeight < 780;
  const isUltraCompactViewport = viewportHeight < 650;

  const isStartingRef = useRef(false);
  const scanSessionIdRef = useRef(0);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const isProcessingRef = useRef(false);
  const isSavingQtyRef = useRef(false);
  const hasEditedCalcRef = useRef(false);
  const pendingUnsavedActionRef = useRef<PendingUnsavedAction | null>(null);
  pendingUnsavedActionRef.current = pendingUnsavedAction;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const lastAnyScanTimeRef = useRef<number>(0);
  const lastScannedTimeRef = useRef<number>(0);
  const lastScannedTextRef = useRef<string | null>(null);
  const scannerModeRef = useRef(scannerMode);
  scannerModeRef.current = scannerMode;
  const scanTargetTypeRef = useRef(scanTargetType);
  scanTargetTypeRef.current = scanTargetType;
  const activeItemRef = useRef(activeItem);
  activeItemRef.current = activeItem;
  const onScanResultRef = useRef(onScanResult);
  onScanResultRef.current = onScanResult;
  const decodeLoopHandleRef = useRef<{ type: 'vfc' | 'raf'; id: number } | null>(null);
  const zxingDecodersRef = useRef<Partial<Record<'auto' | 'qr' | 'barcode', ZXingHtml5QrcodeDecoder>>>({});

  const setActiveItemSync = (item: InventoryItem | null) => {
    activeItemRef.current = item;
    setActiveItem(item);
  };

  const setHasEditedCalcSync = (edited: boolean) => {
    hasEditedCalcRef.current = edited;
    setHasEditedCalc(edited);
  };

  const resetCooldownForNextScan = () => {
    lastScannedTextRef.current = null;
    lastScannedTimeRef.current = 0;
    lastAnyScanTimeRef.current = 0;
    isProcessingRef.current = false;
  };

  const cleanActiveUser = (activeUser || 'Petugas').trim().toUpperCase();
  const isAdditiveStockMode = Boolean(activeItem && (activeItem.quantity || 0) > 0);

  // Calculate live inline total
  const calculatedTotal = React.useMemo(() => {
    if (typeof manualCalcQty === 'number' && manualCalcQty >= 0) {
      return manualCalcQty;
    }
    const d = typeof dusCount === 'number' ? dusCount : 0;
    const isi = typeof isiPerDus === 'number' ? isiPerDus : 0;
    const p = typeof packCount === 'number' ? packCount : 0;
    const isiPack = typeof isiPerPack === 'number' ? isiPerPack : 0;
    const extra = typeof pcsExtra === 'number' ? pcsExtra : 0;
    const total = d * isi + p * isiPack + extra;
    return Math.max(0, total);
  }, [dusCount, isiPerDus, packCount, isiPerPack, pcsExtra, manualCalcQty]);

  const isSubtractStockMode = isAdditiveStockMode && calcOp === 'subtract';
  const projectedFinalTotal = isAdditiveStockMode
    ? isSubtractStockMode
      ? Math.max(0, (activeItem?.quantity || 0) - calculatedTotal)
      : (activeItem?.quantity || 0) + calculatedTotal
    : calculatedTotal;

  const hasUnsavedChanges = Boolean(
    activeItem &&
      hasEditedCalc &&
      (calculatedTotal > 0 ||
        (typeof dusCount === 'number' && dusCount > 0) ||
        (typeof packCount === 'number' && packCount > 0) ||
        (typeof pcsExtra === 'number' && pcsExtra > 0))
  );
  const hasUnsavedChangesRef = useRef(hasUnsavedChanges);
  hasUnsavedChangesRef.current = hasUnsavedChanges;

  // Reset states when item changes (prioritizing saved isiPerDus and isiPerPack)
  useEffect(() => {
    setHasEditedCalcSync(false);
    setPendingUnsavedAction(null);
    setCalcOp('add');
    if (activeItem) {
      if (activeItem.isiPerDus && activeItem.isiPerDus > 0) {
        setIsiPerDus(Math.max(1, Math.round(activeItem.isiPerDus)));
      } else {
        const nameLower = activeItem.namaBarang.toLowerCase();
        if (nameLower.includes('mie') || nameLower.includes('indomie') || nameLower.includes('sedap')) {
          setIsiPerDus(40);
        } else if (nameLower.includes('minyak') || nameLower.includes('bimoli') || nameLower.includes('sanco')) {
          setIsiPerDus(12);
        } else if (nameLower.includes('susu') || nameLower.includes('kental')) {
          setIsiPerDus(48);
        } else {
          setIsiPerDus(24);
        }
      }
      if (activeItem.isiPerPack && activeItem.isiPerPack > 0) {
        setIsiPerPack(Math.max(1, Math.round(activeItem.isiPerPack)));
      } else {
        setIsiPerPack('');
      }
      setDusCount('');
      setPackCount('');
      setPcsExtra('');
      // Start from empty/0 so every new count adds to existing stock (both same & different user)
      setManualCalcQty('');
    }
  }, [activeItem, cleanActiveUser]);

  // Stop active decode loop cleanly
  const stopDecodeLoop = () => {
    const handle = decodeLoopHandleRef.current;
    decodeLoopHandleRef.current = null;
    if (!handle) return;
    if (handle.type === 'vfc' && videoRef.current?.cancelVideoFrameCallback) {
      try {
        videoRef.current.cancelVideoFrameCallback(handle.id);
      } catch {}
    } else {
      cancelAnimationFrame(handle.id);
    }
  };

  // Enumerate cameras cleanly WITHOUT reopening a temporary stream (0ms overhead)
  const refreshCameraDevicesList = async () => {
    try {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices
        .filter((d) => d.kind === 'videoinput' && d.deviceId)
        .map((d, idx) => ({
          id: d.deviceId,
          label: d.label || `Kamera ${idx + 1}`,
        }));
      if (videoInputs.length > 0 && isOpenRef.current) {
        setCameras(videoInputs);
      }
    } catch {
      // Ignore enumerate error
    }
  };

  // Helper to get active MediaStreamTrack
  const getActiveVideoTrack = (): MediaStreamTrack | null => {
    const stream = mediaStreamRef.current || (videoRef.current?.srcObject as MediaStream | null);
    return stream?.getVideoTracks()?.[0] || null;
  };

  // Compute exact visible video sub-rect under CSS object-cover, then crop centered reticle ROI at crisp sensor resolution
  const drawCroppedRoiCanvas = (
    videoEl: HTMLVideoElement,
    targetType: 'auto' | 'qr' | 'barcode',
    maxOutputWidth: number,
    rotate90 = false
  ): HTMLCanvasElement | null => {
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    if (!vw || !vh) return null;

    const containerW = viewportRef.current?.clientWidth || vw;
    const containerH = viewportRef.current?.clientHeight || vh;

    // Visible portion of raw video when rendered with object-cover
    const videoAspect = vw / vh;
    const boxAspect = containerW / Math.max(1, containerH);

    let visW = vw;
    let visH = vh;
    let visX = 0;
    let visY = 0;

    if (videoAspect > boxAspect) {
      visW = vh * boxAspect;
      visX = (vw - visW) / 2;
    } else {
      visH = vw / boxAspect;
      visY = (vh - visH) / 2;
    }

    // Crop ROI matching visual reticle proportions (+ slight forgiving margin)
    let roiW = visW * 0.84;
    let roiH = visH * 0.72;
    if (targetType === 'barcode') {
      roiW = visW * 0.88;
      roiH = Math.min(visH * 0.56, Math.max(140, visH * 0.48));
    } else if (targetType === 'qr') {
      const side = Math.min(visW * 0.72, visH * 0.88);
      roiW = side;
      roiH = side;
    }

    const sx = Math.max(0, Math.round(visX + (visW - roiW) / 2));
    const sy = Math.max(0, Math.round(visY + (visH - roiH) / 2));
    const sw = Math.max(32, Math.min(vw - sx, Math.round(roiW)));
    const sh = Math.max(32, Math.min(vh - sy, Math.round(roiH)));

    const scale = sw > maxOutputWidth ? maxOutputWidth / sw : 1;
    const dw = Math.max(32, Math.round(sw * scale));
    const dh = Math.max(32, Math.round(sh * scale));

    if (!roiCanvasRef.current) {
      roiCanvasRef.current = document.createElement('canvas');
    }
    const roiCanvas = roiCanvasRef.current;
    if (roiCanvas.width !== dw || roiCanvas.height !== dh) {
      roiCanvas.width = dw;
      roiCanvas.height = dh;
    }
    const ctx = roiCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, dw, dh);

    if (!rotate90) {
      return roiCanvas;
    }

    if (!rotatedCanvasRef.current) {
      rotatedCanvasRef.current = document.createElement('canvas');
    }
    const rotCanvas = rotatedCanvasRef.current;
    if (rotCanvas.width !== dh || rotCanvas.height !== dw) {
      rotCanvas.width = dh;
      rotCanvas.height = dw;
    }
    const rCtx = rotCanvas.getContext('2d', { willReadFrequently: true });
    if (!rCtx) return roiCanvas;
    rCtx.save();
    rCtx.translate(dh / 2, dw / 2);
    rCtx.rotate(Math.PI / 2);
    rCtx.drawImage(roiCanvas, -dw / 2, -dh / 2);
    rCtx.restore();
    return rotCanvas;
  };

  // Lazy-load pure-JS ZXing decoder ONLY when needed (iOS Safari, Firefox, or unsupported native 1D format)
  const getZxingDecoder = async (
    target: 'auto' | 'qr' | 'barcode',
    tryHarder: boolean
  ): Promise<ZXingHtml5QrcodeDecoder | null> => {
    try {
      let decoder = zxingDecodersRef.current[target];
      if (!decoder) {
        const mod = await import('html5-qrcode/esm/zxing-html5-qrcode-decoder');
        const formats =
          target === 'qr' ? QR_FORMATS : target === 'barcode' ? BARCODE_1D_FORMATS : ALL_FORMATS;
        decoder = new mod.ZXingHtml5QrcodeDecoder(formats, false, SILENT_SCANNER_LOGGER);
        zxingDecodersRef.current[target] = decoder;
      }
      // Dynamically adjust TRY_HARDER hint without reconstructing the decoder
      const hints = (decoder as unknown as { hints?: Map<number, unknown> }).hints;
      if (hints && typeof hints.set === 'function') {
        // ZXing DecodeHintType.TRY_HARDER === 3
        hints.set(3, tryHarder);
      }
      return decoder;
    } catch {
      return null;
    }
  };

  // Adaptive single-loop decoder: uses hardware BarcodeDetector (zero JS CPU) when supported,
  // alternating full-frame <video> + high-res cropped reticle ROI, and crisp cropped-ROI ZXing fallback on non-native browsers.
  const startDecodeLoop = async (sessionId: number) => {
    stopDecodeLoop();

    let DetectorCtor: any = null;
    let supportedNativeSet = new Set<string>();

    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      DetectorCtor = (window as unknown as { BarcodeDetector: any }).BarcodeDetector;
      try {
        if (typeof DetectorCtor.getSupportedFormats === 'function') {
          const list: string[] = await DetectorCtor.getSupportedFormats();
          supportedNativeSet = new Set(list);
        } else {
          NATIVE_QR_FORMATS.forEach((f) => supportedNativeSet.add(f));
          NATIVE_1D_FORMATS.forEach((f) => supportedNativeSet.add(f));
        }
      } catch {
        DetectorCtor = null;
      }
    }

    if (sessionId !== scanSessionIdRef.current || !isOpenRef.current) return;

    const filterNative = (list: string[]) => list.filter((f) => supportedNativeSet.has(f));
    const nativeQrFormats = filterNative(NATIVE_QR_FORMATS);
    const native1DFormats = filterNative(NATIVE_1D_FORMATS);
    const nativeAllFormats = filterNative([...NATIVE_QR_FORMATS, ...NATIVE_1D_FORMATS]);

    const makeNativeDetector = (target: 'auto' | 'qr' | 'barcode') => {
      if (!DetectorCtor) return null;
      const formats =
        target === 'qr' ? nativeQrFormats : target === 'barcode' ? native1DFormats : nativeAllFormats;
      if (formats.length === 0) return null;
      try {
        return new DetectorCtor({ formats });
      } catch {
        return null;
      }
    };

    let activeTarget = scanTargetTypeRef.current;
    let nativeDetector = makeNativeDetector(activeTarget);

    // Check if native BarcodeDetector fully covers the active target (avoid wasteful JS ZXing when hardware supports it!)
    const isNativeCompleteFor = (target: 'auto' | 'qr' | 'barcode') => {
      if (!nativeDetector) return false;
      if (target === 'qr') return nativeQrFormats.length > 0;
      if (target === 'barcode') return native1DFormats.length > 0;
      return nativeQrFormats.length > 0 && native1DFormats.length > 0;
    };

    let inFlight = false;
    let lastDecodeTs = 0;
    let frameCounter = 0;

    const scheduleNext = () => {
      if (sessionId !== scanSessionIdRef.current || !isOpenRef.current || !mediaStreamRef.current) {
        return;
      }
      const videoEl = videoRef.current;
      if (videoEl?.requestVideoFrameCallback) {
        const id = videoEl.requestVideoFrameCallback((now) => void runFrame(now));
        decodeLoopHandleRef.current = { type: 'vfc', id };
      } else {
        const id = requestAnimationFrame((now) => void runFrame(now));
        decodeLoopHandleRef.current = { type: 'raf', id };
      }
    };

    const runFrame = async (ts: number) => {
      if (sessionId !== scanSessionIdRef.current || !isOpenRef.current || !mediaStreamRef.current) {
        return;
      }

      const target = scanTargetTypeRef.current;
      if (activeTarget !== target) {
        activeTarget = target;
        nativeDetector = makeNativeDetector(activeTarget);
      }

      const nativeComplete = isNativeCompleteFor(target);
      const minIntervalMs = nativeComplete ? 35 : 75;

      const videoEl = videoRef.current;
      if (
        inFlight ||
        ts - lastDecodeTs < minIntervalMs ||
        isProcessingRef.current ||
        isSavingQtyRef.current ||
        pendingUnsavedActionRef.current !== null ||
        !videoEl ||
        videoEl.readyState < 2 ||
        videoEl.videoWidth === 0
      ) {
        scheduleNext();
        return;
      }

      if (videoEl.paused) {
        videoEl.play().catch(() => {});
        scheduleNext();
        return;
      }

      lastDecodeTs = ts;
      inFlight = true;
      frameCounter += 1;

      try {
        let decodedValue: string | null = null;

        // 1. Hardware Native Fast Path (zero main-thread JS decoding overhead!)
        if (nativeDetector) {
          // Alternate between full-frame <video> (instant wide capture) and crisp cropped ROI canvas (boosts small/distant 1D barcodes)
          const useRoiCrop = frameCounter % 2 === 0;
          const source: CanvasImageSource = useRoiCrop
            ? drawCroppedRoiCanvas(videoEl, target, 960) || videoEl
            : videoEl;

          try {
            const results: Array<{ rawValue?: string }> = await nativeDetector.detect(source);
            const first = results?.find((b) => b.rawValue && b.rawValue.trim().length > 0);
            if (first?.rawValue) {
              decodedValue = first.rawValue;
            }
          } catch {
            // Ignore transient GPU/video frame error
          }
        }

        // 2. Crisp Cropped-ROI JS ZXing Fallback (only runs if native lacks 1D/QR support or isn't available)
        if (!decodedValue && !nativeComplete) {
          // If native already handled QR in 'auto' mode, narrow JS fallback exclusively to 1D barcodes for speed
          const zxingTarget: 'auto' | 'qr' | 'barcode' =
            nativeDetector && target === 'auto' && nativeQrFormats.length > 0 ? 'barcode' : target;
          const useHarder = frameCounter % 3 === 0;
          const rotateVertical = zxingTarget !== 'qr' && frameCounter % 4 === 0;

          const roiCanvas = drawCroppedRoiCanvas(videoEl, zxingTarget, 720, rotateVertical);
          if (roiCanvas) {
            const decoder = await getZxingDecoder(zxingTarget, useHarder);
            if (decoder) {
              try {
                const res = await decoder.decodeAsync(roiCanvas);
                if (res?.text && res.text.trim().length > 0) {
                  decodedValue = res.text;
                }
              } catch {
                // NotFoundException on normal empty frames
              }
            }
          }
        }

        if (decodedValue && sessionId === scanSessionIdRef.current && isOpenRef.current) {
          handleBarcodeDetected(decodedValue);
        }
      } finally {
        inFlight = false;
        scheduleNext();
      }
    };

    scheduleNext();
  };

  // Start scanner immediately on open (direct HD stream, 0ms library init delay)
  useEffect(() => {
    if (!isOpen) {
      stopScanner();
      setScanStatus('idle');
      setLastScannedText(null);
      resetCooldownForNextScan();
      setLastScannedItem(null);
      setActiveItemSync(null);
      setHasEditedCalcSync(false);
      setPendingUnsavedAction(null);
      setDusCount('');
      setPackCount('');
      setPcsExtra('');
      setManualCalcQty('');
      setCalcOp('add');
      setZoomRange(null);
      setZoomLevel(1);
      setHasTorch(false);
      return;
    }

    resetCooldownForNextScan();
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      startScanner(selectedCameraId || undefined);
    } else {
      setCameraError('Browser tidak mendukung akses kamera langsung. Silakan ketik kode secara manual.');
    }

    return () => {
      stopScanner();
    };
  }, [isOpen]);

  const startScanner = async (explicitCameraId?: string) => {
    const sessionId = ++scanSessionIdRef.current;

    try {
      isStartingRef.current = true;
      setCameraError(null);
      setHasTorch(false);
      setZoomRange(null);
      setZoomLevel(1);

      await stopScanner(false);
      if (sessionId !== scanSessionIdRef.current || !isOpenRef.current) return;

      const baseTarget: MediaTrackConstraints = explicitCameraId
        ? { deviceId: { exact: explicitCameraId } }
        : { facingMode: { ideal: 'environment' } };

      const attempts: MediaStreamConstraints[] = [
        {
          video: {
            ...baseTarget,
            width: { ideal: 1920, min: 640 },
            height: { ideal: 1080, min: 480 },
            frameRate: { ideal: 30, max: 60 },
          },
          audio: false,
        },
        {
          video: {
            ...baseTarget,
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          },
          audio: false,
        },
        {
          video: baseTarget,
          audio: false,
        },
        {
          video: true,
          audio: false,
        },
      ];

      let stream: MediaStream | null = null;
      let lastErr: unknown = null;
      for (const constraints of attempts) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (err) {
          lastErr = err;
        }
      }

      if (!stream) {
        throw lastErr || new Error('Kamera tidak tersedia');
      }

      // If modal closed or superseded while awaiting getUserMedia, release tracks cleanly
      if (sessionId !== scanSessionIdRef.current || !isOpenRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      mediaStreamRef.current = stream;
      const videoEl = videoRef.current;
      if (!videoEl) {
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        return;
      }

      videoEl.srcObject = stream;
      await videoEl.play().catch(() => {});

      if (sessionId !== scanSessionIdRef.current || !isOpenRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        return;
      }

      setIsScanning(true);

      // Refresh camera list in background & apply optimal camera track capabilities
      refreshCameraDevicesList();

      const track = stream.getVideoTracks()?.[0] || null;
      if (track) {
        const settings = track.getSettings?.();
        if (settings?.deviceId && !explicitCameraId) {
          setSelectedCameraId(settings.deviceId);
        }

        const caps = track.getCapabilities?.() as any;
        if (caps) {
          const advanced: Record<string, unknown> = {};
          if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            advanced.focusMode = 'continuous';
          }
          if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes('continuous')) {
            advanced.exposureMode = 'continuous';
          }
          if (Array.isArray(caps.whiteBalanceMode) && caps.whiteBalanceMode.includes('continuous')) {
            advanced.whiteBalanceMode = 'continuous';
          }
          if (Object.keys(advanced).length > 0) {
            track.applyConstraints({ advanced: [advanced as any] }).catch(() => {});
          }

          if (caps.torch) {
            setHasTorch(true);
          }
          if (
            caps.zoom &&
            typeof caps.zoom.min === 'number' &&
            typeof caps.zoom.max === 'number' &&
            caps.zoom.max > caps.zoom.min
          ) {
            setZoomRange({
              min: caps.zoom.min,
              max: caps.zoom.max,
              step: caps.zoom.step || 0.1,
            });
          }
        }
      }

      // Start responsive hardware/ROI decode loop
      void startDecodeLoop(sessionId);
    } catch (err: any) {
      if (sessionId === scanSessionIdRef.current && isOpenRef.current) {
        console.warn('Failed to start scanner:', err);
        setCameraError(err?.message || 'Gagal mengakses kamera. Pastikan izin kamera aktif.');
        setIsScanning(false);
      }
    } finally {
      if (sessionId === scanSessionIdRef.current) {
        isStartingRef.current = false;
      }
    }
  };

  const stopScanner = async (bumpSession = true) => {
    if (bumpSession) {
      scanSessionIdRef.current += 1;
    }
    stopDecodeLoop();

    if (mediaStreamRef.current) {
      try {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      } catch {}
      mediaStreamRef.current = null;
    }

    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.srcObject = null;
      } catch {}
    }

    setIsScanning(false);
    setIsTorchOn(false);
  };

  const toggleTorch = async () => {
    const track = getActiveVideoTrack();
    if (!track || !hasTorch) return;
    try {
      const nextState = !isTorchOn;
      await track.applyConstraints({
        advanced: [{ torch: nextState } as any],
      });
      setIsTorchOn(nextState);
    } catch (err) {
      console.warn('Failed to toggle torch:', err);
    }
  };

  const applyZoom = async (targetZoom: number) => {
    if (!zoomRange) return;
    const clamped = Math.min(zoomRange.max, Math.max(zoomRange.min, targetZoom));
    try {
      const track = getActiveVideoTrack();
      if (track) {
        await track.applyConstraints({
          advanced: [{ zoom: clamped } as any],
        });
        setZoomLevel(clamped);
      }
    } catch {
      // Ignore unsupported zoom constraint error
    }
  };

  const handleTapToFocus = async (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isScanning || !viewportRef.current) return;
    const rect = viewportRef.current.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;

    setFocusRipple({
      x: localX,
      y: localY,
      key: Date.now(),
    });
    setTimeout(() => {
      setFocusRipple((curr) => (curr && Date.now() - curr.key >= 600 ? null : curr));
    }, 650);

    const track = getActiveVideoTrack();
    if (!track) return;
    const caps = track.getCapabilities?.() as any;
    if (!caps?.focusMode && !caps?.pointsOfInterest) return;

    const nx = Math.min(1, Math.max(0, localX / Math.max(1, rect.width)));
    const ny = Math.min(1, Math.max(0, localY / Math.max(1, rect.height)));

    try {
      const focusStep: Record<string, unknown> = {};
      if (Array.isArray(caps?.focusMode) && caps.focusMode.includes('single-shot')) {
        focusStep.focusMode = 'single-shot';
      }
      if (caps?.pointsOfInterest) {
        focusStep.pointsOfInterest = [{ x: nx, y: ny }];
      }
      if (Object.keys(focusStep).length > 0) {
        await track.applyConstraints({ advanced: [focusStep as any] });
      }
      if (Array.isArray(caps?.focusMode) && caps.focusMode.includes('continuous')) {
        setTimeout(() => {
          track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] }).catch(() => {});
        }, 320);
      }
    } catch {
      // Ignore if lens ignores manual focus trigger
    }
  };

  const handleBarcodeDetected = async (rawCode: string, bypassUnsavedCheck = false) => {
    const code = rawCode.trim();
    if (!code || isSavingQtyRef.current) return;
    if (!bypassUnsavedCheck && pendingUnsavedActionRef.current !== null) return;
    const now = Date.now();

    // Prevent concurrent frame double-dispatch (180ms guard across dual native + ZXing decoders)
    if (!bypassUnsavedCheck && (isProcessingRef.current || now - lastAnyScanTimeRef.current < 180)) {
      return;
    }

    // While inline calculator is open for the SAME barcode, ignore duplicate reads of that same code
    // so typed Dus/RTG/Pcs values aren't reset — while ALWAYS allowing a DIFFERENT next barcode immediately!
    if (!bypassUnsavedCheck && code === lastScannedTextRef.current) {
      if (activeItemRef.current && scannerModeRef.current === 'calculator') {
        return;
      }
      if (now - lastScannedTimeRef.current < 900) {
        return;
      }
    }

    // Check if user entered quantity for activeItem and hasn't saved yet before continuing to next item
    if (!bypassUnsavedCheck && activeItemRef.current && hasUnsavedChangesRef.current) {
      const matchedNext = findItemsByScan(itemsRef.current, code)[0];
      // Ignore if scanned code belongs to the exact same active item
      if (matchedNext && matchedNext.id === activeItemRef.current.id) {
        return;
      }
      playScanWarningSound();
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate([40, 40, 40]);
        } catch {}
      }
      setPendingUnsavedAction({
        type: 'next_code',
        code,
        nextItemName: matchedNext?.namaBarang,
      });
      return;
    }

    isProcessingRef.current = true;
    lastAnyScanTimeRef.current = now;
    lastScannedTimeRef.current = now;
    lastScannedTextRef.current = code;
    setLastScannedText(code);

    // Subtle visual flash & haptic pulse for immediate feedback
    setScanFlash(true);
    setTimeout(() => setScanFlash(false), 240);
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(45);
      } catch {}
    }

    // Detect if this is a QR code format (non-numeric, JSON, URL, or length > 14)
    const isQr =
      code.startsWith('http://') ||
      code.startsWith('https://') ||
      code.startsWith('{') ||
      code.includes('\n') ||
      !/^\d{8,14}$/.test(code);
    setLastIsQrCode(isQr);

    try {
      const result = await onScanResultRef.current(code, scannerModeRef.current);
      if (result.success && result.item) {
        playScanSuccessSound();
        setScanStatus('success');
        setLastScannedItem(result.item);

        if (scannerModeRef.current === 'calculator') {
          setActiveItemSync(result.item);
        } else {
          setLastResultBadge('+1 Terhitung');
          setActiveItemSync(null);
        }
      } else {
        playScanWarningSound();
        setScanStatus('not_found');
        setLastScannedItem(null);
        setActiveItemSync(null);
      }
    } catch {
      playScanWarningSound();
      setScanStatus('not_found');
      setLastScannedItem(null);
      setActiveItemSync(null);
    } finally {
      isProcessingRef.current = false;
    }
  };

  // Support scanning QR Code / Barcode directly from image or photo gallery
  const handleImageFileScan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsProcessingFile(true);
    let fileScanner: Html5Qrcode | null = null;
    try {
      let decoded: string | null = null;

      // Try native hardware BarcodeDetector first (handles high-res photos quickly)
      if (typeof window !== 'undefined' && 'BarcodeDetector' in window && typeof createImageBitmap === 'function') {
        try {
          const DetectorCtor = (window as unknown as { BarcodeDetector: any }).BarcodeDetector;
          const detector = new DetectorCtor({
            formats: [...NATIVE_QR_FORMATS, ...NATIVE_1D_FORMATS],
          });
          const bitmap = await createImageBitmap(file);
          try {
            const found: Array<{ rawValue?: string }> = await detector.detect(bitmap);
            const first = found?.find((b) => b.rawValue && b.rawValue.trim().length > 0);
            if (first?.rawValue) {
              decoded = first.rawValue;
            }
          } finally {
            bitmap.close?.();
          }
        } catch {
          // Fall through to Html5Qrcode.scanFile
        }
      }

      if (!decoded) {
        const tempId = 'file-scan-temp-elem';
        let tempDiv = document.getElementById(tempId);
        if (!tempDiv) {
          tempDiv = document.createElement('div');
          tempDiv.id = tempId;
          tempDiv.style.display = 'none';
          document.body.appendChild(tempDiv);
        }

        fileScanner = new Html5Qrcode(tempId, false);
        decoded = await fileScanner.scanFile(file, false);
      }

      if (decoded) {
        resetCooldownForNextScan();
        await handleBarcodeDetected(decoded);
      }
    } catch (err: any) {
      console.warn('File scan error:', err);
      setScanStatus('not_found');
      setLastScannedText('Gambar tidak terdeteksi');
      resetCooldownForNextScan();
      setLastIsQrCode(true);
      playScanWarningSound();
    } finally {
      if (fileScanner) {
        try {
          await fileScanner.clear();
        } catch {}
      }
      setIsProcessingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    const trimmed = manualCode.trim();
    if (!activeItemRef.current || !hasUnsavedChangesRef.current) {
      resetCooldownForNextScan();
    }
    handleBarcodeDetected(trimmed);
    setManualCode('');
  };

  const runPendingUnsavedAction = async (action: PendingUnsavedAction) => {
    setPendingUnsavedAction(null);
    if (action.type === 'next_code') {
      resetCooldownForNextScan();
      await handleBarcodeDetected(action.code, true);
    } else if (action.type === 'switch_increment') {
      setScannerMode('increment');
      setActiveItemSync(null);
      setHasEditedCalcSync(false);
      resetCooldownForNextScan();
    } else if (action.type === 'open_add') {
      setActiveItemSync(null);
      setHasEditedCalcSync(false);
      onOpenManualAdd('');
      onClose();
    } else if (action.type === 'close') {
      setActiveItemSync(null);
      setHasEditedCalcSync(false);
      stopScanner();
      onClose();
    }
  };

  const handleSaveCalculatedQuantity = async (): Promise<boolean> => {
    if (!activeItem || !onApplyCalculatedQty) return false;
    isSavingQtyRef.current = true;
    setIsSavingQty(true);

    const validIsiPerDus =
      typeof isiPerDus === 'number' && isiPerDus > 0
        ? Math.max(1, Math.round(isiPerDus))
        : undefined;

    const validIsiPerPack =
      typeof isiPerPack === 'number' && isiPerPack > 0
        ? Math.max(1, Math.round(isiPerPack))
        : undefined;

    const parts: string[] = [];
    if (typeof dusCount === 'number' && dusCount > 0) {
      parts.push(`${dusCount} dus × ${isiPerDus || 0}`);
    }
    if (typeof packCount === 'number' && packCount > 0) {
      parts.push(`${packCount} rtg/pack × ${isiPerPack || 0}`);
    }
    if ((typeof pcsExtra === 'number' && pcsExtra > 0) || parts.length > 0) {
      parts.push(`${pcsExtra || 0} pcs`);
    }

    const isSubtract = isAdditiveStockMode && calcOp === 'subtract';
    const signedTotal = isSubtract ? -calculatedTotal : calculatedTotal;
    const note =
      parts.length > 0
        ? `${isSubtract ? 'Kurangi Stok' : 'Kalkulator'}: ${parts.join(' + ')} = ${signedTotal} pcs`
        : `${isSubtract ? 'Kurangi Stok' : 'Kalkulator'}: ${signedTotal} pcs`;

    const quantityMode: 'add' | 'set' = 'add';

    try {
      const success = await onApplyCalculatedQty(
        activeItem.id,
        signedTotal,
        note,
        validIsiPerDus,
        validIsiPerPack,
        quantityMode
      );

      if (success) {
        const prevQty = Math.max(0, activeItem.quantity || 0);
        const expectedFinalQty = Math.max(0, prevQty + signedTotal);
        const appliedDelta = expectedFinalQty - prevQty;
        const nextUserCounts: Record<string, number> = { ...(activeItem.userCounts || {}) };
        if (
          prevQty > 0 &&
          Object.keys(nextUserCounts).length === 0 &&
          activeItem.lastUpdatedBy
        ) {
          nextUserCounts[activeItem.lastUpdatedBy.trim().toUpperCase()] = prevQty;
        }
        if (expectedFinalQty === 0) {
          Object.keys(nextUserCounts).forEach((k) => delete nextUserCounts[k]);
        } else if (appliedDelta !== 0) {
          const nextUserVal = Math.max(0, (nextUserCounts[cleanActiveUser] || 0) + appliedDelta);
          if (nextUserVal > 0) nextUserCounts[cleanActiveUser] = nextUserVal;
          else delete nextUserCounts[cleanActiveUser];
        }
        const updatedItem: InventoryItem = {
          ...activeItem,
          quantity: expectedFinalQty,
          lastUpdatedBy: cleanActiveUser,
          userCounts: nextUserCounts,
          ...(validIsiPerDus ? { isiPerDus: validIsiPerDus } : {}),
          ...(validIsiPerPack ? { isiPerPack: validIsiPerPack } : {}),
        };
        playScanSuccessSound();
        setLastScannedItem(updatedItem);
        setLastResultBadge(
          isAdditiveStockMode
            ? isSubtract
              ? `-${calculatedTotal} Dikurangi`
              : `+${calculatedTotal} Ditambahkan`
            : 'Tersimpan'
        );
        setScanStatus('success');
        setHasEditedCalcSync(false);
        setCalcOp('add');
        setDusCount('');
        setPackCount('');
        setPcsExtra('');
        setManualCalcQty('');
        setActiveItemSync(null);
        resetCooldownForNextScan();
        return true;
      }
      return false;
    } finally {
      isSavingQtyRef.current = false;
      setIsSavingQty(false);
    }
  };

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

  if (!isOpen) return null;

  const cameraHeightClass = activeItem
    ? isUltraCompactViewport
      ? 'h-[120px]'
      : isCompactViewport
      ? 'h-[150px]'
      : 'h-[185px] sm:h-[210px]'
    : isUltraCompactViewport
    ? 'h-[190px]'
    : 'h-[235px] sm:h-[275px]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-xs"
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div
        ref={modalContainerRef}
        tabIndex={-1}
        className="relative w-full max-w-lg bg-white dark:bg-slate-900 rounded-xl shadow-2xl overflow-hidden border border-slate-200 dark:border-slate-800 flex flex-col max-h-[calc(100dvh-16px)] sm:max-h-[calc(100dvh-28px)] outline-none"
      >
        {/* Hidden File Input for Image/Gallery QR scanning */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleImageFileScan}
          className="hidden"
        />

        {/* Header */}
        <div
          className={`flex items-center justify-between px-3.5 sm:px-5 ${
            isCompactViewport ? 'py-2' : 'py-3'
          } border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 shrink-0`}
        >
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 rounded-lg">
              <Camera className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-tight">
                  Scan Barcode & QR Code Mart
                </h2>
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-300 flex items-center gap-1">
                  <QrCode className="w-3 h-3" />
                  QR + Barcode
                </span>
              </div>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                Ketuk layar kamera untuk fokus ulang · Auto-deteksi cepat
              </p>
            </div>
          </div>
          <button
            onClick={() => {
              if (hasUnsavedChanges) {
                playScanWarningSound();
                setPendingUnsavedAction({ type: 'close' });
                return;
              }
              stopScanner();
              onClose();
            }}
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Camera Viewport Area */}
        <div
          ref={viewportRef}
          onClick={handleTapToFocus}
          className={`relative bg-black flex flex-col items-center justify-center ${cameraHeightClass} transition-[height] duration-200 overflow-hidden shrink-0 cursor-crosshair`}
        >
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className="w-full h-full object-cover"
          />

          {/* Crisp Non-Blocking Target Reticle + Laser Line */}
          {isScanning && !cameraError && (
            <div className="absolute inset-0 pointer-events-none flex items-center justify-center z-[5]">
              <div
                className={`relative transition-all duration-200 border border-white/25 rounded-xl ${
                  scanFlash
                    ? 'ring-2 ring-emerald-400 bg-emerald-400/15'
                    : 'bg-transparent'
                } ${
                  scanTargetType === 'qr'
                    ? 'w-44 h-44 sm:w-48 sm:h-48'
                    : scanTargetType === 'barcode'
                    ? 'w-[78%] h-28 sm:h-32'
                    : 'w-[72%] h-40 sm:h-44'
                }`}
              >
                {/* Corner brackets */}
                <span className="absolute -top-0.5 -left-0.5 w-5 h-5 border-t-2 border-l-2 border-blue-400 rounded-tl-md" />
                <span className="absolute -top-0.5 -right-0.5 w-5 h-5 border-t-2 border-r-2 border-blue-400 rounded-tr-md" />
                <span className="absolute -bottom-0.5 -left-0.5 w-5 h-5 border-b-2 border-l-2 border-blue-400 rounded-bl-md" />
                <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 border-b-2 border-r-2 border-blue-400 rounded-br-md" />

                {/* Animated Laser Line */}
                <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 bg-gradient-to-r from-transparent via-emerald-400 to-transparent shadow-[0_0_8px_rgba(52,211,153,0.9)] animate-scan-laser" />
              </div>
            </div>
          )}

          {/* Tap-to-Focus Visual Indicator */}
          {focusRipple && (
            <div
              key={focusRipple.key}
              className="absolute pointer-events-none w-12 h-12 -ml-6 -mt-6 rounded-full border-2 border-amber-400/90 shadow-[0_0_10px_rgba(251,191,36,0.7)] animate-ping z-10"
              style={{ left: focusRipple.x, top: focusRipple.y }}
            />
          )}

          {/* Camera Error Message */}
          {cameraError && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-0 p-5 flex flex-col items-center justify-center bg-slate-900 text-center text-white z-20 cursor-default"
            >
              <AlertTriangle className="w-9 h-9 text-amber-400 mb-2" />
              <p className="text-sm font-semibold mb-1 text-slate-100">Kamera Belum Aktif</p>
              <p className="text-xs text-slate-300 mb-3 max-w-xs">{cameraError}</p>
              <div className="flex gap-2">
                <button
                  onClick={() => startScanner(selectedCameraId || undefined)}
                  className="px-4 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg flex items-center gap-2"
                >
                  <RefreshCw className="w-4 h-4" /> Aktifkan Kamera
                </button>
              </div>
            </div>
          )}

          {/* Top Controls Overlay (Torch, Camera Switch, & Image File Upload) */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute top-2.5 right-2.5 flex items-center gap-1.5 z-10"
          >
            {/* Upload Foto / Gambar QR Code button */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isProcessingFile}
              className="p-2 bg-black/60 hover:bg-black/80 text-white rounded-lg backdrop-blur-md transition-colors flex items-center gap-1 text-xs border border-white/10"
              title="Scan Barcode / QR Code dari Foto atau File Gambar"
            >
              <ImageIcon className="w-4 h-4 text-purple-300" />
              <span className="hidden sm:inline text-[11px] font-medium">Foto QR</span>
            </button>

            {hasTorch && (
              <button
                type="button"
                onClick={toggleTorch}
                className={`p-2 rounded-lg text-xs font-medium backdrop-blur-md transition-colors ${
                  isTorchOn ? 'bg-amber-400 text-slate-950' : 'bg-black/50 text-white hover:bg-black/70'
                }`}
                title="Lampu Kilat / Torch"
              >
                <Zap className="w-4 h-4" />
              </button>
            )}

            {cameras.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  const currentIdx = cameras.findIndex((c) => c.id === selectedCameraId);
                  const nextCam = cameras[(currentIdx + 1) % cameras.length];
                  setSelectedCameraId(nextCam.id);
                  startScanner(nextCam.id);
                }}
                className="p-2 bg-black/50 hover:bg-black/70 text-white rounded-lg backdrop-blur-md transition-colors"
                title="Ganti Kamera / Lensa"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Top Left: Target Mode Switcher (Auto / QR Code / Barcode) - Instant, Zero Camera Restart */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute top-2.5 left-2.5 z-10"
          >
            <div className="flex items-center gap-0.5 bg-black/70 backdrop-blur-md p-0.5 rounded-lg border border-white/15">
              <button
                type="button"
                onClick={() => setScanTargetType('auto')}
                className={`px-2 py-1 rounded-md text-[10px] sm:text-[11px] font-semibold transition-all ${
                  scanTargetType === 'auto'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
                title="Deteksi Otomatis Semua Barcode & QR Code"
              >
                Auto
              </button>
              <button
                type="button"
                onClick={() => setScanTargetType('qr')}
                className={`px-2 py-1 rounded-md text-[10px] sm:text-[11px] font-semibold flex items-center gap-1 transition-all ${
                  scanTargetType === 'qr'
                    ? 'bg-purple-600 text-white shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
                title="Fokus Scan QR Code Kotak (2D)"
              >
                <QrCode className="w-3 h-3 text-purple-300" />
                <span>QR</span>
              </button>
              <button
                type="button"
                onClick={() => setScanTargetType('barcode')}
                className={`px-2 py-1 rounded-md text-[10px] sm:text-[11px] font-semibold transition-all ${
                  scanTargetType === 'barcode'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
                title="Fokus Scan Barcode Garis Lebar (1D)"
              >
                1D
              </button>
            </div>
          </div>

          {/* Bottom Bar: Audio/Zoom indicator & Quantity Mode toggle */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 z-10"
          >
            <div className="flex items-center gap-1.5">
              <div className="bg-black/60 backdrop-blur-md rounded-lg px-2 py-1 text-xs text-white flex items-center gap-1">
                <Volume2 className="w-3.5 h-3.5 text-blue-400" />
                <span className="text-[10px] hidden sm:inline">Beep</span>
              </div>

              {zoomRange && (
                <div className="flex items-center gap-0.5 bg-black/70 backdrop-blur-md p-0.5 rounded-lg border border-white/10">
                  {[1, 1.5, 2]
                    .filter((z) => z >= zoomRange.min && z <= zoomRange.max)
                    .map((z) => (
                      <button
                        key={z}
                        type="button"
                        onClick={() => applyZoom(z)}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold transition-colors ${
                          Math.abs(zoomLevel - z) < 0.2
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                        title={`Zoom ${z}x untuk barcode kecil`}
                      >
                        {z}x
                      </button>
                    ))}
                </div>
              )}
            </div>

            {/* Mode Selector Toggle: Kalkulator vs Satuan (+1) */}
            <div className="flex items-center gap-1 bg-black/70 backdrop-blur-md p-0.5 rounded-lg border border-white/10">
              <button
                type="button"
                onClick={() => {
                  setScannerMode('calculator');
                  resetCooldownForNextScan();
                }}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md flex items-center gap-1.5 transition-colors ${
                  scannerMode === 'calculator'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <Calculator className="w-3.5 h-3.5 text-amber-300" />
                <span>Kalkulator</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (hasUnsavedChanges) {
                    playScanWarningSound();
                    setPendingUnsavedAction({ type: 'switch_increment' });
                    return;
                  }
                  setScannerMode('increment');
                  setActiveItemSync(null);
                  setHasEditedCalcSync(false);
                  resetCooldownForNextScan();
                }}
                className={`px-2 py-1 text-xs font-medium rounded-md transition-colors ${
                  scannerMode === 'increment'
                    ? 'bg-slate-700 text-white shadow-xs'
                    : 'text-slate-400 hover:text-white hover:bg-white/10'
                }`}
                title="Mode Satuan (+1 pcs per scan)"
              >
                <span>Satuan (+1)</span>
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Body: Result / Inline Calculator */}
        <div className="overflow-y-auto flex-1 divide-y divide-slate-200 dark:divide-slate-800">
          {/* Unsaved Quantity Input Notification Banner */}
          {activeItem && pendingUnsavedAction && (
            <div className="p-3.5 bg-amber-50 dark:bg-amber-950/70 border-b-2 border-amber-400 dark:border-amber-700 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <h4 className="text-xs sm:text-sm font-bold text-amber-950 dark:text-amber-100">
                    Pemberitahuan: Jumlah Barang Belum Disimpan!
                  </h4>
                  <p className="text-xs text-amber-800 dark:text-amber-200 mt-0.5 leading-relaxed">
                    Input untuk <strong>{activeItem.namaBarang}</strong> ({isSubtractStockMode ? `-${calculatedTotal}` : calculatedTotal} pcs) belum disimpan.{' '}
                    {pendingUnsavedAction.type === 'next_code'
                      ? `Simpan terlebih dahulu sebelum lanjut ke ${
                          pendingUnsavedAction.nextItemName
                            ? `"${pendingUnsavedAction.nextItemName}"`
                            : `kode "${pendingUnsavedAction.code}"`
                        }?`
                      : pendingUnsavedAction.type === 'switch_increment'
                      ? 'Simpan terlebih dahulu sebelum pindah ke mode Satuan (+1)?'
                      : 'Simpan terlebih dahulu sebelum melanjutkan?'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setPendingUnsavedAction(null)}
                  className="px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Kembali Edit
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const act = pendingUnsavedAction;
                    setHasEditedCalcSync(false);
                    runPendingUnsavedAction(act);
                  }}
                  className="px-2.5 py-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200 bg-amber-200/80 dark:bg-amber-900/70 hover:bg-amber-300 dark:hover:bg-amber-800 rounded-lg cursor-pointer"
                >
                  Lanjut Tanpa Simpan
                </button>
                <button
                  type="button"
                  disabled={isSavingQty}
                  onClick={async () => {
                    const act = pendingUnsavedAction;
                    const saved = await handleSaveCalculatedQuantity();
                    if (saved) {
                      await runPendingUnsavedAction(act);
                    }
                  }}
                  className="px-3 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg flex items-center gap-1 shadow-xs cursor-pointer"
                >
                  <CheckCircle className="w-3.5 h-3.5" />
                  <span>
                    {isSavingQty
                      ? 'Menyimpan...'
                      : `Simpan (${isSubtractStockMode ? `-${calculatedTotal}` : calculatedTotal} pcs) & Lanjut`}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* Active Inline Calculator View for Scanned Item */}
          {activeItem && (
            <div
              className={`${
                isUltraCompactViewport ? 'p-2.5 space-y-2' : isCompactViewport ? 'p-3 space-y-2' : 'p-4 space-y-3'
              } bg-blue-50/90 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-800`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] font-mono font-bold bg-blue-200 dark:bg-blue-900 text-blue-900 dark:text-blue-200 px-1.5 py-0.5 rounded">
                      {activeItem.sku}
                    </span>
                    {activeItem.barcode && (
                      <span className="text-[10px] font-mono font-semibold bg-white dark:bg-slate-800 border border-blue-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 px-1.5 py-0.5 rounded">
                        {activeItem.barcode}
                      </span>
                    )}
                    <span className="text-[10px] bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-1.5 py-0.5 rounded">
                      {activeItem.kategori}
                    </span>
                    {lastIsQrCode && (
                      <span className="text-[10px] bg-purple-200 dark:bg-purple-950 text-purple-900 dark:text-purple-300 px-1.5 py-0.5 rounded font-bold flex items-center gap-0.5">
                        <QrCode className="w-2.5 h-2.5" /> QR Code
                      </span>
                    )}
                    {hasUnsavedChanges && (
                      <span className="text-[10px] bg-amber-200 dark:bg-amber-900 text-amber-900 dark:text-amber-200 px-1.5 py-0.5 rounded font-bold">
                        Belum Disimpan
                      </span>
                    )}
                  </div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white mt-0.5 leading-snug">
                    {activeItem.namaBarang}
                  </h3>
                  <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                    Stok Sekarang (Fisik):{' '}
                    <strong className="font-mono text-slate-900 dark:text-white">{activeItem.quantity} pcs</strong>
                    {activeItem.lastUpdatedBy && activeItem.quantity > 0 && (
                      <span className="text-slate-500 dark:text-slate-400"> (oleh {activeItem.lastUpdatedBy})</span>
                    )}{' '}
                    · Sistem:{' '}
                    <span className="font-mono text-slate-700 dark:text-slate-300">
                      {activeItem.quantitySystem} pcs
                    </span>
                  </p>
                  {isAdditiveStockMode && (
                    <div
                      className={`mt-1.5 px-2 py-1.5 rounded-md border text-[11px] font-medium flex flex-wrap items-center justify-between gap-2 ${
                        isSubtractStockMode
                          ? 'bg-rose-100/90 dark:bg-rose-950/60 border-rose-300/70 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                          : 'bg-emerald-100/90 dark:bg-emerald-950/60 border-emerald-300/70 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                      }`}
                    >
                      <span>
                        Mode{' '}
                        <strong>
                          {isSubtractStockMode ? `- Kurangi Stok (${cleanActiveUser})` : `+ Tambah Stok (${cleanActiveUser})`}
                        </strong>
                        : input{' '}
                        <strong>{isSubtractStockMode ? 'dikurangi dari' : 'ditambahkan ke'}</strong>{' '}
                        {activeItem.quantity} pcs
                      </span>
                      <div className="inline-flex items-center rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setCalcOp('add')}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer ${
                            calcOp === 'add'
                              ? 'bg-emerald-600 text-white'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                          }`}
                        >
                          <Plus className="w-2.5 h-2.5" />
                          <span>Tambah</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setCalcOp('subtract')}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer ${
                            calcOp === 'subtract'
                              ? 'bg-rose-600 text-white'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                          }`}
                        >
                          <Minus className="w-2.5 h-2.5" />
                          <span>Kurangi</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {onOpenFullCalculator && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenFullCalculator(activeItem);
                      onClose();
                    }}
                    className="px-2 py-1 text-[11px] font-semibold bg-white dark:bg-slate-800 border border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-slate-700 rounded-md flex items-center gap-1 shadow-xs shrink-0 cursor-pointer"
                    title="Buka kalkulator lengkap (grid rak & rumus)"
                  >
                    <Layers className="w-3.5 h-3.5" /> Kalkulator Lengkap
                  </button>
                )}
              </div>

              {/* Calculator Inputs: Dus + RTG/Pack + Satuan */}
              <div
                className={`bg-white dark:bg-slate-800/90 ${
                  isCompactViewport ? 'p-2 space-y-1.5' : 'p-3 space-y-2.5'
                } rounded-lg border border-blue-200 dark:border-blue-900 shadow-xs`}
              >
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <span className="flex items-center gap-1">
                    <Package className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    {isAdditiveStockMode
                      ? isSubtractStockMode
                        ? `Kurangi Stok ${cleanActiveUser} (Dus + RTG/Pack + Satuan):`
                        : `Tambah Stok ${cleanActiveUser} (Dus + RTG/Pack + Satuan):`
                      : 'Hitung (Dus + RTG/Pack + Satuan):'}
                  </span>
                  <span
                    className={`font-mono ${
                      isSubtractStockMode
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-blue-600 dark:text-blue-400'
                    }`}
                  >
                    {isAdditiveStockMode
                      ? `${isSubtractStockMode ? '-' : '+'}${calculatedTotal} pcs`
                      : `= ${calculatedTotal} pcs`}
                  </span>
                </div>

                {/* Row 1: Dus */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Karton / Dus
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      enterKeyHint="done"
                      min="0"
                      value={dusCount}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !isSavingQty) {
                          e.preventDefault();
                          e.currentTarget.blur();
                          handleSaveCalculatedQuantity();
                        }
                      }}
                      onChange={(e) => {
                        setHasEditedCalcSync(true);
                        setManualCalcQty('');
                        setDusCount(e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value) || 0));
                      }}
                      placeholder="0 dus"
                      className="w-full px-2.5 py-1.5 text-xs font-mono font-bold bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div>
                    <label className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      <span>Isi per Dus</span>
                      {activeItem.isiPerDus && activeItem.isiPerDus > 0 && (
                        <span className="text-[9px] font-bold text-emerald-600 dark:text-emerald-400">Tersimpan</span>
                      )}
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      enterKeyHint="done"
                      min="1"
                      value={isiPerDus}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !isSavingQty) {
                          e.preventDefault();
                          e.currentTarget.blur();
                          handleSaveCalculatedQuantity();
                        }
                      }}
                      onChange={(e) => {
                        setHasEditedCalcSync(true);
                        setManualCalcQty('');
                        setIsiPerDus(e.target.value === '' ? '' : Math.max(1, parseInt(e.target.value) || 1));
                      }}
                      placeholder="24"
                      className="w-full px-2.5 py-1.5 text-xs font-mono font-bold bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                {/* Row 2: RTG/Pack & Satuan */}
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Jml RTG / Pack
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      enterKeyHint="done"
                      min="0"
                      value={packCount}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !isSavingQty) {
                          e.preventDefault();
                          e.currentTarget.blur();
                          handleSaveCalculatedQuantity();
                        }
                      }}
                      onChange={(e) => {
                        setHasEditedCalcSync(true);
                        setManualCalcQty('');
                        setPackCount(e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value) || 0));
                      }}
                      placeholder="0 rtg"
                      className="w-full px-2.5 py-1.5 text-xs font-mono font-bold bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>

                  <div>
                    <label className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-1 gap-1">
                      <span className="truncate">Isi RTG/Pack</span>
                      {activeItem.isiPerPack && activeItem.isiPerPack > 0 && (
                        <span className="text-[9px] font-bold text-emerald-600 dark:text-emerald-400 shrink-0">✓</span>
                      )}
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      enterKeyHint="done"
                      min="1"
                      value={isiPerPack}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !isSavingQty) {
                          e.preventDefault();
                          e.currentTarget.blur();
                          handleSaveCalculatedQuantity();
                        }
                      }}
                      onChange={(e) => {
                        setHasEditedCalcSync(true);
                        setManualCalcQty('');
                        setIsiPerPack(e.target.value === '' ? '' : Math.max(1, parseInt(e.target.value) || 1));
                      }}
                      placeholder="10"
                      className="w-full px-2.5 py-1.5 text-xs font-mono font-bold bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      + Satuan / Pcs
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      enterKeyHint="done"
                      min="0"
                      value={pcsExtra}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !isSavingQty) {
                          e.preventDefault();
                          e.currentTarget.blur();
                          handleSaveCalculatedQuantity();
                        }
                      }}
                      onChange={(e) => {
                        setHasEditedCalcSync(true);
                        setManualCalcQty('');
                        setPcsExtra(e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value) || 0));
                      }}
                      placeholder="0 pcs"
                      className="w-full px-2.5 py-1.5 text-xs font-mono font-bold bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                {/* Quick Action Row (+1 Pcs & Reset) */}
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => {
                      setHasEditedCalcSync(true);
                      setManualCalcQty('');
                      setPcsExtra((prev) => (typeof prev === 'number' ? prev + 1 : 1));
                    }}
                    className="px-2.5 py-1 text-[11px] bg-slate-100 dark:bg-slate-700 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-slate-700 dark:text-slate-200 rounded font-mono font-semibold transition-colors cursor-pointer"
                  >
                    +1 Eceran
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHasEditedCalcSync(false);
                      setDusCount('');
                      setPackCount('');
                      setPcsExtra('');
                      setManualCalcQty('');
                    }}
                    className="px-2 py-1 text-[11px] text-slate-500 hover:text-red-600 rounded flex items-center gap-0.5 cursor-pointer"
                    title="Reset hitungan ke 0"
                  >
                    <RotateCcw className="w-3 h-3" /> Reset
                  </button>
                </div>

                {/* Save Quantity Button */}
                <div className="flex items-center justify-between pt-1 gap-2 flex-wrap">
                  <div className="text-xs">
                    {isAdditiveStockMode ? (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-slate-500 dark:text-slate-400 font-mono">
                          {activeItem.quantity} {isSubtractStockMode ? '-' : '+'}{' '}
                          <strong
                            className={
                              isSubtractStockMode
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-blue-600 dark:text-blue-400'
                            }
                          >
                            {calculatedTotal}
                          </strong>{' '}
                          =
                        </span>
                        <strong
                          className={`text-sm font-mono font-bold ${
                            isSubtractStockMode
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {projectedFinalTotal} pcs
                        </strong>
                      </div>
                    ) : (
                      <>
                        <span className="text-slate-500 dark:text-slate-400">Total Baru: </span>
                        <strong className="text-sm font-mono text-emerald-600 dark:text-emerald-400 font-bold">
                          {calculatedTotal} pcs
                        </strong>
                        {activeItem.quantity !== calculatedTotal && (
                          <span className="text-[11px] font-mono text-slate-500 ml-1.5">
                            (Selisih: {calculatedTotal - activeItem.quantitySystem >= 0 ? '+' : ''}
                            {calculatedTotal - activeItem.quantitySystem} pcs)
                          </span>
                        )}
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setHasEditedCalcSync(false);
                        setPendingUnsavedAction(null);
                        setCalcOp('add');
                        setDusCount('');
                        setPackCount('');
                        setPcsExtra('');
                        setManualCalcQty('');
                        setActiveItemSync(null);
                        setScanStatus('idle');
                        resetCooldownForNextScan();
                      }}
                      className="px-2.5 py-1.5 text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      disabled={isSavingQty}
                      onClick={handleSaveCalculatedQuantity}
                      className={`px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50 rounded-lg flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer ${
                        isSubtractStockMode
                          ? 'bg-rose-600 hover:bg-rose-700'
                          : 'bg-emerald-600 hover:bg-emerald-700'
                      }`}
                    >
                      <CheckCircle className="w-4 h-4" />
                      {isSavingQty
                        ? 'Menyimpan...'
                        : isAdditiveStockMode
                        ? isSubtractStockMode
                          ? `Kurangi (-${calculatedTotal} → ${projectedFinalTotal} pcs)`
                          : `Tambah (+${calculatedTotal} → ${projectedFinalTotal} pcs)`
                        : `Simpan (${calculatedTotal} pcs)`}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Simple Notification when scanned in Mode Satuan (+1) or Not Found */}
          {!activeItem && scanStatus !== 'idle' && (
            <div
              className={`px-4 py-3 text-sm transition-all ${
                scanStatus === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 border-b border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                  : 'bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
              }`}
            >
              {scanStatus === 'success' && lastScannedItem ? (
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="font-semibold text-xs text-emerald-950 dark:text-emerald-100">
                          {lastScannedItem.namaBarang}
                        </p>
                        {lastIsQrCode && (
                          <span className="text-[9px] px-1 py-0.2 bg-purple-200 dark:bg-purple-900 text-purple-900 dark:text-purple-200 font-bold rounded flex items-center gap-0.5">
                            <QrCode className="w-2.5 h-2.5" /> QR Code
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-emerald-700 dark:text-emerald-300">
                        SKU: <span className="font-mono">{lastScannedItem.sku}</span>
                        {lastScannedItem.barcode ? ` · ${lastScannedItem.barcode}` : ''} · Qty:{' '}
                        <span className="font-mono font-bold text-emerald-950 dark:text-emerald-100">
                          {lastScannedItem.quantity} pcs
                        </span>
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setHasEditedCalcSync(false);
                        setCalcOp('add');
                        setDusCount('');
                        setPackCount('');
                        setPcsExtra('');
                        setManualCalcQty('');
                        setActiveItemSync(lastScannedItem);
                      }}
                      className="px-2.5 py-1 text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-800 rounded-md flex items-center gap-1 shadow-xs cursor-pointer"
                    >
                      <Calculator className="w-3.5 h-3.5" /> Hitung Kuantitas
                    </button>
                    <span className="text-xs bg-emerald-200/80 dark:bg-emerald-800 text-emerald-900 dark:text-emerald-100 px-2 py-0.5 rounded font-mono font-semibold">
                      {lastResultBadge}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="font-semibold text-xs text-amber-950 dark:text-amber-100">
                          Kode Belum Terdaftar
                        </p>
                        {lastIsQrCode ? (
                          <span className="text-[9px] px-1 py-0.2 bg-purple-200 dark:bg-purple-900 text-purple-900 dark:text-purple-200 font-bold rounded flex items-center gap-0.5">
                            <QrCode className="w-2.5 h-2.5" /> QR Code
                          </span>
                        ) : (
                          <span className="text-[9px] px-1 py-0.2 bg-blue-200 dark:bg-blue-900 text-blue-900 dark:text-blue-200 font-bold rounded">
                            Barcode 1D
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-amber-700 dark:text-amber-300 font-mono truncate max-w-xs">
                        {lastScannedText}
                      </p>
                    </div>
                  </div>
                  {lastScannedText && (
                    <button
                      onClick={() => {
                        const candidates = extractScanCandidates(lastScannedText);
                        onOpenManualAdd(candidates[0] || lastScannedText);
                        onClose();
                      }}
                      className="px-2.5 py-1 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-md flex items-center gap-1 shrink-0 cursor-pointer shadow-xs"
                    >
                      <Plus className="w-3.5 h-3.5" /> Tambah Barang
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer: Manual Barcode / QR / SKU input */}
        <div className="p-3.5 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-800 shrink-0">
          <form onSubmit={handleManualSubmit} className="flex gap-2">
            <input
              type="text"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Ketik Barcode, SKU, atau teks QR Code lalu Enter..."
              className="flex-1 px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-hidden focus:ring-2 focus:ring-blue-500 font-mono shadow-2xs"
            />
            <button
              type="submit"
              disabled={!manualCode.trim()}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap transition-colors flex items-center gap-1.5 cursor-pointer shadow-2xs"
            >
              {scannerMode === 'calculator' ? (
                <>
                  <Calculator className="w-3.5 h-3.5" />
                  <span>Cari & Hitung</span>
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" />
                  <span>Cari (+1)</span>
                </>
              )}
            </button>
          </form>

          <div className="flex items-center justify-between mt-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="flex items-center gap-1">
              <Scan className="w-3.5 h-3.5 text-blue-500 shrink-0" />
              Mendukung QR Code, Barcode laser USB & Bluetooth
            </span>
            <button
              type="button"
              onClick={() => {
                if (hasUnsavedChanges) {
                  playScanWarningSound();
                  setPendingUnsavedAction({ type: 'open_add' });
                  return;
                }
                onOpenManualAdd('');
                onClose();
              }}
              className="text-blue-600 dark:text-blue-400 hover:underline font-semibold cursor-pointer"
            >
              + Input Barang Baru
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
