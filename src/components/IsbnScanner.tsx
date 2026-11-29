"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type ScanResult =
  | { kind: "reading" }
  | { kind: "found"; isbn: string }
  | { kind: "error"; message: string };

function snapshot(source: ImageBitmap | HTMLVideoElement) {
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!width || !height) throw new Error("프레임을 읽을 수 없습니다.");
  // 휴대전화 원본 사진 전체를 픽셀 배열로 복사하지 않는다.
  const scale = Math.min(1, 1920 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("사진을 읽을 수 없습니다.");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

function stopTracks(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

export function IsbnScanner({ onApply }: { onApply: (isbn: string) => void }) {
  const [result, setResult] = useState<ScanResult | null>(null);
  const [camera, setCamera] = useState<"off" | "starting" | "ready">("off");
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const generation = useRef(0);

  const stop = useCallback(() => {
    generation.current++;
    stopTracks(stream.current);
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    setCamera("off");
    setResult(null);
  }, []);

  useEffect(() => {
    const onVisibility = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", stop);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [stop]);

  async function startCamera() {
    stop();
    const request = generation.current;
    if (!navigator.mediaDevices?.getUserMedia) {
      setResult({ kind: "error", message: "이 브라우저에서는 카메라를 열 수 없습니다. 바코드 사진을 선택해 주세요." });
      return;
    }
    setCamera("starting");
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false,
      });
      if (request !== generation.current || !video.current) { stopTracks(media); return; }
      stream.current = media;
      for (const track of media.getVideoTracks()) {
        track.addEventListener("ended", () => {
          if (stream.current !== media) return;
          stop();
          setResult({ kind: "error", message: "카메라 연결이 끊어졌습니다. 다시 켜거나 사진을 선택해 주세요." });
        }, { once: true });
      }
      video.current.srcObject = media;
      await video.current.play();
      if (request === generation.current) setCamera("ready");
    } catch (error) {
      if (request !== generation.current) return;
      stop();
      const denied = error instanceof DOMException && error.name === "NotAllowedError";
      setResult({ kind: "error", message: denied
        ? "카메라 권한이 필요합니다. 브라우저에서 허용하거나 바코드 사진을 선택해 주세요."
        : "카메라를 열 수 없습니다. 연결 상태를 확인하거나 바코드 사진을 선택해 주세요." });
    }
  }

  async function scan(source: File | HTMLVideoElement) {
    const request = ++generation.current;
    setResult({ kind: "reading" });
    try {
      let pixels: ImageData;
      if (source instanceof File) {
        if (source.size > 20 * 1024 * 1024) {
          setResult({ kind: "error", message: "20MB 이하의 사진을 선택해 주세요." });
          return;
        }
        const bitmap = await createImageBitmap(source);
        try {
          if (request !== generation.current) return;
          pixels = snapshot(bitmap);
        } finally { bitmap.close(); }
      } else {
        pixels = snapshot(source);
      }
      const { readIsbn } = await import("@/lib/barcode/read-isbn");
      if (request !== generation.current) return;
      const isbn = readIsbn(pixels);
      if (isbn) {
        stop();
        setResult({ kind: "found", isbn });
      } else {
        setResult({ kind: "error", message: "ISBN 바코드를 찾지 못했습니다. 978 또는 979로 시작하는 바코드 전체가 선명하게 보이도록 다시 찍어 주세요." });
      }
    } catch {
      if (request === generation.current) setResult({ kind: "error", message: "이미지를 읽을 수 없습니다. 다른 사진을 선택하거나 ISBN을 직접 입력해 주세요." });
    }
  }

  return (
    <details className="mt-2 text-sm" onToggle={(e) => { if (!e.currentTarget.open) stop(); }}>
      <summary className="cursor-pointer font-medium">ISBN 바코드 읽기</summary>
      <p className="mt-2 text-stone-600">책 뒤표지의 바코드를 찍은 사진을 고르거나 카메라에 비춰 주세요. 이미지는 이 기기에서만 읽습니다.</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <label>
          바코드 사진
          <input type="file" accept="image/*" className="mt-1 block max-w-full" onChange={(e) => {
            const photo = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (photo) { stop(); void scan(photo); }
          }} />
        </label>
        {camera === "off" ? (
          <button type="button" className="btn" onClick={startCamera}>카메라 켜기</button>
        ) : (
          <button type="button" className="btn" onClick={stop}>카메라 끄기</button>
        )}
      </div>
      <video muted playsInline hidden={camera !== "ready"} ref={video} aria-label="ISBN 카메라 미리보기" className="mt-2 max-h-64 max-w-full" />
      {camera === "ready" ? (
        <button type="button" className="btn mt-2" disabled={result?.kind === "reading"} onClick={() => { if (video.current) void scan(video.current); }}>
          현재 화면 읽기
        </button>
      ) : null}
      <div role="status">
        {camera === "starting" ? <p>카메라를 여는 중…</p> : null}
        {result?.kind === "reading" ? <p>바코드를 읽는 중…</p> : null}
        {result?.kind === "found" ? <p className="notice mt-2">읽은 ISBN: {result.isbn}</p> : null}
      </div>
      {result?.kind === "error" ? <p role="alert" className="warn mt-2">{result.message}</p> : null}
      {result?.kind === "found" ? (
        <button type="button" className="btn mt-2" onClick={() => { onApply(result.isbn); setResult(null); }}>ISBN 입력란에 적용</button>
      ) : null}
    </details>
  );
}
