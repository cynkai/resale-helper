/**
 * 물건 사진 한 장. 서버가 저장할 때 이미 알맞은 크기(작은 사진 400px, 큰 사진 2048px)의 JPEG로 만들어 두므로
 * next/image의 최적화 경로를 거치지 않는다(같은 사진을 한 번 더 변환·캐시할 이유가 없다).
 */
export function PhotoImage({
  src,
  width,
  height,
  alt,
  className,
  eager,
}: {
  src: string;
  width: number;
  height: number;
  alt: string;
  className?: string;
  /** 인쇄 화면처럼 바로 그려야 하는 곳에서는 미루지 않고 불러온다. */
  eager?: boolean;
}) {
  // eslint-disable-next-line @next/next/no-img-element -- 위 설명 참고
  return <img src={src} width={width} height={height} alt={alt} loading={eager ? "eager" : "lazy"} decoding="async" className={className} />;
}
