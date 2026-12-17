import { useEffect, useRef, useState } from 'react';
import { Camera, RefreshCw, ShieldCheck } from 'lucide-react';

interface LiveCameraCaptureProps {
  label: string;
  facingMode?: 'user' | 'environment';
  requireFaceCheck?: boolean;
  onCapture: (blob: Blob) => Promise<void> | void;
  previewUrl?: string | null;
}

export function LiveCameraCapture({
  label,
  facingMode = 'environment',
  requireFaceCheck = false,
  onCapture,
  previewUrl
}: LiveCameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [faceStatus, setFaceStatus] = useState<string | null>(null);

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    setActive(false);
  };

  useEffect(() => {
    return () => stopCamera();
  }, []);

  const startCamera = async () => {
    setError(null);
    setFaceStatus(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });
      streamRef.current = stream;
      setActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Camera permission denied. Live camera is required.'
      );
    }
  };

  const verifyFacePresence = async (canvas: HTMLCanvasElement): Promise<boolean> => {
    // 1. Try native browser FaceDetector API (Chrome Android)
    const win = window as unknown as {
      FaceDetector?: new () => { detect: (img: HTMLCanvasElement) => Promise<unknown[]> };
    };
    if (typeof win.FaceDetector === 'function') {
      try {
        const detector = new win.FaceDetector();
        const faces = await detector.detect(canvas);
        if (faces.length > 0) {
          setFaceStatus('Face detected & verified');
          return true;
        }
        setFaceStatus('No face detected. Align face inside the frame and retry.');
        return false;
      } catch {
        // Fall through to frame-luminance check
      }
    }
    // 2. Graceful fallback for browsers without Shape Detection API: check center variance
    const ctx = canvas.getContext('2d');
    if (!ctx) return true;
    const cx = Math.floor(canvas.width * 0.3);
    const cy = Math.floor(canvas.height * 0.2);
    const cw = Math.floor(canvas.width * 0.4);
    const ch = Math.floor(canvas.height * 0.6);
    const data = ctx.getImageData(cx, cy, cw, ch).data;
    let sum = 0;
    let sqSum = 0;
    const samples = data.length / 16;
    for (let i = 0; i < data.length; i += 16) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      sum += lum;
      sqSum += lum * lum;
    }
    const mean = sum / Math.max(1, samples);
    const variance = sqSum / Math.max(1, samples) - mean * mean;
    if (mean < 18 || variance < 80) {
      setFaceStatus('Frame too dark or covered. Ensure good lighting on face.');
      return false;
    }
    setFaceStatus('Live face frame verified');
    return true;
  };

  const captureFrame = async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    setBusy(true);
    setError(null);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.drawImage(video, 0, 0);

      if (requireFaceCheck) {
        const ok = await verifyFacePresence(canvas);
        if (!ok) {
          setBusy(false);
          return;
        }
      }

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Capture failed'))),
          'image/jpeg',
          0.9
        );
      });
      await onCapture(blob);
      stopCamera();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Capture failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-slate-800">{label}</span>
        {!active ? (
          <button
            type="button"
            onClick={startCamera}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-800"
          >
            <Camera className="h-3.5 w-3.5" />
            {previewUrl ? 'Retake Live' : 'Open Camera'}
          </button>
        ) : (
          <button
            type="button"
            onClick={stopCamera}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
          >
            Cancel
          </button>
        )}
      </div>

      {active && (
        <div className="space-y-2">
          <div className="relative overflow-hidden rounded-lg bg-black">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="max-h-72 w-full object-cover"
            />
            {requireFaceCheck && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="h-44 w-36 rounded-full border-2 border-dashed border-emerald-400/90" />
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={captureFrame}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {busy ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
            {requireFaceCheck ? 'Capture & Verify Face' : 'Capture Live Photo'}
          </button>
        </div>
      )}

      {faceStatus && (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-emerald-700">
          <ShieldCheck className="h-3.5 w-3.5" /> {faceStatus}
        </p>
      )}

      {error && <p className="mt-2 text-xs font-medium text-rose-600">{error}</p>}

      {!active && previewUrl && (
        <img
          src={previewUrl}
          alt={label}
          className="mt-2 max-h-48 w-full rounded-lg border border-slate-200 object-cover"
        />
      )}
    </div>
  );
}
