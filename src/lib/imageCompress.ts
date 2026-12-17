const TARGET_MAX_BYTES = 300 * 1024; // ~300 KB
const MAX_DIMENSION = 1600;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode image'));
    img.src = src;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error('Canvas encoding failed'));
        else resolve(blob);
      },
      'image/jpeg',
      quality
    );
  });
}

export async function compressImageBlob(input: Blob): Promise<Blob> {
  const url = URL.createObjectURL(input);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, MAX_DIMENSION / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    ctx.drawImage(img, 0, 0, width, height);

    const qualities = [0.82, 0.7, 0.58, 0.45, 0.35];
    let bestBlob = await canvasToBlob(canvas, qualities[0]);
    for (let i = 1; i < qualities.length && bestBlob.size > TARGET_MAX_BYTES; i++) {
      bestBlob = await canvasToBlob(canvas, qualities[i]);
    }
    return bestBlob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export interface ShopWatermarkMeta {
  shopName: string;
  lat: number;
  lng: number;
  accuracy: number;
  timestamp: string;
  agentId: string;
}

export async function burnShopWatermark(
  rawBlob: Blob,
  meta: ShopWatermarkMeta
): Promise<Blob> {
  const url = URL.createObjectURL(rawBlob);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, MAX_DIMENSION / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');

    ctx.drawImage(img, 0, 0, width, height);

    const barHeight = Math.max(88, Math.round(height * 0.14));
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fillRect(0, height - barHeight, width, barHeight);

    const fontSize = Math.max(14, Math.round(width * 0.022));
    ctx.fillStyle = '#f8fafc';
    ctx.font = `bold ${fontSize}px sans-serif`;
    const padX = Math.round(width * 0.025);
    const line1Y = height - barHeight + fontSize + 10;
    const line2Y = line1Y + fontSize + 8;
    const line3Y = line2Y + fontSize + 8;

    ctx.fillText(`HMorix Pharma | Shop: ${meta.shopName}`, padX, line1Y);
    ctx.font = `${Math.max(12, fontSize - 2)}px monospace`;
    ctx.fillText(
      `GPS: ${meta.lat.toFixed(6)}, ${meta.lng.toFixed(6)} (±${meta.accuracy}m)`,
      padX,
      line2Y
    );
    ctx.fillText(
      `Time: ${new Date(meta.timestamp).toLocaleString('en-IN')} | Agent: ${meta.agentId}`,
      padX,
      line3Y
    );

    const qualities = [0.8, 0.68, 0.55, 0.42];
    let out = await canvasToBlob(canvas, qualities[0]);
    for (let i = 1; i < qualities.length && out.size > TARGET_MAX_BYTES; i++) {
      out = await canvasToBlob(canvas, qualities[i]);
    }
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}
