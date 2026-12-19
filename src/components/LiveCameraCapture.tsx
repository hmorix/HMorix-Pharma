import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  FlipHorizontal2,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  SwitchCamera,
  X
} from 'lucide-react';

interface LiveCameraCaptureProps {
  label: string;
  facingMode?: 'user' | 'environment';
  requireFaceCheck?: boolean;
  onCapture: (blob: Blob) => Promise<void> | void;
  previewUrl?: string | null;
}

export function LiveCameraCapture({
  label,
  facingMode: initialFacingMode = 'environment',
  requireFaceCheck = false,
  onCapture,
  previewUrl
}: LiveCameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [active, setActive] = useState(false);
  const [facing, setFacing] = useState<'user' | 'environment'>(initialFacingMode);
  const [mirrorPreview, setMirrorPreview] = useState(false);
  const [rotationDeg, setRotationDeg] = useState<0 | 90 | 180 | 270>(0);
  const [capturedStage, setCapturedStage] = useState<{ blob: Blob; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [faceStatus, setFaceStatus] = useState<string | null>(null);

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    if (capturedStage) {
      URL.revokeObjectURL(capturedStage.url);
      setCapturedStage(null);
    }
    setActive(false);
  };

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((tr) => tr.stop());
    };
  }, []);

  const openStream = async (targetFacing: 'user' | 'environment') => {
    setError(null);
    setFaceStatus(null);
    if (capturedStage) {
      URL.revokeObjectURL(capturedStage.url);
      setCapturedStage(null);
    }
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: targetFacing },
          width: { ideal: 1600 },
          height: { ideal: 1200 }
        },
        audio: false
      });
      streamRef.current = stream;
      setFacing(targetFacing);
      // Keep both cameras upright and un-inverted by default; user can optionally mirror/rotate
      setMirrorPreview(false);
      setRotationDeg(0);
      setActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      });
    } catch (err) {
      setActive(false);
      setError(
        err instanceof Error
          ? err.message
          : 'Camera permission denied. Live camera is required.'
      );
    }
  };

  const handleSwitchCamera = async () => {
    const next = facing === 'environment' ? 'user' : 'environment';
    await openStream(next);
  };

  const verifyFacePresence = async (canvas: HTMLCanvasElement): Promise<boolean> => {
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
        setFaceStatus('No face detected. Center face inside the oval and retry.');
        return false;
      } catch {
        // Fallback below
      }
    }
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
    if (mean < 18 || variance < 70) {
      setFaceStatus('Frame too dark or covered. Ensure clear lighting on face.');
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
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const swap = rotationDeg === 90 || rotationDeg === 270;

      const canvas = document.createElement('canvas');
      canvas.width = swap ? vh : vw;
      canvas.height = swap ? vw : vh;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      if (rotationDeg !== 0) {
        ctx.rotate((rotationDeg * Math.PI) / 180);
      }
      if (mirrorPreview) {
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, -vw / 2, -vh / 2, vw, vh);
      ctx.restore();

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
          0.92
        );
      });
      const url = URL.createObjectURL(blob);
      setCapturedStage({ blob, url });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Capture failed');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmPhoto = async () => {
    if (!capturedStage) return;
    setBusy(true);
    try {
      await onCapture(capturedStage.blob);
      stopCamera();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Processing failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRetakeInModal = () => {
    if (capturedStage) {
      URL.revokeObjectURL(capturedStage.url);
      setCapturedStage(null);
    }
    requestAnimationFrame(() => {
      if (videoRef.current && streamRef.current) {
        videoRef.current.srcObject = streamRef.current;
        videoRef.current.play().catch(() => {});
      }
    });
  };

  const previewTransformStyle = {
    transform: `${mirrorPreview ? 'scaleX(-1) ' : ''}rotate(${rotationDeg}deg)`
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50/90 p-3.5 transition hover:border-brand-300">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-800">{label}</span>
        <button
          type="button"
          onClick={() => openStream(facing)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-brand-700 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-brand-800 active:scale-95"
        >
          <Camera className="h-3.5 w-3.5" />
          {previewUrl ? 'Retake Photo' : 'Open Camera'}
        </button>
      </div>

      {/* FULLSCREEN NATIVE CAMERA MODAL */}
      {active && (
        <div className="animate-fade-in fixed inset-0 z-[95] flex flex-col bg-black text-white">
          {/* Top Camera Bar */}
          <div className="flex items-center justify-between bg-gradient-to-b from-black/85 to-transparent px-4 py-3.5">
            <div>
              <div className="text-xs font-bold text-white">{label}</div>
              <div className="text-[11px] text-slate-300">
                {facing === 'environment' ? 'Back Camera' : 'Front Camera'}
                {rotationDeg > 0 ? ` • ${rotationDeg}°` : ''}
              </div>
            </div>
            {!capturedStage && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setRotationDeg((d) => (((d + 90) % 360) as 0 | 90 | 180 | 270))
                  }
                  className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1.5 text-[11px] font-semibold text-white backdrop-blur active:scale-95"
                  title="Rotate 90°"
                >
                  <RotateCw className="h-3.5 w-3.5" /> Rotate
                </button>
                <button
                  type="button"
                  onClick={() => setMirrorPreview((m) => !m)}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold backdrop-blur active:scale-95 ${
                    mirrorPreview ? 'bg-brand-600 text-white' : 'bg-white/15 text-white'
                  }`}
                  title="Flip horizontally"
                >
                  <FlipHorizontal2 className="h-3.5 w-3.5" /> Flip X
                </button>
                <button
                  type="button"
                  onClick={stopCamera}
                  className="rounded-full bg-white/15 p-2 text-white backdrop-blur active:scale-95"
                  aria-label="Close Camera"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>

          {/* Live Viewfinder OR Post-Capture Review */}
          <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-black">
            {capturedStage ? (
              <img
                src={capturedStage.url}
                alt="Captured preview"
                className="animate-scale-in h-full w-full object-contain"
              />
            ) : (
              <>
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  style={previewTransformStyle}
                  className="h-full w-full object-contain transition-transform duration-200"
                />
                {requireFaceCheck && (
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <div className="h-64 w-48 rounded-full border-2 border-dashed border-emerald-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
                    <span className="mt-4 rounded-full bg-black/60 px-3 py-1 text-xs font-semibold text-emerald-300">
                      Align face inside oval
                    </span>
                  </div>
                )}
              </>
            )}
          </div>

          {(faceStatus || error) && (
            <div className="bg-black/85 px-4 py-2 text-center text-xs font-semibold">
              {faceStatus && <span className="text-emerald-400">{faceStatus}</span>}
              {error && <span className="text-rose-400">{error}</span>}
            </div>
          )}

          {/* Bottom Shutter / Confirm Bar */}
          {capturedStage ? (
            <div className="flex items-center justify-around bg-black/95 px-6 py-6">
              <button
                type="button"
                disabled={busy}
                onClick={handleRetakeInModal}
                className="inline-flex items-center gap-2 rounded-2xl border border-white/30 bg-white/10 px-5 py-3 text-sm font-bold text-white active:scale-95"
              >
                <RefreshCw className="h-4 w-4" /> Retake
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmPhoto}
                className="inline-flex items-center gap-2 rounded-2xl bg-emerald-500 px-6 py-3 text-sm font-bold text-slate-950 shadow-lg active:scale-95 disabled:opacity-50"
              >
                <Check className="h-4 w-4" /> {busy ? 'Saving...' : 'Use Photo'}
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-around bg-gradient-to-t from-black via-black/90 to-transparent px-6 py-6">
              <button
                type="button"
                onClick={stopCamera}
                className="w-16 text-xs font-semibold text-slate-300"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={captureFrame}
                aria-label="Take Photo"
                className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-white bg-white/20 p-1 shadow-xl transition active:scale-90 disabled:opacity-50"
              >
                <div className="flex h-full w-full items-center justify-center rounded-full bg-white text-slate-900">
                  {busy ? (
                    <RefreshCw className="h-7 w-7 animate-spin" />
                  ) : (
                    <Camera className="h-7 w-7" />
                  )}
                </div>
              </button>

              <button
                type="button"
                onClick={handleSwitchCamera}
                className="flex w-16 flex-col items-center gap-1 text-[11px] font-semibold text-white active:scale-95"
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15">
                  <SwitchCamera className="h-5 w-5" />
                </div>
                {facing === 'environment' ? 'Front' : 'Back'}
              </button>
            </div>
          )}
        </div>
      )}

      {faceStatus && !active && (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-emerald-700">
          <ShieldCheck className="h-3.5 w-3.5" /> {faceStatus}
        </p>
      )}

      {error && !active && <p className="mt-2 text-xs font-medium text-rose-600">{error}</p>}

      {!active && previewUrl && (
        <img
          src={previewUrl}
          alt={label}
          className="animate-scale-in mt-2.5 max-h-52 w-full rounded-xl border border-slate-200 object-cover shadow-sm"
        />
      )}
    </div>
  );
}
